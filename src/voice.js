// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 The Andromon authors

// Voice typing: say it, and the words are typed into the text field. Part of AI features (./ai.js):
// off until the person opts in there, and it has its own switch under it.
//
// Speech becomes text on this computer, with Whisper in a worker (./voiceworker.js); the recording is
// never saved and never leaves this computer. The model is downloaded once, after asking (its size is
// shown first), and can be removed again in Settings › AI features › Voice typing.
//
// Where: a microphone button beside Ask your phone's question, the screen mirror's "Type here" box,
// a new text message and notification replies (micFor), and ⌘/Ctrl + Shift + Space in any text field.
// The first press starts listening, the second (or the Stop button, or Enter) stops it and types what
// was said where the cursor was; Esc throws it away. A pill at the bottom says what is happening.

import { ai } from "./ai.js";

const KEY = "andromon.voice";
// [id, name, what it's like, MB to download on the processor, MB with a graphics chip (WebGPU: a full-size
// encoder and a 4-bit decoder, bigger files but much faster)]
export const MODELS = [
  ["onnx-community/whisper-tiny", "Tiny", "fastest, fine for short notes", 40, 120],
  ["onnx-community/whisper-base", "Base", "a good balance", 76, 205],
  ["onnx-community/whisper-small", "Small", "most accurate, slower", 248, 585],
];
/** "Base · about 205 MB · a good balance": the size this computer will download. */
export const modelLabel = (id) => {
  const m = MODELS.find(([x]) => x === id) || MODELS[1];
  return `${m[1]} · about ${globalThis.navigator?.gpu ? m[4] : m[3]} MB · ${m[2]}`;
};
export const LANGUAGES = [
  ["", "Detect automatically"], ["english", "English"], ["sinhalese", "Sinhala"], ["tamil", "Tamil"], ["hindi", "Hindi"],
  ["arabic", "Arabic"], ["chinese", "Chinese"], ["dutch", "Dutch"], ["french", "French"], ["german", "German"], ["indonesian", "Indonesian"],
  ["italian", "Italian"], ["japanese", "Japanese"], ["korean", "Korean"], ["malay", "Malay"], ["polish", "Polish"], ["portuguese", "Portuguese"],
  ["russian", "Russian"], ["spanish", "Spanish"], ["swedish", "Swedish"], ["thai", "Thai"], ["turkish", "Turkish"], ["ukrainian", "Ukrainian"], ["urdu", "Urdu"], ["vietnamese", "Vietnamese"],
];
const MAX_SECONDS = 120;
const CACHE = "transformers-cache";
const isMac = /Mac/.test(globalThis.navigator?.platform || "");
export const SHORTCUT = isMac ? "⌘ + Shift + Space" : "Ctrl + Shift + Space";
const MIC = '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>';
const STOP = '<rect x="6" y="6" width="12" height="12" rx="2" class="fill"/>';

