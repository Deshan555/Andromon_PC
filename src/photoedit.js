// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 The Andromon authors

// The photo editor (Photos › open a photo › Edit): rotate, flip, crop (free or a fixed shape),
// brightness, contrast, saturation and warmth, and a few one-click looks. Everything happens on this
// computer, on a canvas; the original on the phone is only changed when the person picks "Replace".
//
// The preview is the whole picture, turned and adjusted, at screen size, with the crop box over it.
// Saving draws the same steps again at full size (render() below), so what is saved is what was shown.
// The crop box is kept in fractions of the turned picture, so turning it again keeps the same part.

import { iconButtons, tipFor } from "./iconbtn.js";

const P = (...d) => d.map((x) => (x.startsWith("<") ? x : `<path d="${x}"/>`)).join("");
const ICONS = {
  rotL: P("M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"),
  rotR: P("M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"),
  flipH: P("M8 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h3", "M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3", "M12 20v2", "M12 14v2", "M12 8v2", "M12 2v2"),
  flipV: P("M21 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v3", "M21 16v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3", "M4 12H2", "M10 12H8", "M16 12h-2", "M22 12h-2"),
  reset: P("M3 7v6h6", "M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"),
  x: P("M18 6 6 18", "m6 6 12 12"),
  compare: P("M12 3v18", '<rect width="18" height="18" x="3" y="3" rx="2"/>', "M12 3 3 21"),
};
const svgOf = (name) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICONS[name] || "";
  return s;
};

const RATIOS = [["free", "Free"], ["orig", "Original"], [1, "Square"], [4 / 3, "4:3"], [3 / 2, "3:2"], [16 / 9, "16:9"], [3 / 4, "3:4"], [9 / 16, "9:16"]];
const ADJUST = [["brightness", "Brightness"], ["contrast", "Contrast"], ["saturation", "Saturation"], ["warmth", "Warmth"]];
const LOOKS = [
  ["Original", { brightness: 0, contrast: 0, saturation: 0, warmth: 0, mono: false }],
  ["Vivid", { brightness: 4, contrast: 18, saturation: 35, warmth: 4, mono: false }],
  ["Warm", { brightness: 3, contrast: 6, saturation: 8, warmth: 40, mono: false }],
  ["Cool", { brightness: 2, contrast: 6, saturation: 0, warmth: -38, mono: false }],
  ["Fade", { brightness: 10, contrast: -28, saturation: -25, warmth: 8, mono: false }],
  ["Black & white", { brightness: 0, contrast: 14, saturation: 0, warmth: 0, mono: true }],
];
const blank = () => ({ rot: 0, flipH: false, flipV: false, crop: { x: 0, y: 0, w: 1, h: 1 }, ratio: "free", brightness: 0, contrast: 0, saturation: 0, warmth: 0, mono: false });

/** The size of the picture once turned. */
const turned = (img, rot) => (rot % 180 ? { w: img.height, h: img.width } : { w: img.width, h: img.height });

/**
 * Draws the picture with every edit into a new canvas at most `max` pixels on its longest side.
 * `cropIt` false draws the whole turned picture (the preview); true cuts the crop box out (saving).
 */
export function render(img, s, max = Infinity, cropIt = true) {
  const T = turned(img, s.rot);
  const c = cropIt ? s.crop : { x: 0, y: 0, w: 1, h: 1 };
  const cw = Math.max(1, Math.round(c.w * T.w)), ch = Math.max(1, Math.round(c.h * T.h));
  const k = Math.min(1, max / Math.max(cw, ch));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(cw * k)); out.height = Math.max(1, Math.round(ch * k));
  const g = out.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.filter = [
    `brightness(${1 + s.brightness / 100})`, `contrast(${1 + s.contrast / 100})`,
    s.mono ? "grayscale(1)" : `saturate(${1 + s.saturation / 100})`,
  ].join(" ");
  // Move so the crop box starts at 0,0, then turn and flip around the picture's centre.
  g.setTransform(k, 0, 0, k, -c.x * T.w * k, -c.y * T.h * k);
  g.translate(T.w / 2, T.h / 2);
  g.rotate((s.rot * Math.PI) / 180);
  g.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  g.drawImage(img, -img.width / 2, -img.height / 2);
  // Warmth: a soft orange or blue wash over the picture.
  if (s.warmth && !s.mono) {
    g.setTransform(1, 0, 0, 1, 0, 0); g.filter = "none";
    g.globalCompositeOperation = "soft-light";
    const a = Math.min(0.6, Math.abs(s.warmth) / 100 * 0.6);
    g.fillStyle = s.warmth > 0 ? `rgba(255, 150, 40, ${a})` : `rgba(40, 130, 255, ${a})`;
    g.fillRect(0, 0, out.width, out.height);
    g.globalCompositeOperation = "source-over";
  }
  return out;
}

