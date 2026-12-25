import { WebSocket } from "ws";
import { start } from "../../server/server.ts";
import { Hub, type Peer } from "./hub.ts";
import { TimeSync, type FromHub } from "./protocol.ts";
import { initialShow } from "./show.ts";
import { CommandError, clockMs, formatClock, reduce, type Command, type State } from "./state.ts";

const run = (s: State, cmds: Command[], now = 0) => cmds.reduce((st, c) => reduce(st, c, now), s);

describe("show state", () => {
  test("cue then take puts the item on its layer and auto-cues the next one", () => {
    let s = initialShow();
    s = run(s, [{ type: "cue", id: "bug" }, { type: "take" }]);
    expect(s.program.bug).toBe("bug");
    expect(s.preview).toBe("lt-host");
    s = run(s, [{ type: "take" }]);
    expect(s.program).toEqual({ bug: "bug", lower: "lt-host" });
  });

  test("one graphic per layer: a new lower third replaces the old one", () => {
    const s = run(initialShow(), [{ type: "cue", id: "lt-host" }, { type: "take" }, { type: "cue", id: "lt-goal" }, { type: "take" }]);
    expect(s.program.lower).toBe("lt-goal");
  });

  test("a full-screen card takes the lower third down; the scorebug stays", () => {
    const s = run(initialShow(), [
      { type: "cue", id: "bug" }, { type: "take" }, { type: "take" }, { type: "cue", id: "fs-lineup" }, { type: "take" },
    ]);
    expect(s.program).toEqual({ bug: "bug", full: "fs-lineup" });
  });

  test("clear and clear all", () => {
    let s = run(initialShow(), [{ type: "cue", id: "bug" }, { type: "take" }, { type: "take" }]);
    s = reduce(s, { type: "clear", layer: "lower" }, 0);
    expect(s.program).toEqual({ bug: "bug" });
    s = reduce(s, { type: "clearAll" }, 0);
    expect(s.program).toEqual({});
  });

  test("take with nothing in preview is refused, state unchanged", () => {
    const s = { ...initialShow(), preview: null };
    expect(() => reduce(s, { type: "take" }, 0)).toThrow(CommandError);
  });

  test("next wraps to the top of the rundown", () => {
    const s = initialShow();
    const last = s.rundown[s.rundown.length - 1].id;
    expect(reduce({ ...s, preview: last }, { type: "next" }, 0).preview).toBe(s.rundown[0].id);
  });

  test("editing data on air changes the graphic without taking it off", () => {
    let s = run(initialShow(), [{ type: "cue", id: "lt-penalty" }, { type: "take" }]);
    s = reduce(s, { type: "update", id: "lt-penalty", data: { line2: "2:00 minor · Hooking" } }, 0);
    expect(s.program.lower).toBe("lt-penalty");
    expect(s.rundown.find((i) => i.id === "lt-penalty")!.data.line2).toBe("2:00 minor · Hooking");
  });

  test("removing an item on air takes it off air", () => {
    let s = run(initialShow(), [{ type: "cue", id: "lt-host" }, { type: "take" }]);
    s = reduce(s, { type: "remove", id: "lt-host" }, 0);
    expect(s.program.lower).toBeUndefined();
  });

  test("scores stay in range", () => {
    let s = initialShow();
    s = run(s, [{ type: "score", team: "home", delta: 1 }, { type: "score", team: "home", delta: 1 }, { type: "score", team: "away", delta: -1 }]);
    expect([s.home.score, s.away.score]).toEqual([2, 0]);
  });

  test("every command bumps the version, and the old state is untouched", () => {
    const s = initialShow();
    const n = reduce(s, { type: "score", team: "home", delta: 1 }, 0);
    expect(n.version).toBe(s.version + 1);
    expect(s.home.score).toBe(0);
  });
});

describe("game clock", () => {
  test("runs from shared time, so every screen computes the same value", () => {
    let s = reduce(initialShow(), { type: "clock", action: "start" }, 1_000);
    expect(clockMs(s.clock, 1_000)).toBe(20 * 60_000);
    expect(clockMs(s.clock, 61_000)).toBe(19 * 60_000);
    s = reduce(s, { type: "clock", action: "stop" }, 91_000);
    expect(s.clock.remainingMs).toBe(20 * 60_000 - 90_000);
    expect(clockMs(s.clock, 999_999)).toBe(20 * 60_000 - 90_000); // stopped stays stopped
    s = reduce(s, { type: "clock", action: "start" }, 100_000);
    expect(clockMs(s.clock, 110_000)).toBe(20 * 60_000 - 100_000);
  });

  test("never goes below zero, and reset returns to a full period", () => {
    let s = reduce(initialShow(), { type: "clock", action: "start" }, 0);
    expect(clockMs(s.clock, 60 * 60_000)).toBe(0);
    s = reduce(s, { type: "clock", action: "reset" }, 0);
    expect(s.clock).toMatchObject({ running: false, remainingMs: 20 * 60_000 });
  });

  test("format: minutes and seconds, then tenths in the last minute", () => {
    expect(formatClock(20 * 60_000)).toBe("20:00");
    expect(formatClock(5 * 60_000 + 30_400)).toBe("5:31");
    expect(formatClock(59_950)).toBe("0:59.9");
    expect(formatClock(4_250)).toBe("0:04.2");
    expect(formatClock(0)).toBe("0:00.0");
  });
});

