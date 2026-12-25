/**
 * Messages between clients and the hub. JSON over a WebSocket, or over a BroadcastChannel
 * when there is no server (several tabs of one browser).
 */
import type { Command, State } from "./state.ts";

export type Role = "control" | "output";

export type ToHub =
  | { kind: "hello"; role: Role; name: string }
  | { kind: "cmd"; id: number; cmd: Command }
  | { kind: "ping"; t0: number };

export type FromHub =
  | { kind: "state"; state: State }
  | { kind: "pong"; t0: number; ts: number }
  | { kind: "error"; id: number; message: string }
  | { kind: "peers"; control: number; output: number };

/**
 * Estimates the hub's clock from ping/pong round trips, like NTP.
 * offset = hub time - local time, assuming the reply took half the round trip.
 * The sample with the shortest round trip is the most trustworthy, so that one wins.
 */
export class TimeSync {
  private samples: { offset: number; rtt: number }[] = [];
  private keep: number;

  constructor(keep = 8) {
    this.keep = keep;
  }

  add(t0: number, ts: number, t1: number): void {
    const rtt = t1 - t0;
    if (rtt < 0) return;
    this.samples.push({ offset: ts - (t0 + t1) / 2, rtt });
    if (this.samples.length > this.keep) this.samples.shift();
  }

  get offset(): number {
    if (!this.samples.length) return 0;
    return this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).offset;
  }

  get rtt(): number {
    return this.samples.length ? Math.min(...this.samples.map((s) => s.rtt)) : NaN;
  }

  hubNow(local = Date.now()): number {
    return local + this.offset;
  }
}
