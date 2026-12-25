/**
 * The operator's control panel.
 * Every button sends one command to the hub. The page redraws only from the state the hub sends back,
 * so what the operator sees is exactly what every output has.
 */
import { LAYER_OF, LAYERS, clockMs, formatClock, type Command, type Item, type Layer, type State, type Template } from "../shared/state.ts";
import { connect } from "./link.ts";

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const LABEL: Record<Template, string> = { "lower-third": "L3", fullscreen: "FS", ticker: "TK", scorebug: "SB" };
const LAYER_NAME: Record<Layer, string> = { bug: "Bug", lower: "Lower", ticker: "Ticker", full: "Full" };
const FIELDS: Record<Template, { key: string; label: string; multi?: boolean }[]> = {
  "lower-third": [{ key: "name", label: "Name" }, { key: "line2", label: "Second line" }],
  fullscreen: [{ key: "heading", label: "Heading" }, { key: "left", label: "Home column", multi: true }, { key: "right", label: "Away column", multi: true }],
  ticker: [{ key: "label", label: "Label" }, { key: "text", label: "Crawl text" }],
  scorebug: [],
};

const link = await connect("control", "control panel");
let S: State | null = null;
let peers = { control: 0, output: 0 };
let editing: string | null = null;
let dirty = false;

// The monitors are real outputs: the same page OBS would load.
const q = link.mode === "local" ? "&local=1" : "";
($("pvw") as HTMLIFrameElement).src = `./output.html?mode=preview&bg=1${q}`;
($("pgm") as HTMLIFrameElement).src = `./output.html?bg=1${q}`;
$("output-url").innerHTML =
  link.mode === "server"
    ? `OBS / vMix browser source (1920×1080): <a href="./output.html" target="_blank">${esc(new URL("./output.html", location.href).href)}</a>`
    : `No server found: running in this browser only. Open <a href="./output.html" target="_blank">output.html</a> in another tab of this browser for a clean output.`;

const send = (cmd: Command) => link.send(cmd);
link.onError((m) => toast(m));
link.onPeers((p) => {
  peers = p;
  renderStatus();
});
link.onState((s) => {
  const first = !S;
  S = s;
  // The editor stays on the item the operator clicked, even after TAKE cues the next one.
  if (first || !s.rundown.some((i) => i.id === editing)) editing = s.preview ?? null;
  render();
});

function toast(msg: string) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

function renderStatus() {
  const rtt = link.sync.rtt;
  const onAir = S ? Object.keys(S.program).length : 0;
  $("status").innerHTML = [
    `<span class="chip ok">${link.mode === "server" ? "server · WebSocket" : "local · this browser"}</span>`,
    link.mode === "server" ? `<span class="chip">round trip ${Number.isFinite(rtt) ? rtt.toFixed(0) + " ms" : "…"}</span>` : "",
    `<span class="chip">${peers.output} output${peers.output === 1 ? "" : "s"} · ${peers.control} panel${peers.control === 1 ? "" : "s"}</span>`,
    `<span class="chip ${onAir ? "bad" : ""}">${onAir} on air</span>`,
  ].join("");
}

function render() {
  if (!S) return;
  const s = S;
  renderStatus();
  const pvwItem = s.rundown.find((i) => i.id === s.preview);
  $("pvw-name").textContent = pvwItem ? `· ${pvwItem.title}` : "· (empty)";
  const onAir = LAYERS.filter((l) => s.program[l]).map((l) => s.rundown.find((i) => i.id === s.program[l])?.title).filter(Boolean);
  $("pgm-names").textContent = onAir.length ? `· ${onAir.join(" + ")}` : "";
  $("tally").classList.toggle("on", onAir.length > 0);
  $("tally").textContent = onAir.length ? "● ON AIR" : "PROGRAM";

  $("layer-clear").innerHTML = LAYERS.map((l, i) => `<button data-layer="${l}" class="${s.program[l] ? "on" : ""}" title="Clear ${LAYER_NAME[l]} (${i + 1})">✕ ${LAYER_NAME[l]}</button>`).join("");
  $("layer-clear").querySelectorAll<HTMLButtonElement>("button").forEach((b) => (b.onclick = () => send({ type: "clear", layer: b.dataset.layer as Layer })));

  const onAirIds = new Set(Object.values(s.program));
  $("rundown").innerHTML = s.rundown
    .map((it) => {
      const pvw = it.id === s.preview;
      const pgm = onAirIds.has(it.id);
      const sub = it.template === "lower-third" ? it.data.name : it.template === "fullscreen" ? it.data.heading : "";
      return `<li data-id="${esc(it.id)}" class="${pvw ? "pvw" : ""} ${pgm ? "pgm" : ""}"><span class="ico">${LABEL[it.template]}</span>
        <span class="t">${esc(it.title)}${sub ? `<small>${esc(sub)}</small>` : ""}</span>
        <span>${pvw ? '<span class="badge pvw">PVW</span>' : ""} ${pgm ? '<span class="badge pgm">ON AIR</span>' : ""}</span></li>`;
    })
    .join("");
  $("rundown").querySelectorAll<HTMLLIElement>("li").forEach((li) => {
    li.onclick = () => {
      dirty = false;
      editing = li.dataset.id!;
      send({ type: "cue", id: li.dataset.id! });
    };
    li.ondblclick = () => {
      send({ type: "cue", id: li.dataset.id! });
      send({ type: "take" });
    };
  });

  $("teams").innerHTML = (["home", "away"] as const)
    .map((t) => {
      const tm = s[t];
      return `<div class="team" style="--c:${esc(tm.colour)}"><div class="n">${esc(tm.name)}</div><div class="sc">${tm.score}</div>
        <div class="row"><button data-score="${t}" data-d="-1" aria-label="${esc(tm.short)} score down">−1</button><button class="goal" data-score="${t}" data-d="1" title="${t === "home" ? "Q" : "P"}">GOAL +1</button></div>
        <div class="shots">Shots <button data-shots="${t}" data-d="-1" aria-label="shots down">−</button> <b>${tm.shots}</b> <button data-shots="${t}" data-d="1" aria-label="shots up">+</button></div></div>`;
    })
    .join("");
  $("teams").querySelectorAll<HTMLButtonElement>("button[data-score]").forEach((b) => (b.onclick = () => send({ type: "score", team: b.dataset.score as "home", delta: Number(b.dataset.d) })));
  $("teams").querySelectorAll<HTMLButtonElement>("button[data-shots]").forEach((b) => (b.onclick = () => send({ type: "shots", team: b.dataset.shots as "home", delta: Number(b.dataset.d) })));
  $("period").textContent = String(s.period);
  $("clock-toggle").textContent = s.clock.running ? "Stop" : "Start";

  renderEditor(s);
}

