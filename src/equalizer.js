// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 The Andromon authors

// The equalizer for music played on this computer (the music player docked at the bottom, ./player.js).
// Ten bands, from 31 Hz to 16 kHz, ±12 dB each, a preamp, and presets. It shapes the sound on this
// computer only (Web Audio): the song file and the phone are not changed.
//
// One equalizer for the whole app, in a drawer that slides in from the right (toggleDrawer), opened
// by the Music page's Equalizer button and the player bar's. The page stays usable beside it. Kept in localStorage
// "andromon.eq". The sound path is set up the first time music plays (an AudioContext needs a click).
//   <audio> → preamp → low shelf (31 Hz) → 8 peaking bands → high shelf (16 kHz) → limiter → speakers

const KEY = "andromon.eq";
export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const MAX_DB = 12;
export const PRESETS = [
  ["Flat", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
  ["Bass boost", [7, 6, 5, 3, 1, 0, 0, 0, 0, 0]],
  ["Bass cut", [-6, -5, -4, -2, 0, 0, 0, 0, 0, 0]],
  ["Treble boost", [0, 0, 0, 0, 0, 1, 2, 4, 6, 7]],
  ["Vocal", [-3, -2, -1, 1, 4, 4, 3, 1, 0, -1]],
  ["Pop", [-1, 1, 3, 4, 3, 0, -1, -1, 0, 1]],
  ["Rock", [5, 4, 2, -1, -2, -1, 2, 3, 4, 4]],
  ["Jazz", [3, 2, 1, 2, -1, -1, 0, 1, 2, 3]],
  ["Classical", [4, 3, 2, 1, -1, -1, 0, 2, 3, 4]],
  ["Electronic", [5, 4, 1, 0, -2, 2, 1, 2, 4, 5]],
  ["Hip-hop", [6, 5, 2, 3, -1, -1, 1, -1, 2, 3]],
  ["Loudness", [6, 4, 0, 0, -1, 0, -1, -2, 4, 5]],
  ["Spoken word", [-4, -3, -1, 1, 3, 4, 4, 2, 0, -3]],
  ["Late night", [-2, -1, 0, 1, 2, 2, 1, 0, -2, -4]],
];

const load = () => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    const gains = Array.isArray(v.gains) && v.gains.length === BANDS.length ? v.gains.map((g) => Math.max(-MAX_DB, Math.min(MAX_DB, Number(g) || 0))) : PRESETS[0][1].slice();
    return { on: v.on !== false, preset: typeof v.preset === "string" ? v.preset : "Flat", gains, preamp: Math.max(-MAX_DB, Math.min(MAX_DB, Number(v.preamp) || 0)) };
  } catch { return { on: true, preset: "Flat", gains: PRESETS[0][1].slice(), preamp: 0 }; }
};
const state = load();
const listeners = new Set();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
const changed = () => { save(); apply(); for (const f of listeners) f(); };
/** The preset whose bands match, or "Custom". */
const presetName = () => PRESETS.find(([, g]) => g.every((x, i) => x === state.gains[i]))?.[0] || "Custom";

// ---------- the sound path ----------
let ctx = null, pre = null, filters = [], limiter = null;
const attached = new WeakSet();
function build(c, into) {
  const fs = BANDS.map((f, i) => {
    const b = c.createBiquadFilter();
    b.type = i === 0 ? "lowshelf" : i === BANDS.length - 1 ? "highshelf" : "peaking";
    b.frequency.value = f; b.Q.value = 1.1;
    return b;
  });
  fs.reduce((a, b) => (a.connect(b), b));
  if (into) fs[fs.length - 1].connect(into);
  return fs;
}
/** Routes an <audio> through the equalizer. Called when it first plays (needs a user gesture). */
export function attach(audio) {
  if (attached.has(audio) || typeof AudioContext === "undefined") return;
  attached.add(audio);
  try {
    ctx ??= new AudioContext({ latencyHint: "playback" });
    if (!pre) {
      pre = ctx.createGain();
      limiter = ctx.createDynamicsCompressor(); // keeps boosted bands from clipping
      limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.12;
      filters = build(ctx, limiter);
      pre.connect(filters[0]); limiter.connect(ctx.destination);
    }
    ctx.createMediaElementSource(audio).connect(pre);
    audio.addEventListener("play", () => { if (ctx.state === "suspended") ctx.resume().catch(() => {}); });
    apply();
  } catch (e) { console.warn("Equalizer unavailable:", e); }
}
function apply() {
  if (!pre) return;
  const t = ctx.currentTime;
  pre.gain.setTargetAtTime(state.on ? 10 ** (state.preamp / 20) : 1, t, 0.02);
  filters.forEach((f, i) => f.gain.setTargetAtTime(state.on ? state.gains[i] : 0, t, 0.02));
}