export function initVoice({ el, toast, showError, confirmDialog, micAccess }) {
  const prefs = () => { try { return { on: true, model: MODELS[1][0], language: "", ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { on: true, model: MODELS[1][0], language: "" }; } };
  const setPrefs = (patch) => { try { localStorage.setItem(KEY, JSON.stringify({ ...prefs(), ...patch })); } catch {} changed(); };
  const supported = !!(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder && globalThis.Worker);
  const isOn = () => supported && ai.on() && prefs().on !== false;
  const listeners = new Set();
  function changed() { for (const f of listeners) { try { f(isOn()); } catch {} } }
  ai.onChange(() => { if (!isOn()) cancel(); changed(); });
  const svg = (inner) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.innerHTML = inner; return s; };

  // ---------- the model (in the worker) ----------
  let worker = null, ready = "", loading = null, device = "", seq = 0;
  const waiting = new Map(); // id -> { resolve, reject }
  let onProgress = null;
  function startWorker() {
    if (worker) return worker;
    worker = new Worker(new URL("voiceworker.js", location.href), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.type === "progress") onProgress?.(data);
      else if (data.type === "device") device = data.device;
      else if (data.type === "text") { waiting.get(data.id)?.resolve(data.text); waiting.delete(data.id); }
      else if (data.type === "error") {
        if (data.id != null) { waiting.get(data.id)?.reject(new Error(data.message)); waiting.delete(data.id); }
        else loading?.reject?.(new Error(data.message));
      } else if (data.type === "ready") loading?.resolve?.();
    };
    worker.onerror = (e) => { loading?.reject?.(new Error(e.message || "The speech model stopped.")); for (const w of waiting.values()) w.reject(new Error("The speech model stopped.")); waiting.clear(); worker = null; ready = ""; };
    return worker;
  }
  async function pickDevice() {
    if (device) return device;
    try { device = (await navigator.gpu?.requestAdapter()) ? "webgpu" : "wasm"; } catch { device = "wasm"; }
    return device;
  }
  /** Loads (and the first time downloads) the chosen model; progress(fraction, text) while it comes. */
  async function load(progress) {
    const model = prefs().model;
    if (ready === model) return;
    const w = startWorker();
    const files = new Map();
    onProgress = (p) => {
      if (p.file) files.set(p.file, p);
      const known = [...files.values()].filter((f) => f.total > 0);
      const total = known.reduce((n, f) => n + f.total, 0), got = known.reduce((n, f) => n + (f.status === "done" ? f.total : f.loaded), 0);
      progress?.(total ? got / total : null, total > 2e6 && got < total ? `Downloading the speech model… ${Math.round((got / total) * 100)}%` : "Loading the speech model…");
    };
    await new Promise((resolve, reject) => { loading = { resolve, reject }; pickDevice().then((d) => w.postMessage({ type: "load", model, device: d })); });
    loading = null; onProgress = null; ready = model;
    changed();
  }
  const transcribe = (audio) => new Promise((resolve, reject) => {
    const id = ++seq; waiting.set(id, { resolve, reject });
    startWorker().postMessage({ type: "transcribe", id, audio, language: prefs().language }, [audio.buffer]);
  });

  /** How much of a model is on this computer (bytes), from the cache's file sizes. */
  async function stored(model = prefs().model) {
    try {
      const c = await caches.open(CACHE);
      let n = 0;
      for (const req of await c.keys()) if (req.url.includes(`/${model}/`)) n += Number((await c.match(req))?.headers.get("content-length")) || 0;
      return n;
    } catch { return 0; }
  }
  async function remove(model = prefs().model) {
    const c = await caches.open(CACHE);
    for (const req of await c.keys()) if (req.url.includes(`/${model}/`)) await c.delete(req);
    if (ready === model) { worker?.terminate(); worker = null; ready = ""; }
    changed();
  }

  // ---------- the pill at the bottom: listening, writing, downloading ----------
  const level = el("i", { className: "vt-level" });
  const pillIcon = el("span", { className: "vt-ic" }, svg(MIC), level);
  const pillText = el("span", { className: "vt-text" });
  const pillTime = el("span", { className: "vt-time" });
  const bar = el("i", { className: "vt-bar" });
  const stopBtn = el("button", { type: "button", className: "vt-btn primary", textContent: "Stop" });
  const cancelBtn = el("button", { type: "button", className: "vt-btn", textContent: "Cancel" });
  const pill = el("div", { className: "vt-pill", role: "status", hidden: true }, pillIcon, el("span", { className: "vt-mid" }, pillText, el("span", { className: "vt-track" }, bar)), pillTime, stopBtn, cancelBtn);
  pill.setAttribute("aria-live", "polite");
  document.body.append(pill);
  const say = (text, state, frac = null) => {
    pill.hidden = false; pill.dataset.state = state; pillText.textContent = text;
    pill.querySelector(".vt-track").hidden = frac == null; bar.style.width = `${Math.round((frac || 0) * 100)}%`;
    stopBtn.hidden = state !== "listening"; pillTime.hidden = state !== "listening";
  };
  const hidePill = () => { pill.hidden = true; };

  // ---------- recording ----------
  let rec = null; // { target, stream, recorder, chunks, ctx, timer, started, cancelled, button }
  const editable = (n) => n && (n.isContentEditable || (n.tagName === "TEXTAREA" && !n.readOnly && !n.disabled) ||
    (n.tagName === "INPUT" && !n.readOnly && !n.disabled && /^(text|search|email|url|tel|)$/.test(n.type)));

  async function start(target, button = null) {
    if (!isOn()) return;
    if (rec) return stop();
    if (!editable(target)) { toast("Click in a text field first, then start voice typing"); return; }
    // The first time: the model's size is said before anything is downloaded.
    if (ready !== prefs().model && !(await stored())) {
      const m = MODELS.find(([id]) => id === prefs().model) || MODELS[1];
      const ok = await confirmDialog({ title: "Download the speech model?", confirm: "Download", danger: false,
        details: [`Whisper ${modelLabel(m[0])}`],
        body: "Voice typing turns speech into text on this computer, so it needs this model once. It comes from Hugging Face; after that, nothing you say leaves this computer. You can pick another size or remove it in Settings › AI features." });
      if (!ok) return;
    }
    try { if (micAccess && !(await micAccess())) throw new Error(isMac ? "Andromon isn't allowed to use the microphone. Allow it in System Settings › Privacy & Security › Microphone, then try again." : "The microphone couldn't be used."); }
    catch (e) { showError(e); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { showError(new Error(/NotFound/i.test(e?.name) ? "No microphone found on this computer." : `The microphone couldn't be used (${e?.message || e}).`)); return; }
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    // The level of the voice moves the ring round the microphone.
    const ctx = new AudioContext();
    const an = ctx.createAnalyser(); an.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    rec = { target, stream, recorder, chunks, ctx, started: Date.now(), button, cancelled: false };
    const tick = () => {
      if (!rec || rec.recorder !== recorder) return;
      an.getByteTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      level.style.transform = `scale(${1 + Math.min(1, peak / 48) * 0.9})`;
      const s = Math.floor((Date.now() - rec.started) / 1000);
      pillTime.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      if (s >= MAX_SECONDS) { stop(); return; }
      rec.raf = requestAnimationFrame(tick);
    };
    recorder.start(250);
    paintButtons();
    say(`Listening… press Stop or ${SHORTCUT} when you're done`, "listening");
    tick();
    load().catch(() => {}); // meanwhile, get the model ready
  }

  async function stop() {
    if (!rec) return;
    const r = rec; rec = null;
    cancelAnimationFrame(r.raf);
    const done = new Promise((res) => { r.recorder.onstop = res; });
    r.recorder.stop(); await done;
    for (const t of r.stream.getTracks()) t.stop();
    r.ctx.close().catch(() => {});
    paintButtons();
    if (r.cancelled) { hidePill(); return; }
    try {
      say("Getting the speech model ready…", "working");
      await load((frac, text) => say(text, "working", frac));
      say("Writing what you said…", "working");
      const audio = await toPcm16k(new Blob(r.chunks, { type: r.recorder.mimeType }));
      if (audio.length < 16000 * 0.3) { hidePill(); toast("Nothing was heard"); return; }
      const text = clean(await transcribe(audio));
      hidePill();
      if (!text) { toast("Nothing was heard"); return; }
      insert(r.target, text);
    } catch (e) { hidePill(); showError(new Error(`Voice typing didn't work: ${e?.message || e}`)); }
  }
  function cancel() {
    if (!rec) return;
    rec.cancelled = true; stop();
  }
  // Whisper's own marks for silence and noise aren't words.
  const clean = (t) => t.replace(/\[(BLANK_AUDIO|MUSIC|NOISE|SILENCE|INAUDIBLE)\]|\((silence|music|noise)\)/gi, "").replace(/\s+/g, " ").trim();

  /** The recording as 16 kHz mono samples, which is what Whisper listens to. */
  async function toPcm16k(blob) {
    const ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    ctx.close().catch(() => {});
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
    const src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start();
    return (await off.startRendering()).getChannelData(0);
  }

  /** Types the words where the cursor was, with a space before them when needed. */
  function insert(target, text) {
    if (!target?.isConnected || !editable(target)) {
      navigator.clipboard.writeText(text).then(() => toast("The text field closed, so what you said was copied instead"), () => toast(text));
      return;
    }
    target.focus();
    if (target.isContentEditable) { document.execCommand("insertText", false, text); return; }
    const start = target.selectionStart ?? target.value.length, end = target.selectionEnd ?? start;
    const before = target.value.slice(0, start);
    const add = (before && !/\s$/.test(before) ? " " : "") + text;
    target.setRangeText(add, start, end, "end");
    target.dispatchEvent(new Event("input", { bubbles: true }));
  }

  stopBtn.onclick = () => stop();
  cancelBtn.onclick = () => (rec ? cancel() : hidePill());
  addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() === " " || e.code === "Space") {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey) {
        if (!isOn()) return;
        e.preventDefault(); e.stopPropagation();
        rec ? stop() : start(document.activeElement);
      }
      return;
    }
    if (!rec) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); stop(); }
  }, true);

  // ---------- the microphone buttons beside text fields ----------
  const buttons = new Set(); // [button, input]
  function paintButtons() {
    const on = isOn();
    for (const pair of buttons) {
      const [b, input] = pair;
      if (!b.isConnected && !input.isConnected) { buttons.delete(pair); continue; }
      b.hidden = !on;
      const live = rec?.button === b;
      b.classList.toggle("on", live);
      b.replaceChildren(svg(live ? STOP : MIC));
      const name = live ? "Stop and type it" : `Voice typing: say it, and it's typed here. Also ${SHORTCUT}`;
      b.title = name; b.setAttribute("aria-label", live ? "Stop voice typing" : "Voice typing"); b.setAttribute("aria-pressed", String(live));
    }
  }
  listeners.add(paintButtons);
  /** A microphone button for `input`; put it next to it. It hides itself while voice typing is off. */
  function micFor(input, cls = "") {
    const b = el("button", { type: "button", className: "vt-mic" + (cls ? " " + cls : "") });
    b.onmousedown = (e) => e.preventDefault(); // the text field keeps its cursor
    b.onclick = () => (rec?.button === b ? stop() : start(input, b));
    buttons.add([b, input]);
    paintButtons();
    return b;
  }

  return {
    isOn, supported, start, stop, cancel, micFor, stored, remove, load,
    /** The words in a recording (any format the browser plays), as voice typing would type them. */
    async transcribeBlob(blob) { await load(); return clean(await transcribe(await toPcm16k(blob))); },
    onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    prefs, setPrefs, device: () => device,
  };
}