describe("time sync", () => {
  test("estimates the hub offset from round trips, trusting the fastest one", () => {
    const ts = new TimeSync();
    // Hub clock is 5000 ms ahead. One reply was slow and lopsided.
    ts.add(1000, 6010, 1020); // rtt 20, offset 5000
    ts.add(2000, 7400, 2600); // rtt 600, would give offset 5100
    expect(ts.offset).toBe(5000);
    expect(ts.rtt).toBe(20);
    expect(ts.hubNow(10_000)).toBe(15_000);
  });
});

describe("hub", () => {
  function peer(role: "control" | "output") {
    const got: FromHub[] = [];
    const p: Peer = { role: null, send: (m) => got.push(m) };
    return { p, got, role };
  }

  test("sends state on hello and broadcasts after each command", () => {
    const hub = new Hub(initialShow(), () => 42);
    const a = peer("control");
    const b = peer("output");
    for (const x of [a, b]) {
      hub.join(x.p);
      hub.handle(x.p, { kind: "hello", role: x.role, name: x.role });
    }
    expect(b.got.some((m) => m.kind === "state")).toBe(true);
    hub.handle(a.p, { kind: "cmd", id: 1, cmd: { type: "score", team: "away", delta: 1 } });
    const last = b.got.filter((m) => m.kind === "state").at(-1) as Extract<FromHub, { kind: "state" }>;
    expect(last.state.away.score).toBe(1);
  });

  test("outputs cannot change the show, and bad commands are rejected", () => {
    const hub = new Hub(initialShow());
    const o = peer("output");
    hub.join(o.p);
    hub.handle(o.p, { kind: "hello", role: "output", name: "obs" });
    hub.handle(o.p, { kind: "cmd", id: 7, cmd: { type: "clearAll" } });
    expect(o.got.at(-1)).toEqual({ kind: "error", id: 7, message: "outputs cannot send commands" });
    const c = peer("control");
    hub.join(c.p);
    hub.handle(c.p, { kind: "hello", role: "control", name: "op" });
    hub.handle(c.p, { kind: "cmd", id: 8, cmd: { type: "format-disk" } });
    expect(c.got.at(-1)).toEqual({ kind: "error", id: 8, message: "bad command" });
  });

  test("pong carries hub time", () => {
    const hub = new Hub(initialShow(), () => 123_456);
    const c = peer("control");
    hub.join(c.p);
    hub.handle(c.p, { kind: "ping", t0: 5 });
    expect(c.got.at(-1)).toEqual({ kind: "pong", t0: 5, ts: 123_456 });
  });
});

describe("server over real WebSockets", () => {
  test("a control panel's TAKE reaches every output", async () => {
    const srv = await start(0, "/nonexistent");
    const url = `ws://127.0.0.1:${srv.port}/ws`;
    const open = (role: string) =>
      new Promise<{ ws: WebSocket; msgs: FromHub[] }>((ok) => {
        const ws = new WebSocket(url);
        const msgs: FromHub[] = [];
        ws.on("message", (d) => msgs.push(JSON.parse(String(d))));
        ws.on("open", () => {
          ws.send(JSON.stringify({ kind: "hello", role, name: role }));
          ok({ ws, msgs });
        });
      });
    const ctl = await open("control");
    const out1 = await open("output");
    const out2 = await open("output");
    const waitFor = async (pred: () => boolean) => {
      for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 10));
      expect(pred()).toBe(true);
    };
    await waitFor(() => out2.msgs.some((m) => m.kind === "state"));
    ctl.ws.send(JSON.stringify({ kind: "cmd", id: 1, cmd: { type: "cue", id: "bug" } }));
    ctl.ws.send(JSON.stringify({ kind: "cmd", id: 2, cmd: { type: "take" } }));
    const onAir = (o: { msgs: FromHub[] }) => o.msgs.some((m) => m.kind === "state" && m.state.program.bug === "bug");
    await waitFor(() => onAir(out1) && onAir(out2));
    const peers = ctl.msgs.filter((m) => m.kind === "peers").at(-1);
    expect(peers).toEqual({ kind: "peers", control: 1, output: 2 });
    for (const c of [ctl, out1, out2]) c.ws.close();
    await srv.close();
  });
});
