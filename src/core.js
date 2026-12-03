// Shared helpers for the page: building elements, messages (toast, error box), sizes and dates,
// busy buttons, the activity spinner, saving files. No phone and no app state in here: those stay in
// ./app.js (sh, withSync) and reach the other modules through their init(ctx).
import { confirmDialog } from "./confirm.js";
import qrcode from "qrcode-generator";

export const $ = (id) => document.getElementById(id);
export const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const k of kids) n.append(k);
  return n;
};
// Every string from the phone is untrusted: always insert via textContent / el(), never innerHTML.

export function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove("show"), 2600);
}
// The browser's own words when a USB read or write to the phone fails half-way.
export const isUsbTransferError = (e) => /transfer(In|Out)|transfer error has occurred/i.test(String(e?.message || e));
export function showError(e) {
  console.error(e);
  const box = $("errBox");
  box.textContent = isUsbTransferError(e)
    ? "The USB connection to the phone was interrupted. Usually another program took the phone over (Android Studio, " +
      "an adb server, scrcpy): connect again and Andromon shares the phone with it. A loose cable, " +
      "a USB hub, or changing the phone's USB mode while connected does the same."
    : e instanceof Error ? e.message : String(e);
  box.hidden = false;
}
export function clearError() { $("errBox").hidden = true; }
export const fmtSize = (n) => {
  n = Number(n); if (!isFinite(n)) return "";
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(1) : n) + " " + u[i];
};
export const shQuote = (s) => "'" + String(s).replace(/'/g, `'\\''`) + "'";
// ---- activity: a spinning circle in the top bar while anything talks to the phone ----
// Every shell command, file transfer and companion call goes through track(). The circle appears
// only if the work takes longer than a moment, so quick calls don't make it flicker.
export const spinner = () => el("span", { className: "spin", ariaHidden: "true" });
let activeOps = 0, activityShow = null, activityHide = null;
function opStart() {
  if (activeOps++ > 0) return;
  clearTimeout(activityHide);
  activityShow = setTimeout(() => { $("activity").hidden = false; }, 150);
}
function opEnd() {
  if (--activeOps > 0) return;
  clearTimeout(activityShow);
  activityHide = setTimeout(() => { $("activity").hidden = true; }, 120); // bridges back-to-back calls
}
export function track(fn) {
  opStart();
  let p;
  try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); }
  return p.finally(opEnd);
}
export async function readAll(stream) {
  const reader = stream.getReader(); const parts = [];
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value.slice()); }
  return new Blob(parts);
}
export function download(blob, name) {
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/**
 * A file on this computer to write a big save into piece by piece, so it never sits whole in memory.
 * Where it goes follows Settings › Saving files (a save window, or straight into the save folder).
 * Resolves to { name, writable, abort } — `writable` takes Uint8Arrays (appended) or
 * { type: "write", data, position } — or to null when the person cancels, or undefined where files
 * can't be written this way (the caller then builds the file in memory and uses download()).
 */
export async function saveStream(name, kind) {
  const api = globalThis.andromon?.app;
  if (api?.saveStart) {
    const f = await api.saveStart(name, { kind });
    if (!f) return null;
    // Only the bytes in view go over IPC, not a larger buffer they're a window into.
    const own = (d) => (d.byteOffset === 0 && d.byteLength === d.buffer.byteLength ? d : d.slice());
    // Once aborted (here or by abort() below, even while a writer holds the stream), nothing more is
    // written and a later close doesn't keep a half-written file.
    let dropped = false;
    const drop = () => { if (dropped) return Promise.resolve(); dropped = true; return api.saveAbort(f.id).catch(() => {}); };
    const writable = new WritableStream({
      write: (c) => (dropped ? undefined : c instanceof Uint8Array ? api.saveWrite(f.id, own(c)) : api.saveWrite(f.id, own(c.data), c.position)),
      close: () => (dropped ? undefined : api.saveClose(f.id)),
      abort: drop,
    }, new CountQueuingStrategy({ highWaterMark: 4 }));
    return { name: f.name, writable, abort: drop };
  }
  if (window.showSaveFilePicker) {
    let h;
    try { h = await window.showSaveFilePicker({ suggestedName: name }); }
    catch (e) { if (e.name === "AbortError") return null; throw e; }
    const writable = await h.createWritable();
    return { name: h.name, writable, abort: () => writable.abort().catch(() => {}) };
  }
  return undefined;
}
// While busy, a button shows a spinning circle and `label`, and can't be clicked again.
// Shows a spinner (and `label`) in a button while it works, then puts back exactly what it held, so
// icon buttons get their icon back.
export function busy(btn, on, label) {
  if (on) { btn.dataset.label = btn.textContent; btn._held = [...btn.childNodes]; btn.replaceChildren(spinner(), label || "Working…"); btn.disabled = true; btn.setAttribute("aria-busy", "true"); }
  else { if (btn._held) btn.replaceChildren(...btn._held); else btn.textContent = btn.dataset.label; btn._held = null; btn.disabled = false; btn.removeAttribute("aria-busy"); }
}
export const loadingBox = (text) => el("div", { className: "empty" }, spinner(), " ", text);
export const loadingRow = (cols, text) => el("tr", {}, el("td", { colSpan: cols, className: "empty" }, spinner(), " ", text));
// Asks first, in the app's confirmation dialog (./confirm.js), then runs `action`. `ask` is the
// question ({ title, body, details, confirm, danger }), or a function that makes it when the button is
// clicked (for counts that change). Without one, the button's own label is asked ("Delete?").
// The name is from when this was a two-click button; every page passes it as `armedClick`.
export function armedClick(btn, action, ask) {
  btn.addEventListener("click", async () => {
    if (btn.disabled) return;
    const label = (btn.getAttribute("aria-label") || btn.textContent).trim() || "Continue";
    const q = { title: `${label}?`, confirm: label, danger: true, ...(typeof ask === "function" ? ask() : ask || {}) };
    if (await confirmDialog(q)) await action();
  });
}
export const nThings = (n, one, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;


export const stamp = () => new Date().toISOString().slice(0, 10);
export const digits = (n) => String(n || "").replace(/\D/g, "").slice(-9);
export function fmtDate(ms, full = false) {
  const d = new Date(Number(ms));
  if (!isFinite(d)) return "";
  const today = new Date().toDateString() === d.toDateString();
  if (full) return d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  return today ? d.toLocaleTimeString([], { timeStyle: "short" }) : d.toLocaleDateString([], { dateStyle: "medium" });
}

// An on/off switch. onToggle(want) may return the state that actually took effect.
export function makeSwitch(on, onToggle) {
  const s = el("button", { className: "switch", type: "button" });
  s.setAttribute("role", "switch");
  const set = (v) => s.setAttribute("aria-checked", String(!!v));
  set(on);
  s.onclick = async () => {
    const want = s.getAttribute("aria-checked") !== "true";
    s.disabled = true;
    try { const actual = await onToggle(want); set(actual ?? want); }
    catch (e) { showError(e); }
    finally { s.disabled = false; }
  };
  s.set = set;
  return s;
}
export const emptyBox = (text) => el("div", { className: "empty", textContent: text });
// A QR code as an image (Wi‑Fi pairing, Wi‑Fi transfer).
export function qrImage(text) {
  const q = qrcode(0, "M"); q.addData(text); q.make();
  return el("img", { src: q.createDataURL(6, 2), alt: "Pairing QR code" });
}