function renderEditor(s: State) {
  const it = s.rundown.find((i) => i.id === editing);
  $("edit-name").textContent = it ? `· ${it.title}` : "";
  if (!it) {
    $("editor").innerHTML = `<p class="hint">Click a rundown item to edit it.</p>`;
    return;
  }
  if (dirty && document.activeElement && $("editor").contains(document.activeElement)) return; // do not wipe typing
  const fields = FIELDS[it.template];
  const onAir = Object.values(s.program).includes(it.id);
  $("editor").innerHTML =
    (fields.length
      ? fields.map((f) => `<label for="f-${f.key}">${f.label}</label>${f.multi ? `<textarea id="f-${f.key}" rows="6">${esc(it.data[f.key])}</textarea>` : `<input id="f-${f.key}" value="${esc(it.data[f.key])}">`}`).join("")
      : `<p class="hint">The scorebug reads the Game panel. Nothing to edit here.</p>`) +
    `<div class="row">${fields.length ? `<button id="ed-apply">${onAir ? "Update on air" : "Save"}</button>` : ""}<button id="ed-remove" class="danger">Remove</button></div>`;
  $("editor").querySelectorAll("input, textarea").forEach((el) => el.addEventListener("input", () => (dirty = true)));
  const apply = document.getElementById("ed-apply");
  if (apply)
    apply.onclick = () => {
      const data: Record<string, string> = {};
      for (const f of fields) data[f.key] = ($(`f-${f.key}`) as HTMLInputElement).value;
      dirty = false;
      send({ type: "update", id: it.id, data });
    };
  $("ed-remove").onclick = () => {
    dirty = false;
    send({ type: "remove", id: it.id });
  };
}

$("take").onclick = () => send({ type: "take" });
$("next").onclick = () => send({ type: "next" });
$("clear-all").onclick = () => send({ type: "clearAll" });
$("clock-toggle").onclick = () => S && send({ type: "clock", action: S.clock.running ? "stop" : "start" });
$("clock-reset").onclick = () => send({ type: "clock", action: "reset" });
$("per-up").onclick = () => S && send({ type: "period", value: S.period + 1 });
$("per-dn").onclick = () => S && send({ type: "period", value: S.period - 1 });
$("clock-set-btn").onclick = () => {
  const m = ($("clock-set") as HTMLInputElement).value.trim().match(/^(\d{1,2}):(\d{2})(?:\.(\d))?$/);
  if (!m) return toast("Use m:ss, for example 12:30");
  send({ type: "clockSet", ms: (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(m[3] ?? 0) * 100 });
};
$("add").onclick = () => {
  const template = ($("add-template") as HTMLSelectElement).value as Template;
  const id = `${template}-${Date.now().toString(36)}`;
  const data: Record<string, string> =
    template === "lower-third" ? { name: "New name", line2: "Second line" } : template === "fullscreen" ? { heading: "Heading", left: "", right: "" } : { label: "", text: "New ticker text" };
  const item: Item = { id, template, title: template === "lower-third" ? "New lower third" : template === "fullscreen" ? "New card" : "New ticker", data };
  dirty = false;
  editing = id;
  send({ type: "add", item });
  send({ type: "cue", id });
};

addEventListener("keydown", (e) => {
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea, select")) return;
  const k = e.key.toLowerCase();
  const map: Record<string, Command | undefined> = {
    " ": { type: "take" }, enter: { type: "take" }, n: { type: "next" }, arrowdown: { type: "next" }, escape: { type: "clearAll" },
    q: { type: "score", team: "home", delta: 1 }, p: { type: "score", team: "away", delta: 1 },
    c: S ? { type: "clock", action: S.clock.running ? "stop" : "start" } : undefined,
    "1": { type: "clear", layer: "bug" }, "2": { type: "clear", layer: "lower" }, "3": { type: "clear", layer: "ticker" }, "4": { type: "clear", layer: "full" },
  };
  const cmd = map[k];
  if (cmd) {
    e.preventDefault();
    send(cmd);
  }
});

function tick() {
  if (S) {
    $("clock").textContent = formatClock(clockMs(S.clock, link.sync.hubNow()));
    $("clock").classList.toggle("running", S.clock.running);
  }
  requestAnimationFrame(tick);
}
tick();
setInterval(renderStatus, 2000);

export { LAYER_OF };
