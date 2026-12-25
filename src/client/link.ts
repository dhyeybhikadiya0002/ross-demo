/**
 * Connection to the hub, for both pages.
 *
 * Server mode: a WebSocket to /ws. Works across machines (control laptop, playout PC).
 * Local mode: no server found (for example on GitHub Pages). The first control page becomes the hub,
 * and tabs of the same browser talk over a BroadcastChannel.
 */
import { Hub, type Peer } from "../shared/hub.ts";
import { TimeSync, type FromHub, type Role, type ToHub } from "../shared/protocol.ts";
import { initialShow } from "../shared/show.ts";
import type { Command, State } from "../shared/state.ts";

export interface Link {
  mode: "server" | "local";
  sync: TimeSync;
  send(cmd: Command): void;
  onState(cb: (s: State) => void): void;
  onPeers(cb: (p: { control: number; output: number }) => void): void;
  onError(cb: (msg: string) => void): void;
  onStatus(cb: (connected: boolean) => void): void;
}

type Listeners = {
  state: ((s: State) => void)[];
  peers: ((p: { control: number; output: number }) => void)[];
  error: ((m: string) => void)[];
  status: ((c: boolean) => void)[];
};

function base(mode: "server" | "local", sendRaw: (m: ToHub) => void): { link: Link; deliver: (m: FromHub) => void; ls: Listeners } {
  const ls: Listeners = { state: [], peers: [], error: [], status: [] };
  const sync = new TimeSync();
  let id = 0;
  // Keep the latest state and peer count, so a listener that subscribes late still gets them.
  let lastState: State | null = null;
  let lastPeers: { control: number; output: number } | null = null;
  const deliver = (m: FromHub) => {
    if (m.kind === "state") {
      lastState = m.state;
      ls.state.forEach((f) => f(m.state));
    } else if (m.kind === "pong") sync.add(m.t0, m.ts, Date.now());
    else if (m.kind === "peers") {
      lastPeers = { control: m.control, output: m.output };
      ls.peers.forEach((f) => f(m));
    }
    else if (m.kind === "error") ls.error.forEach((f) => f(m.message));
  };
  const link: Link = {
    mode,
    sync,
    send: (cmd) => sendRaw({ kind: "cmd", id: ++id, cmd }),
    onState: (f) => {
      ls.state.push(f);
      if (lastState) f(lastState);
    },
    onPeers: (f) => {
      ls.peers.push(f);
      if (lastPeers) f(lastPeers);
    },
    onError: (f) => ls.error.push(f),
    onStatus: (f) => ls.status.push(f),
  };
  return { link, deliver, ls };
}

function tryWebSocket(role: Role, name: string, timeoutMs: number): Promise<Link | null> {
  return new Promise((resolve) => {
    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      return resolve(null);
    }
    const timer = setTimeout(() => {
      ws.close();
      resolve(null);
    }, timeoutMs);
    const { link, deliver, ls } = base("server", (m) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m)));
    let opened = false;
    ws.onopen = () => {
      opened = true;
      clearTimeout(timer);
      const hello: ToHub = { kind: "hello", role, name };
      ws.send(JSON.stringify(hello));
      const ping = () => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ kind: "ping", t0: Date.now() } satisfies ToHub));
      ping();
      setInterval(ping, 2000);
      ls.status.forEach((f) => f(true));
      resolve(link);
    };
    ws.onmessage = (e) => deliver(JSON.parse(String(e.data)));
    ws.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    ws.onclose = () => {
      if (!opened) return; // never connected: the caller falls back to local mode
      ls.status.forEach((f) => f(false));
      // Lost a live connection: reload to reconnect, so the operator never has to.
      setTimeout(() => location.reload(), 1500);
    };
  });
}

const CHANNEL = "keyline";

/** No-server mode. A control page that finds no hub becomes the hub. */
async function local(role: Role, name: string): Promise<Link> {
  const ch = new BroadcastChannel(CHANNEL);
  const me = Math.random().toString(36).slice(2);
  // Ask if a hub already exists.
  const found = await new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), 350);
    const h = (e: MessageEvent) => {
      if ((e.data?.to === me || e.data?.all) && e.data.msg?.kind === "state") {
        clearTimeout(t);
        ch.removeEventListener("message", h);
        resolve(true);
      }
    };
    ch.addEventListener("message", h);
    ch.postMessage({ from: me, msg: { kind: "hello", role, name } });
  });

  if (!found && role === "control") {
    // Become the hub.
    const hub = new Hub(initialShow());
    const { link, deliver } = base("local", (m) => hub.handle(self, m));
    const self: Peer = { role: "control", send: deliver };
    hub.join(self);
    const remotes = new Map<string, Peer>();
    ch.onmessage = (e) => {
      const { from, msg } = e.data ?? {};
      if (!from || !msg) return;
      if (!remotes.has(from)) {
        const p: Peer = { role: null, send: (m) => ch.postMessage(m.kind === "state" || m.kind === "peers" ? { all: true, msg: m } : { to: from, msg: m }) };
        remotes.set(from, p);
        hub.join(p);
      }
      if (msg.kind === "bye") hub.leave(remotes.get(from)!), remotes.delete(from);
      else hub.handle(remotes.get(from)!, msg);
    };
    queueMicrotask(() => {
      hub.handle(self, { kind: "hello", role: "control", name });
      ch.postMessage({ all: true, msg: { kind: "state", state: hub.state } }); // outputs that opened first
    });
    return link;
  }

  // A client of the hub that lives in another tab.
  const { link, deliver } = base("local", (m) => ch.postMessage({ from: me, msg: m }));
  ch.onmessage = (e) => {
    const { to, all, msg } = e.data ?? {};
    if ((to === me || all) && msg) deliver(msg);
  };
  addEventListener("pagehide", () => ch.postMessage({ from: me, msg: { kind: "bye" } }));
  // Say hello until a hub answers: the control page may open after this output.
  let have = false;
  link.onState(() => (have = true));
  const hello = () => !have && ch.postMessage({ from: me, msg: { kind: "hello", role, name } });
  hello();
  const t = setInterval(() => (have ? clearInterval(t) : hello()), 1000);
  return link;
}

export async function connect(role: Role, name: string): Promise<Link> {
  const params = new URLSearchParams(location.search);
  if (!params.has("local") && location.protocol.startsWith("http")) {
    const ws = await tryWebSocket(role, name, 1200);
    if (ws) return ws;
  }
  return local(role, name);
}
