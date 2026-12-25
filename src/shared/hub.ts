/**
 * The hub logic, shared by the Node server and the browser's no-server mode.
 * It owns the state, applies commands, and tells everyone the result.
 */
import type { FromHub, Role, ToHub } from "./protocol.ts";
import { CommandError, isCommand, reduce, type State } from "./state.ts";

export interface Peer {
  role: Role | null;
  send(msg: FromHub): void;
}

export class Hub {
  readonly peers = new Set<Peer>();
  state: State;
  private now: () => number;

  constructor(state: State, now: () => number = () => Date.now()) {
    this.state = state;
    this.now = now;
  }

  join(p: Peer): void {
    this.peers.add(p);
  }

  leave(p: Peer): void {
    this.peers.delete(p);
    this.broadcastPeers();
  }

  handle(p: Peer, raw: unknown): void {
    const msg = raw as ToHub;
    if (!msg || typeof msg !== "object") return;
    if (msg.kind === "hello") {
      p.role = msg.role === "control" ? "control" : "output";
      p.send({ kind: "state", state: this.state });
      this.broadcastPeers();
    } else if (msg.kind === "ping") {
      p.send({ kind: "pong", t0: Number(msg.t0), ts: this.now() });
    } else if (msg.kind === "cmd") {
      // Outputs only display. Only a control panel may change the show.
      if (p.role !== "control") return p.send({ kind: "error", id: msg.id, message: "outputs cannot send commands" });
      if (!isCommand(msg.cmd)) return p.send({ kind: "error", id: msg.id, message: "bad command" });
      try {
        this.state = reduce(this.state, msg.cmd, this.now());
      } catch (e) {
        return p.send({ kind: "error", id: msg.id, message: e instanceof CommandError ? e.message : "command failed" });
      }
      this.broadcast({ kind: "state", state: this.state });
    }
  }

  broadcast(msg: FromHub): void {
    for (const p of this.peers) p.send(msg);
  }

  private broadcastPeers(): void {
    let control = 0;
    let output = 0;
    for (const p of this.peers) {
      if (p.role === "control") control++;
      else if (p.role === "output") output++;
    }
    this.broadcast({ kind: "peers", control, output });
  }
}