// ---------- changing it ----------
export const eq = {
  get: () => ({ ...state, gains: state.gains.slice(), name: presetName() }),
  setOn(on) { state.on = !!on; changed(); },
  setBand(i, db) { state.gains[i] = Math.max(-MAX_DB, Math.min(MAX_DB, Math.round(db * 2) / 2)); state.preset = presetName(); changed(); },
  setPreamp(db) { state.preamp = Math.max(-MAX_DB, Math.min(MAX_DB, Math.round(db * 2) / 2)); changed(); },
  usePreset(name) { const p = PRESETS.find(([n]) => n === name); if (!p) return; state.gains = p[1].slice(); state.preset = name; state.on = true; changed(); },
  reset() { state.gains = PRESETS[0][1].slice(); state.preamp = 0; state.preset = "Flat"; changed(); },
  subscribe(f) { listeners.add(f); return () => listeners.delete(f); },
};

// ---------- the panel ----------
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fmtHz = (f) => (f >= 1000 ? `${f / 1000}k` : String(f));
const fmtDb = (v) => (v > 0 ? "+" : "") + (Number.isInteger(v) ? v : v.toFixed(1));

/** The response curve: what the bands do together, from 20 Hz to 20 kHz, drawn on a canvas. */
function drawCurve(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const g = canvas.getContext("2d"); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
  const css = getComputedStyle(canvas);
  const N = 160, freqs = new Float32Array(N);
  for (let i = 0; i < N; i++) freqs[i] = 20 * 1000 ** (i / (N - 1)); // 20 Hz … 20 kHz, evenly on a log scale
  const total = new Float32Array(N).fill(state.on ? state.preamp : 0);
  // The curve is worked out on filters of its own, so it is drawn before anything has played.
  const oc = new OfflineAudioContext(1, 1, 44100);
  const fs = build(oc);
  const mag = new Float32Array(N), ph = new Float32Array(N);
  fs.forEach((f, i) => { f.gain.value = state.on ? state.gains[i] : 0; f.getFrequencyResponse(freqs, mag, ph); for (let k = 0; k < N; k++) total[k] += 20 * Math.log10(mag[k]); });
  // The same scale as the sliders under it: ±12 dB over the track, less half a knob at each end.
  const y = (db) => 8 + (1 - (Math.max(-MAX_DB, Math.min(MAX_DB, db)) + MAX_DB) / (2 * MAX_DB)) * (h - 16);
  g.strokeStyle = css.getPropertyValue("--eq-grid") || "rgba(127,127,127,.25)"; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  g.beginPath();
  for (let k = 0; k < N; k++) { const x = (k / (N - 1)) * w; k ? g.lineTo(x, y(total[k])) : g.moveTo(x, y(total[k])); }
  const line = css.getPropertyValue("--eq-line").trim() || "#9cd237";
  g.strokeStyle = line; g.lineWidth = 2.5; g.lineJoin = "round"; g.stroke();
  g.lineTo(w, h); g.lineTo(0, h); g.closePath();
  g.globalAlpha = 0.14; g.fillStyle = line; g.fill(); g.globalAlpha = 1;
}

