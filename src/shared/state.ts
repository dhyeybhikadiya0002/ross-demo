/**
 * The whole show state, and the only function that changes it.
 *
 * Every client (control panels and graphics outputs) holds a copy.
 * Only the hub (the server, or the control page in no-server mode) runs reduce().
 * It then sends the new state to everyone. So all outputs always agree.
 */

export type Template = "lower-third" | "fullscreen" | "ticker" | "scorebug";
export type Layer = "lower" | "full" | "ticker" | "bug";

/** Which layer each template plays on. One graphic per layer can be on air. */
export const LAYER_OF: Record<Template, Layer> = {
  "lower-third": "lower",
  fullscreen: "full",
  ticker: "ticker",
  scorebug: "bug",
};

export const LAYERS: Layer[] = ["bug", "lower", "ticker", "full"];

export interface Item {
  id: string;
  template: Template;
  title: string; // name in the rundown
  data: Record<string, string>;
}

export interface Team {
  name: string;
  short: string;
  colour: string;
  score: number;
  shots: number;
}

/**
 * The game clock, stored so every screen can compute it alone.
 * Displayed time = remainingMs - (now - startedAt) while running.
 * No screen counts ticks, so no screen can drift.
 */
export interface Clock {
  running: boolean;
  remainingMs: number; // when stopped, or at startedAt when running
  startedAt: number; // hub time in ms
  periodMs: number;
}

export interface State {
  version: number;
  rundown: Item[];
  preview: string | null; // item id cued to preview
  program: Partial<Record<Layer, string>>; // item id on air per layer
  home: Team;
  away: Team;
  period: number;
  clock: Clock;
}

export type Command =
  | { type: "cue"; id: string }
  | { type: "take" }
  | { type: "next" }
  | { type: "clear"; layer: Layer }
  | { type: "clearAll" }
  | { type: "update"; id: string; data: Record<string, string> }
  | { type: "add"; item: Item }
  | { type: "remove"; id: string }
  | { type: "move"; id: string; to: number }
  | { type: "score"; team: "home" | "away"; delta: number }
  | { type: "shots"; team: "home" | "away"; delta: number }
  | { type: "period"; value: number }
  | { type: "clock"; action: "start" | "stop" | "reset" }
  | { type: "clockSet"; ms: number };

export class CommandError extends Error {}

export function clockMs(c: Clock, now: number): number {
  if (!c.running) return c.remainingMs;
  return Math.max(0, c.remainingMs - (now - c.startedAt));
}

export function formatClock(ms: number): string {
  // Under one minute, broadcasts show tenths: 0:59.9 ... 0:00.0
  if (ms < 60_000) {
    const tenths = Math.floor(ms / 100);
    return `${Math.floor(tenths / 600)}:${String(Math.floor((tenths % 600) / 10)).padStart(2, "0")}.${tenths % 10}`;
  }
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function itemOf(s: State, id: string): Item {
  const it = s.rundown.find((i) => i.id === id);
  if (!it) throw new CommandError(`no item ${id}`);
  return it;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Applies one command. Pure: returns a new state, or throws CommandError. `now` is hub time. */
export function reduce(s: State, cmd: Command, now: number): State {
  const n: State = structuredClone(s);
  n.version = s.version + 1;
  switch (cmd.type) {
    case "cue":
      itemOf(n, cmd.id);
      n.preview = cmd.id;
      return n;
    case "take": {
      if (!n.preview) throw new CommandError("nothing in preview");
      const it = itemOf(n, n.preview);
      const layer = LAYER_OF[it.template];
      n.program[layer] = it.id;
      // A full-screen card covers the lower third: take it down too, like a real show.
      if (layer === "full") delete n.program.lower;
      // Auto-advance: cue the next item in the rundown, so the operator can keep pressing TAKE.
      const i = n.rundown.findIndex((x) => x.id === it.id);
      n.preview = n.rundown[i + 1]?.id ?? null;
      return n;
    }
    case "next": {
      const i = n.preview ? n.rundown.findIndex((x) => x.id === n.preview) : -1;
      n.preview = n.rundown[i + 1]?.id ?? n.rundown[0]?.id ?? null;
      return n;
    }
    case "clear":
      delete n.program[cmd.layer];
      return n;
    case "clearAll":
      n.program = {};
      return n;
    case "update": {
      const it = itemOf(n, cmd.id);
      for (const [k, v] of Object.entries(cmd.data)) it.data[k] = String(v).slice(0, 200);
      return n;
    }
    case "add":
      if (n.rundown.some((i) => i.id === cmd.item.id)) throw new CommandError(`item ${cmd.item.id} exists`);
      if (!(cmd.item.template in LAYER_OF)) throw new CommandError(`unknown template ${cmd.item.template}`);
      n.rundown.push(structuredClone(cmd.item));
      return n;
    case "remove": {
      itemOf(n, cmd.id);
      n.rundown = n.rundown.filter((i) => i.id !== cmd.id);
      if (n.preview === cmd.id) n.preview = null;
      for (const l of LAYERS) if (n.program[l] === cmd.id) delete n.program[l];
      return n;
    }
    case "move": {
      const it = itemOf(n, cmd.id);
      n.rundown = n.rundown.filter((i) => i.id !== cmd.id);
      n.rundown.splice(clamp(cmd.to, 0, n.rundown.length), 0, it);
      return n;
    }
    case "score":
      n[cmd.team].score = clamp(n[cmd.team].score + cmd.delta, 0, 99);
      return n;
    case "shots":
      n[cmd.team].shots = clamp(n[cmd.team].shots + cmd.delta, 0, 999);
      return n;
    case "period":
      n.period = clamp(Math.round(cmd.value), 1, 9);
      return n;
    case "clock": {
      const c = n.clock;
      if (cmd.action === "start" && !c.running && c.remainingMs > 0) {
        c.running = true;
        c.startedAt = now;
      } else if (cmd.action === "stop" && c.running) {
        c.remainingMs = clockMs(c, now);
        c.running = false;
      } else if (cmd.action === "reset") {
        c.running = false;
        c.remainingMs = c.periodMs;
      }
      return n;
    }
    case "clockSet":
      n.clock.remainingMs = clamp(Math.round(cmd.ms), 0, n.clock.periodMs);
      if (n.clock.running) n.clock.startedAt = now;
      return n;
  }
}

/** Basic shape check for commands that arrive over the network. */
export function isCommand(x: unknown): x is Command {
  if (!x || typeof x !== "object") return false;
  const t = (x as { type?: unknown }).type;
  return typeof t === "string" && ["cue", "take", "next", "clear", "clearAll", "update", "add", "remove", "move", "score", "shots", "period", "clock", "clockSet"].includes(t);
}
