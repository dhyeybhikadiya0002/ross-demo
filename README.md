# Keyline

Live broadcast graphics, controlled from a browser.

An operator runs a rundown of graphics (scorebug, lower thirds, ticker, full-screen cards) with **Preview** and **Program** monitors and a big **TAKE** button.
The graphics output is a transparent 1920×1080 web page. You load it in OBS or vMix as a browser source, over the camera.
Every output stays in sync through a small WebSocket server, down to the game clock.

> Unofficial portfolio project by Dhyey Bhikadiya. Not affiliated with any broadcast equipment maker.
> Teams, players and headlines are invented.

**Live demo (no-server mode):** https://dhyeybhikadiya0002.github.io/ross-demo/

![Keyline control panel with preview and program monitors](docs/screenshot.png)

A 47-second demo video is in [docs/demo.mp4](docs/demo.mp4).

## What it does

**Control panel** (`index.html`)
- **Rundown:** click to cue to preview, double-click to take. Add, edit and remove graphics.
- **Preview / Program:** both monitors are real outputs, the same page OBS would load. The Program monitor shows an **ON AIR** tally.
- **TAKE / NEXT / CLEAR:**
  - TAKE puts the preview on air and cues the next item, so an operator can keep pressing one key.
  - CLEAR takes down one layer, or all of them.
- **Game panel:** score, shots, period, and a game clock with start, stop, reset and set.
- **Edit on air:** fix a typo in a live lower third. The text updates without the graphic animating again.
- **Keyboard:**

  | Key | Action |
  | --- | --- |
  | Space / Enter | TAKE |
  | N or ↓ | Next item |
  | Esc | Clear all |
  | 1 to 4 | Clear one layer |
  | Q / P | Goal home / away |
  | C | Start or stop the clock |

**Graphics output** (`output.html`)
- **Four layers:** scorebug, lower third, ticker and full-screen card. One graphic per layer.
- **Layer rule:** a full-screen card takes the lower third down; the scorebug stays.
- **Animation:** graphics wipe in and out. A goal flashes the score.
- **Background:** transparent by default. `?bg=1` adds a stand-in rink, for monitors and demos.

## How it stays in sync

```
 control panel ──cmd──►  hub (server)  ──state──► every output and panel
                         reduce(state, cmd)
```

- **One source of truth.** Only the hub runs `reduce(state, command)`. It sends the new state to every client. A panel redraws only from what the hub sends back, so the operator sees exactly what is on air.
- **Outputs are read-only.** The hub rejects commands from outputs, and checks every command's shape.
- **A clock that cannot drift.**
  - The clock is not counted on each screen. The state stores `remainingMs` and the hub time when it started.
  - Each output computes `remaining - (hubNow - startedAt)` every frame.
  - To know `hubNow`, each client pings the hub every 2 s and estimates the offset, like NTP. The sample with the shortest round trip wins.
  - So two outputs on two machines show the same tenth of a second.
- **No server? It still works.** If no WebSocket server answers (for example on GitHub Pages):
  - the control page becomes the hub itself
  - tabs of the same browser sync over a `BroadcastChannel`
  - that is how the live demo runs

## Run it

You need Node.js 22.6 or newer (it runs the TypeScript server directly).

```bash
npm install
npm run serve        # build, then start on http://localhost:8090
```

- Control panel: http://localhost:8090/
- Output for OBS or vMix: http://localhost:8090/output.html
  - Add a **Browser** source, 1920 × 1080. The background is transparent.
  - Open the control panel on another machine on the same network with `http://<server-ip>:8090/`.

```bash
npm test             # 18 tests, including a real WebSocket round trip
npm run dev          # Vite dev server (run `npm start` too, for the WebSocket hub)
```

## Tests

`src/shared/shared.test.ts` covers:

- **TAKE:** puts an item on its layer and cues the next one. A new lower third replaces the old one.
- **Layer rules:** a full-screen card clears the lower third but not the scorebug. Clear one layer, and clear all.
- **Refusals:** a TAKE with an empty preview is refused, and the state is unchanged.
- **Editing:** editing on air keeps the graphic on air. Removing an item takes it off air.
- **Clock:**
  - start, stop and resume give exact values at any time
  - it never goes below zero
  - it shows tenths in the last minute
- **Time sync** trusts the fastest round trip.
- **Hub:**
  - it sends state on hello and broadcasts after commands
  - outputs and bad commands are rejected
  - pong carries hub time
- **End to end:** a real server, one control panel and two outputs over WebSockets. A TAKE reaches both outputs, and the peer counts are right.

## Project layout

```
src/shared/state.ts     show state, commands, reduce(), clock maths
src/shared/protocol.ts  messages and time sync
src/shared/hub.ts       the hub, shared by the server and no-server mode
src/shared/show.ts      the sample show
src/client/link.ts      WebSocket connection, or BroadcastChannel fallback
src/client/control.ts   control panel
src/client/output.ts    graphics renderer
server/server.ts        static files + WebSocket hub (Node, ws)
```

## Limits

- No login. Run the server on a trusted network only.
- One show at a time. State lives in memory and resets when the server restarts.
- No video. Keying over the camera happens in OBS or vMix.
- Fonts come from the system. A broadcast would ship its own font files.
- Templates are code. A real character generator has a template designer.

## What I would do next

1. Save and load shows, with a history to undo a TAKE.
2. A data feed: pull the score and clock from a scoreboard controller or a sports data API.
3. Template files, so new graphics need no code.
4. A sync test: two outputs on two machines, filmed together, to measure the real frame difference.

## License

MIT