/**
 * Opens the editor over the page. `blob` is the picture; `name` its file name.
 * onSave(blob, "copy" | "replace") stores it (the caller asks before replacing); resolves when done.
 */
export async function openPhotoEditor({ el, blob, name, onSave, showError, confirmDialog }) {
  const img = await createImageBitmap(blob).catch(() => { throw new Error("This picture format can't be edited here."); });
  const { iconBtn, group } = iconButtons({ el, onError: showError });
  let s = blank(), before = false;
  const history = [];
  const remember = () => { history.push(JSON.stringify(s)); if (history.length > 50) history.shift(); undoBtn.disabled = false; };

  // ---- stage: the preview and the crop box over it ----
  const canvas = el("canvas", { className: "pe-canvas" });
  const shade = el("div", { className: "pe-shade" });
  const box = el("div", { className: "pe-box" }, ...["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((h) => { const d = el("i", { className: "pe-h " + h }); d.dataset.h = h; return d; }),
    el("span", { className: "pe-grid" }));
  const frame = el("div", { className: "pe-frame" }, canvas, shade, box);
  const stage = el("div", { className: "pe-stage" }, frame);
  const sizeNote = el("span", { className: "pe-size" });

  // ---- tools ----
  const rot = (d) => () => {
    remember();
    // The crop box turns with the picture.
    const c = s.crop;
    s.crop = d > 0 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w };
    s.rot = (s.rot + d + 360) % 360;
    // A fixed shape turns too: 16:9 becomes 9:16; one with no turned version becomes Free.
    if (typeof s.ratio === "number") s.ratio = RATIOS.find(([r]) => typeof r === "number" && Math.abs(r - 1 / s.ratio) < 1e-6)?.[0] ?? "free";
    draw();
  };
  const flip = (k) => () => { remember(); s[k] = !s[k]; const c = s.crop; if (k === "flipH") c.x = 1 - c.x - c.w; else c.y = 1 - c.y - c.h; draw(); };
  const turn = group(
    iconBtn("", "Rotate left", rot(-90)), iconBtn("", "Rotate right", rot(90)),
    iconBtn("", "Flip: mirror left to right", flip("flipH")), iconBtn("", "Flip: upside down", flip("flipV")));
  ["rotL", "rotR", "flipH", "flipV"].forEach((n, i) => turn.children[i].replaceChildren(svgOf(n)));

  const ratios = el("div", { className: "pe-chips" });
  function paintRatios() { for (const b of ratios.children) b.classList.toggle("on", b.dataset.r === String(s.ratio)); }
  for (const [r, label] of RATIOS) {
    const b = el("button", { type: "button", className: "pe-chip", textContent: label });
    b.dataset.r = String(r);
    b.onclick = () => { remember(); s.ratio = r; fitRatio(); draw(); };
    ratios.append(b);
  }
  // The chosen shape as width ÷ height in fractions of the turned picture ("Original" is 1 there).
  const ratioPx = () => {
    if (s.ratio === "free") return null;
    if (s.ratio === "orig") return 1;
    const T = turned(img, s.rot);
    return s.ratio / (T.w / T.h);
  };
  // Makes the crop box the chosen shape, as big as the picture allows, in the middle.
  function fitRatio() {
    const r = ratioPx();
    if (!r) return;
    let w = 1, h = 1 / r;
    if (h > 1) { h = 1; w = r; }
    s.crop = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  }

  const sliders = {};
  const adjust = el("div", { className: "pe-sliders" }, ...ADJUST.map(([k, label]) => {
    const input = el("input", { type: "range", min: -100, max: 100, step: 1, value: 0 });
    input.setAttribute("aria-label", label);
    const val = el("span", { className: "pe-v", textContent: "0" });
    input.onpointerdown = () => remember();
    input.onkeydown = () => remember();
    input.oninput = () => { s[k] = Number(input.value); if (k === "saturation" && s.mono) s.mono = false; val.textContent = (s[k] > 0 ? "+" : "") + s[k]; paintLooks(); drawSoon(); };
    input.ondblclick = () => { remember(); s[k] = 0; draw(); };
    sliders[k] = { input, val };
    return el("label", { className: "pe-sl" }, el("span", { textContent: label }), input, val);
  }));
  const looks = el("div", { className: "pe-looks" });
  const lookOf = () => LOOKS.find(([, v]) => Object.entries(v).every(([k, x]) => s[k] === x))?.[0];
  function paintLooks() { const now = lookOf(); for (const b of looks.children) b.classList.toggle("on", b.dataset.look === now); }
  for (const [label, v] of LOOKS) {
    const b = el("button", { type: "button", className: "pe-look" }, el("span", { className: "pe-look-img" }), el("span", { textContent: label }));
    b.dataset.look = label;
    b.onclick = () => { remember(); Object.assign(s, v); draw(); };
    looks.append(b);
  }
  // The looks show a small version of this picture with that look.
  const thumbSrc = render(img, blank(), 120, false);
  for (const b of looks.children) {
    const v = LOOKS.find(([l]) => l === b.dataset.look)[1];
    const c = render(thumbSrc, { ...blank(), ...v }, 120, false);
    c.className = "pe-look-c"; b.firstChild.replaceWith(c);
  }

  const undoBtn = iconBtn("", "Undo: ⌘/Ctrl+Z", () => { if (!history.length) return; s = JSON.parse(history.pop()); undoBtn.disabled = !history.length; draw(); }, { disabled: true });
  undoBtn.replaceChildren(svgOf("reset"));
  const resetBtn = el("button", { type: "button", className: "btn sm", textContent: "Start over" });
  resetBtn.onclick = () => { remember(); s = blank(); draw(); };
  const compareBtn = el("button", { type: "button", className: "btn sm pe-compare" }, svgOf("compare"), el("span", { textContent: "Hold to compare" }));
  tipFor(compareBtn, "Compare: hold to see the original");
  const showBefore = (on) => { before = on; draw(); };
  compareBtn.onpointerdown = () => showBefore(true);
  compareBtn.onpointerup = compareBtn.onpointerleave = () => before && showBefore(false);

  const saving = el("span", { className: "pe-saving muted small" });
  const copyBtn = el("button", { type: "button", className: "btn sm primary", textContent: "Save as copy" });
  tipFor(copyBtn, "Save as copy: next to the original, which stays as it is");
  const replaceBtn = el("button", { type: "button", className: "btn sm", textContent: "Replace original" });
  const closeBtn = iconBtn("", "Close without saving: Esc", () => close(), { cls: "fx-ib" });
  closeBtn.replaceChildren(svgOf("x"));

  const section = (title, ...kids) => el("section", { className: "pe-sec" }, el("h3", { textContent: title }), ...kids);
  const panel = el("div", { className: "pe-panel" },
    section("Turn", turn),
    section("Crop", ratios, el("p", { className: "muted small", textContent: "Drag the box or its corners on the picture." })),
    section("Looks", looks),
    section("Adjust", adjust, el("p", { className: "muted small", textContent: "Double-click a slider to set it back to 0." })));
  const head = el("header", { className: "pe-head" },
    el("div", { className: "pe-title" }, el("b", { textContent: `Edit ${name}` }), sizeNote),
    group(undoBtn), resetBtn, compareBtn, el("span", { className: "pe-gap" }), saving, replaceBtn, copyBtn, closeBtn);
  const root = el("div", { className: "pe", role: "dialog" }, head, el("div", { className: "pe-body" }, stage, panel));
  root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", `Edit ${name}`);
  document.body.append(root);

  // ---- drawing ----
  let raf = 0;
  const drawSoon = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
  function draw() {
    const shown = before ? render(img, blank(), previewMax(), false) : render(img, s, previewMax(), false);
    canvas.width = shown.width; canvas.height = shown.height;
    canvas.getContext("2d").drawImage(shown, 0, 0);
    for (const [k, { input, val }] of Object.entries(sliders)) { input.value = s[k]; val.textContent = (s[k] > 0 ? "+" : "") + s[k]; }
    paintRatios(); paintLooks(); placeBox();
    const T = turned(img, s.rot);
    sizeNote.textContent = `${Math.round(s.crop.w * T.w)} × ${Math.round(s.crop.h * T.h)}`;
  }
  const previewMax = () => Math.max(400, Math.min(1600, Math.round(Math.max(stage.clientWidth, stage.clientHeight) * devicePixelRatio)));
  function placeBox() {
    const c = before ? { x: 0, y: 0, w: 1, h: 1 } : s.crop;
    Object.assign(box.style, { left: c.x * 100 + "%", top: c.y * 100 + "%", width: c.w * 100 + "%", height: c.h * 100 + "%" });
    box.hidden = before;
    const full = c.w > 0.999 && c.h > 0.999;
    shade.style.clipPath = full ? "none" : `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${c.x * 100}% ${c.y * 100}%, ${c.x * 100}% ${(c.y + c.h) * 100}%, ${(c.x + c.w) * 100}% ${(c.y + c.h) * 100}%, ${(c.x + c.w) * 100}% ${c.y * 100}%, ${c.x * 100}% ${c.y * 100}%)`;
    shade.hidden = full;
  }

  // ---- dragging the crop box ----
  let drag = null;
  box.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    remember();
    drag = { h: e.target.dataset.h || "move", x: e.clientX, y: e.clientY, c: { ...s.crop }, r: frame.getBoundingClientRect() };
    box.setPointerCapture(e.pointerId);
  });
  box.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) / drag.r.width, dy = (e.clientY - drag.y) / drag.r.height, o = drag.c;
    const MIN = 0.04;
    let { x, y, w, h } = o;
    if (drag.h === "move") { x = Math.min(Math.max(0, o.x + dx), 1 - o.w); y = Math.min(Math.max(0, o.y + dy), 1 - o.h); }
    else {
      if (drag.h.includes("w")) { x = Math.min(Math.max(0, o.x + dx), o.x + o.w - MIN); w = o.x + o.w - x; }
      if (drag.h.includes("e")) w = Math.min(Math.max(MIN, o.w + dx), 1 - o.x);
      if (drag.h.includes("n")) { y = Math.min(Math.max(0, o.y + dy), o.y + o.h - MIN); h = o.y + o.h - y; }
      if (drag.h.includes("s")) h = Math.min(Math.max(MIN, o.h + dy), 1 - o.y);
      // A fixed shape: the side that moved leads, the other follows, inside the picture.
      const r = ratioPx();
      if (r) {
        if (drag.h === "n" || drag.h === "s") w = h * r; else h = w / r;
        if (x + w > 1) { w = 1 - x; h = w / r; }
        if (y + h > 1) { h = 1 - y; w = h * r; }
        if (drag.h.includes("w")) x = o.x + o.w - w;
        if (drag.h.includes("n")) y = o.y + o.h - h;
      }
    }
    s.crop = { x, y, w, h };
    placeBox();
    const T = turned(img, s.rot);
    sizeNote.textContent = `${Math.round(w * T.w)} × ${Math.round(h * T.h)}`;
  });
  const endDrag = () => { drag = null; };
  box.addEventListener("pointerup", endDrag); box.addEventListener("pointercancel", endDrag);

  // ---- keys, closing and saving ----
  const changed = () => JSON.stringify(s) !== JSON.stringify(blank());
  function onKey(e) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undoBtn.click(); }
    else if (e.key === "\\") showBefore(true);
  }
  const onKeyUp = (e) => { if (e.key === "\\") showBefore(false); };
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("keyup", onKeyUp, true);
  const ro = new ResizeObserver(() => drawSoon()); ro.observe(stage);
  let done;
  const finished = new Promise((r) => { done = r; });
  async function close(force = false) {
    if (!force && changed() && !(await confirmDialog({ title: "Close without saving?", body: "Your changes to this photo are lost.", confirm: "Close", danger: true }))) return;
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("keyup", onKeyUp, true);
    ro.disconnect(); root.remove(); img.close?.(); done();
  }
  const mime = /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg";
  async function save(mode) {
    if (mode === "replace" && !(await confirmDialog({ title: `Replace “${name}” on the phone?`, body: "The original photo is overwritten with the edited one. Andromon can't bring the original back. Save as copy keeps both.", confirm: "Replace", danger: true }))) return;
    for (const b of [copyBtn, replaceBtn]) b.disabled = true;
    saving.textContent = "Saving…";
    try {
      const out = render(img, s, Infinity, true);
      const blobOut = await new Promise((r) => out.toBlob(r, mime, 0.92));
      if (!blobOut) throw new Error("The edited photo couldn't be made.");
      await onSave(blobOut, mode);
      close(true);
    } catch (e) { showError(e); saving.textContent = ""; for (const b of [copyBtn, replaceBtn]) b.disabled = false; }
  }
  copyBtn.onclick = () => save("copy");
  replaceBtn.onclick = () => save("replace");

  draw();
  copyBtn.focus();
  return finished;
}