/** A panel with the switch, the presets, the ten bands and the preamp. Follows the shared state. */
export function panel({ compact = false, title = true } = {}) {
  const root = make("div", "eq" + (compact ? " compact" : ""));
  root.setAttribute("role", "group"); root.setAttribute("aria-label", "Equalizer");
  const sw = make("button", "eq-switch"); sw.type = "button"; sw.setAttribute("role", "switch");
  sw.append(make("span", "eq-knob"));
  sw.onclick = () => eq.setOn(!state.on);
  const swLabel = make("span", "eq-onlabel");
  const select = make("select", "eq-presets"); select.setAttribute("aria-label", "Preset");
  for (const [n] of PRESETS) { const o = make("option", null, n); o.value = n; select.append(o); }
  const custom = make("option", null, "Custom"); custom.value = "Custom"; custom.disabled = true; select.append(custom);
  select.onchange = () => eq.usePreset(select.value);
  const reset = make("button", "btn sm", "Reset"); reset.type = "button"; reset.onclick = () => eq.reset();
  reset.title = "Back to flat: every band and the preamp at 0 dB";
  const head = make("div", "eq-head");
  if (title) head.append(make("b", "eq-title", "Equalizer"));
  head.append(sw, swLabel, make("span", "eq-gap"), select, reset);

  const curve = make("canvas", "eq-curve"); curve.setAttribute("aria-hidden", "true");
  const bands = make("div", "eq-bands");
  const rows = BANDS.map((f, i) => {
    const input = make("input"); input.type = "range"; input.min = -MAX_DB; input.max = MAX_DB; input.step = 0.5;
    input.setAttribute("orient", "vertical"); input.setAttribute("aria-label", `${fmtHz(f)}Hz`);
    input.oninput = () => eq.setBand(i, Number(input.value));
    input.ondblclick = () => eq.setBand(i, 0);
    const val = make("span", "eq-db");
    const col = make("label", "eq-band");
    col.append(val, make("span", "eq-track"), make("span", "eq-hz", fmtHz(f)));
    col.querySelector(".eq-track").append(input);
    bands.append(col);
    return { input, val };
  });
  const preIn = make("input"); preIn.type = "range"; preIn.min = -MAX_DB; preIn.max = MAX_DB; preIn.step = 0.5;
  preIn.setAttribute("aria-label", "Preamp");
  preIn.oninput = () => eq.setPreamp(Number(preIn.value));
  preIn.ondblclick = () => eq.setPreamp(0);
  const preVal = make("span", "eq-db");
  const preRow = make("div", "eq-pre");
  preRow.append(make("span", "eq-pre-k", "Preamp"), preIn, preVal);
  const note = make("p", "eq-note", "Shapes the sound on this computer only. Double-click a slider to set it back to 0 dB.");
  const graph = make("div", "eq-graph"); graph.append(curve, bands);
  root.append(head, graph, preRow, note);

  function render() {
    sw.setAttribute("aria-checked", String(state.on)); sw.classList.toggle("on", state.on);
    swLabel.textContent = state.on ? "On" : "Off";
    root.classList.toggle("off", !state.on);
    const name = presetName();
    custom.hidden = name !== "Custom"; select.value = name;
    rows.forEach(({ input, val }, i) => { input.value = state.gains[i]; val.textContent = fmtDb(state.gains[i]); });
    preIn.value = state.preamp; preVal.textContent = `${fmtDb(state.preamp)} dB`;
    drawCurve(curve);
  }
  const off = eq.subscribe(render);
  // Drawn again when it is resized (or shown), and forgotten once it leaves the page.
  const ro = new ResizeObserver(() => { if (!root.isConnected && root.dataset.seen) { off(); ro.disconnect(); return; } if (root.isConnected) root.dataset.seen = "1"; drawCurve(curve); });
  ro.observe(root);
  render();
  return root;
}

// ---------- the drawer ----------
let drawer = null, opener = null;
const drawerListeners = new Set();
/** Opens or closes the equalizer drawer; `from` is the button that opened it (focus goes back there). */
export function toggleDrawer(show, from) {
  if (!drawer) {
    const close = make("button", "eqd-x"); close.type = "button"; close.setAttribute("aria-label", "Close the equalizer"); close.title = "Close: Esc";
    close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    close.onclick = () => toggleDrawer(false);
    const head = make("div", "eqd-head");
    head.append(make("h2", null, "Equalizer"), close);
    drawer = make("div", "eqd");
    drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-label", "Equalizer");
    drawer.hidden = true;
    drawer.append(head, panel({ title: false }));
    document.body.append(drawer);
    addEventListener("keydown", (e) => { if (e.key === "Escape" && !drawer.hidden && !e.defaultPrevented) { e.preventDefault(); toggleDrawer(false); } });
  }
  const on = show ?? drawer.hidden;
  if (on === !drawer.hidden) return on;
  if (on) {
    opener = from || document.activeElement;
    drawer.hidden = false;
    requestAnimationFrame(() => drawer.classList.add("open"));
    drawer.querySelector(".eq-switch")?.focus({ preventScroll: true });
  } else {
    drawer.classList.remove("open");
    setTimeout(() => { if (!drawer.classList.contains("open")) drawer.hidden = true; }, 200);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }
  document.documentElement.classList.toggle("has-eqd", on);
  for (const f of drawerListeners) f(on);
  return on;
}
/** Calls f(open) whenever the drawer opens or closes (buttons show it as pressed). */
export const onDrawer = (f) => { drawerListeners.add(f); return () => drawerListeners.delete(f); };
