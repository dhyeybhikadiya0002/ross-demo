/**
 * Graphics output. Draws the program (or the preview) on a 1920 x 1080 stage.
 *
 * Each on-air item is a DOM element keyed by item id:
 * - a new item animates in
 * - a removed item animates out, then is deleted
 * - an item whose data changed is updated in place, without animating again
 * The game clock is computed every frame from shared hub time, so all outputs agree.
 */
import { LAYER_OF, LAYERS, clockMs, formatClock, type Item, type Layer, type State } from "../shared/state.ts";
import { connect } from "./link.ts";

const params = new URLSearchParams(location.search);
const mode = params.get("mode") === "preview" ? "preview" : "program";
if (params.has("bg")) document.body.classList.add("with-bg");

const stage = document.getElementById("stage")!;
const layersEl = document.getElementById("layers")!;
const statusEl = document.getElementById("status")!;

function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  stage.style.transform = `scale(${s})`;
  stage.style.left = `${(innerWidth - 1920 * s) / 2}px`;
  stage.style.top = `${(innerHeight - 1080 * s) / 2}px`;
}
addEventListener("resize", fit);
fit();

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const ordinal = (n: number) => (n <= 3 ? ["1st", "2nd", "3rd"][n - 1] : n === 4 ? "OT" : `${n - 3}OT`);

/** What should be visible: the program, or for preview, the program as it would be after TAKE. */
function look(s: State): Partial<Record<Layer, string>> {
  const out = { ...s.program };
  if (mode === "preview" && s.preview) {
    const it = s.rundown.find((i) => i.id === s.preview);
    if (it) {
      const layer = LAYER_OF[it.template];
      out[layer] = it.id;
      if (layer === "full") delete out.lower;
    }
  }
  return out;
}

function html(it: Item, s: State): string {
  const d = it.data;
  switch (it.template) {
    case "scorebug":
      return `<div class="team"><span class="chip" style="background:${esc(s.home.colour)}"></span><span class="abbr">${esc(s.home.short)}</span><span class="score" data-team="home">${s.home.score}</span></div>
        <div class="team"><span class="chip" style="background:${esc(s.away.colour)}"></span><span class="abbr">${esc(s.away.short)}</span><span class="score" data-team="away">${s.away.score}</span></div>
        <div class="time"><span class="per">${ordinal(s.period)}</span><span class="clk"></span></div>`;
    case "lower-third":
      return `<div class="name">${esc(d.name)}</div><br><div class="line2">${esc(d.line2)}</div>`;
    case "ticker": {
      const dur = Math.max(18, (d.text ?? "").length / 9);
      return `<div class="label">${esc(d.label || "AROUND THE LEAGUE")}</div><div class="track"><div class="text" style="--dur:${dur}s">${esc(d.text)}</div></div>`;
    }
    case "fullscreen":
      return `<h1>${esc(d.heading)}</h1><div class="cols">
        <div><h2><i style="background:${esc(s.home.colour)}"></i>${esc(s.home.name)}</h2><pre>${esc(d.left)}</pre></div>
        <div><h2><i style="background:${esc(s.away.colour)}"></i>${esc(s.away.name)}</h2><pre>${esc(d.right)}</pre></div></div>`;
  }
}

const CLASS: Record<Layer, string> = { bug: "bug", lower: "lower", ticker: "ticker", full: "full" };
const live = new Map<Layer, { id: string; el: HTMLElement; sig: string }>();
let state: State | null = null;
let prevScores = { home: -1, away: -1 };

function render(s: State) {
  const want = look(s);
  for (const layer of LAYERS) {
    const id = want[layer];
    const cur = live.get(layer);
    const item = id ? s.rundown.find((i) => i.id === id) : undefined;
    const sig = item ? JSON.stringify([item.data, item.template === "scorebug" ? [s.home, s.away, s.period] : null]) : "";
    if (cur && cur.id === id) {
      if (cur.sig !== sig && item) {
        // Same graphic, new data: update in place. No new animation on air.
        cur.el.innerHTML = html(item, s);
        cur.sig = sig;
      }
      continue;
    }
    if (cur) {
      const el = cur.el;
      el.classList.remove("in");
      el.classList.add("out");
      setTimeout(() => el.remove(), 450);
      live.delete(layer);
    }
    if (item) {
      const el = document.createElement("div");
      el.className = `${CLASS[layer]} g`;
      el.style.setProperty("--accent", s.home.colour);
      el.innerHTML = html(item, s);
      layersEl.appendChild(el);
      requestAnimationFrame(() => el.classList.add("in"));
      live.set(layer, { id: item.id, el, sig });
    }
  }
  // Goal: flash the score that went up.
  for (const team of ["home", "away"] as const) {
    if (prevScores[team] >= 0 && s[team].score > prevScores[team]) {
      const el = layersEl.querySelector<HTMLElement>(`.bug .score[data-team="${team}"]`);
      if (el) {
        el.classList.remove("flash");
        void el.offsetWidth;
        el.classList.add("flash");
      }
    }
    prevScores[team] = s[team].score;
  }
}

const link = await connect("output", mode === "preview" ? "preview monitor" : params.has("bg") ? "program monitor" : "output");
link.onState((s) => {
  state = s;
  render(s);
});
link.onStatus((ok) => (statusEl.textContent = ok ? "" : "reconnecting…"));

function tick() {
  if (state) {
    const el = layersEl.querySelector<HTMLElement>(".bug .clk");
    if (el) {
      el.textContent = formatClock(clockMs(state.clock, link.sync.hubNow()));
      el.parentElement!.classList.toggle("stopped", !state.clock.running);
    }
  }
  requestAnimationFrame(tick);
}
tick();
