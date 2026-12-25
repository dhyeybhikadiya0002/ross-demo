/**
 * Keyline server: serves the built pages and runs the hub over WebSockets.
 *
 *   npm run serve           build, then start on http://localhost:8090
 *   PORT=9000 npm start     another port
 *
 * Control panel:  http://<host>:8090/
 * Graphics output for OBS or vMix (browser source, 1920x1080):  http://<host>:8090/output.html
 */
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { Hub, type Peer } from "../src/shared/hub.ts";
import { initialShow } from "../src/shared/show.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

export interface Running {
  server: Server;
  hub: Hub;
  port: number;
  close(): Promise<void>;
}

export async function start(port: number, distDir?: string): Promise<Running> {
  const dist = distDir ?? resolve(fileURLToPath(new URL(".", import.meta.url)), "../dist");
  const hub = new Hub(initialShow());

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const rel = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
    const file = normalize(join(dist, rel));
    if (!file.startsWith(dist)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" }).end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("not found (did you run npm run build?)\n");
    }
  });

  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 64 * 1024 });
  wss.on("connection", (ws: WebSocket) => {
    const peer: Peer = { role: null, send: (m) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m)) };
    hub.join(peer);
    ws.on("message", (data) => {
      try {
        hub.handle(peer, JSON.parse(String(data)));
      } catch {
        /* ignore malformed JSON */
      }
    });
    ws.on("close", () => hub.leave(peer));
  });

  await new Promise<void>((ok) => server.listen(port, ok));
  const actual = (server.address() as { port: number }).port;
  return {
    server,
    hub,
    port: actual,
    close: () =>
      new Promise((ok) => {
        for (const c of wss.clients) c.terminate();
        wss.close();
        server.close(() => ok());
      }),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8090);
  const r = await start(port);
  console.log(`Keyline on http://localhost:${r.port}/  ·  output: http://localhost:${r.port}/output.html`);
}
