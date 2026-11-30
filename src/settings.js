// Settings tab. Like the companion's Settings: a home page that lists the categories, each opening its
// own page with a back button in the header. A search box on the home page finds an option on any page.
// Appearance is stored in localStorage and applied before paint by renderer/theme.js; the colours
// themselves are CSS (see "themes" in index.html).
// Other pages open a category directly with show("settings/<page id>") (see show() in app.js).

import pkg from "../package.json";
import { shortcutEditor } from "./shortcuts.js";
import { setIconButtons } from "./iconbuttons.js";
import { ai } from "./ai.js";
import { MODELS as VOICE_MODELS, LANGUAGES as VOICE_LANGUAGES, SHORTCUT as VOICE_KEYS, modelLabel } from "./voice.js";
import { confirmDialog } from "./confirm.js";

export const THEMES = [
  { id: "lime", label: "Lime", colors: ["#e3f786", "#9cd237"] },
  { id: "ocean", label: "Ocean", colors: ["#bfe0fb", "#3d9be9"] },
  { id: "sunset", label: "Sunset", colors: ["#ffd2b8", "#f5824a"] },
  { id: "violet", label: "Violet", colors: ["#dcd3fb", "#8b6ff0"] },
  { id: "graphite", label: "Graphite", colors: ["#dcdcd8", "#6c6d70"] },
];
const MODES = [["system", "Same as computer"], ["light", "Light"], ["dark", "Dark"]];
const TEXT_SIZES = [["100", "Default"], ["115", "Large"], ["130", "Larger"], ["150", "Largest"]];
const FOLLOW = [["system", "Same as computer"], ["on", "On"], ["off", "Off"]];
const ZOOMS = ["67", "75", "80", "90", "100", "110", "125", "150", "175", "200"]; // same list as renderer/theme.js
const BUTTON_SIZES = [["default", "Default"], ["small", "Small"], ["smallest", "Smallest"]];
// Accessibility settings and their defaults. renderer/theme.js reads the same keys before the page paints.
const A11Y = { text: "100", zoom: "100", buttons: "default", icons: "off", contrast: "system", motion: "system", bold: "off", focus: "off", links: "off", font: "poppins" };

// Lucide icons (lucide.dev, ISC) for the categories that have no sidebar icon to borrow.
const ICONS = {
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  accessibility: '<circle cx="16" cy="4" r="1"/><path d="m18 19 1-7-6 1"/><path d="m5 8 3-3 5.5 3-2.36 3.5"/><path d="M4.24 14.5a5 5 0 0 0 6.88 6"/><path d="M13.76 17.5a5 5 0 0 0-6.88-6"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  feedback: '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/><path d="M12 7v4"/><path d="M12 15h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
};

export function initSettings(ctx) {
  const { $, el, makeSwitch, fmtSize, fmtDate, busy, showError, toast, armedClick } = ctx;
  const api = globalThis.andromon || {};
  const root = document.documentElement;
  const app = document.querySelector(".app");
  const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  const mode = () => (["light", "dark"].includes(get("andromon.theme")) ? get("andromon.theme") : "system");
  // The custom colour theme (Settings › Appearance › Colour theme › Custom); renderer/theme.js makes
  // the light and dark shades from it.
  const CUSTOM_DEFAULT = "#2bb3a3";
  const customColor = () => (globalThis.ddAccent?.valid(get("andromon.accentColor")) ? get("andromon.accentColor") : CUSTOM_DEFAULT);
  const accent = () => {
    const a = get("andromon.accent");
    return THEMES.some((t) => t.id === a) || (a === "custom" && globalThis.ddAccent) ? a : "lime";
  };
  function setMode(m) {
    if (m === "light" || m === "dark") root.dataset.theme = m; else delete root.dataset.theme;
    set("andromon.theme", m); render();
  }
  // `quiet` applies the colours without drawing the page again (while the colour picker is open).
  function setAccent(a, quiet) {
    set("andromon.accent", a);
    if (globalThis.ddAccent) globalThis.ddAccent.apply();
    else if (a !== "lime") root.dataset.accent = a; else delete root.dataset.accent;
    if (!quiet) render();
  }

  // ---------- accessibility ----------
  const a11y = (k) => get("andromon.a11y." + k, A11Y[k]);
  function setA11y(k, v) {
    set("andromon.a11y." + k, v);
    globalThis.ddA11y?.apply();
    render();
  }
  function resetA11y() {
    for (const k of Object.keys(A11Y)) { try { localStorage.removeItem("andromon.a11y." + k); } catch {} }
    globalThis.ddA11y?.apply();
    render();
    toast("Accessibility settings are back to their defaults");
  }
  const a11yChanged = () => Object.keys(A11Y).some((k) => a11y(k) !== A11Y[k]);
  // Icon buttons: theme.js's apply() switches them on and off from now on.
  globalThis.ddIconButtons = setIconButtons;
  setIconButtons(a11y("icons") === "on");

  // App zoom: ⌘ + / ⌘ − / ⌘ 0 (Ctrl on Windows and Linux) step through ZOOMS. In the desktop app
  // the main process catches these keys before Chromium's own zoom and sends them here.
  function stepZoom(dir) {
    const cur = ZOOMS.indexOf(a11y("zoom")), at = cur < 0 ? ZOOMS.indexOf("100") : cur;
    const next = dir === 0 ? "100" : ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, at + dir))];
    if (next === ZOOMS[at] && dir !== 0) return;
    set("andromon.a11y.zoom", next);
    globalThis.ddA11y?.apply();
    if (ready && !panel.hidden) render();
    toast(`Zoom ${next}%`);
  }
  api.win?.onZoomKey?.(stepZoom);
  addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const dir = { "=": 1, "+": 1, "-": -1, "_": -1, "0": 0 }[e.key];
    if (dir === undefined) return;
    e.preventDefault(); stepZoom(dir);
  });

  // ---------- sidebar: full, or a narrow rail of icons ----------
  const railBtn = $("railBtn");
  const panel = document.querySelector('[data-panel="settings"]');
  let ready = false; // render() uses helpers defined further down
  const isRail = () => app.classList.contains("rail");
  function setRail(on) {
    app.classList.toggle("rail", on);
    set("andromon.sidebar", on ? "rail" : "full");
    railBtn.title = on ? "Expand the sidebar" : "Collapse the sidebar";
    railBtn.setAttribute("aria-pressed", String(on));
    railBtn.querySelector("span").textContent = on ? "Expand" : "Collapse";
    if (ready && !panel.hidden) render();
  }
  railBtn.addEventListener("click", () => setRail(!isRail()));
  // Blur personal data can also be switched from the top bar, the Screenshot page or the mirror.
  for (const ev of ["andromon:piiblur", "andromon:shotprefs"]) addEventListener(ev, () => { if (ready && !panel.hidden) render(); });
  addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "b" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) {
      e.preventDefault(); setRail(!isRail());
    }
  });
  // In the rail the labels are hidden, so every tool gets its name as a tooltip.
  for (const b of $("nav").querySelectorAll("button[data-view]")) b.title = b.querySelector("span")?.textContent || "";

  // ---------- building blocks ----------
  const row = (title, sub, control) => el("div", { className: "set-row" },
    el("div", { className: "set-text" }, el("b", { textContent: title }), sub ? el("div", { className: "sub", textContent: sub }) : ""), control);
  // A card of rows. On a category page the page title is in the header, so a card only has a heading
  // when the page has more than one card.
  // A card whose rows are all missing (an option this build doesn't have) isn't shown.
  const card = (title, ...rows) => {
    const kids = rows.filter(Boolean);
    return kids.length ? el("div", { className: "card" }, title ? el("h2", { textContent: title }) : "", ...kids) : null;
  };
  const svg = (markup) => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.innerHTML = markup;
    return s;
  };
  // The same icon the sidebar (or the header) uses for that tool, so the two always match.
  const borrow = (selector, fallback) => () => document.querySelector(selector)?.cloneNode(true) || svg(fallback);

  // ---------- what the pages below show; filled in by refresh() ----------
  const data = { info: null, wifi: null, rv: null, fd: null, uad: undefined, upd: null, photo: null, sys: null };
  let gen = 0;
  async function refresh() {
    const mine = ++gen;
    const [info, wifi, rv, fd, uad, upd, photo, sys] = await Promise.all([
      api.app?.info().catch(() => null), api.wifi?.status().catch(() => null),
      api.revanced?.status().catch(() => null), api.fdroid?.status().catch(() => null),
      ctx.uad.read().catch(() => null), api.updates?.status().catch(() => null),
      (async () => { const p = ctx.photoCopy(); return p ? { on: await p.get(), folder: await p.folder() } : null; })().catch(() => null),
      api.system?.requirements(false).catch(() => null),
    ]);
    if (mine !== gen) return;
    Object.assign(data, { info, wifi, rv, fd, uad, upd, photo, sys });
    if (!panel.hidden) render();
  }

  const select = (options, value, onChange) => {
    const s = el("select", {}, ...options.map(([v, label]) => el("option", { value: v, textContent: label })));
    s.value = value; s.onchange = () => onChange(s.value);
    return s;
  };
  const btn = (text, cls = "") => el("button", { className: "btn sm" + (cls ? " " + cls : ""), type: "button", textContent: text });
  const group = (...kids) => el("div", { className: "set-seg" }, ...kids.filter(Boolean));
  // A button that runs `fn`, shows it is working, then reloads the numbers on this page.
  const action = (text, working, fn, cls) => {
    const b = btn(text, cls);
    b.onclick = async () => {
      busy(b, true, working);
      try { await fn(); } catch (e) { if (!/was cancelled/.test(e?.message || "")) showError(e); }
      await refresh(); render();
    };
    return b;
  };
  const armed = (text, fn, ask) => {
    const b = btn(text, "danger");
    armedClick(b, async () => { try { await fn(); } catch (e) { showError(e); } await refresh(); render(); }, ask);
    return b;
  };
  const folder = (dir) => el("div", { className: "sub set-path", textContent: dir || "", title: dir || "" });
  const source = (label, href) => el("a", { textContent: label, href, target: "_blank", rel: "noreferrer" });
  // A download row: name, where it comes from, what is here now, and its buttons.
  const dlRow = (src, title, from, state, ...buttons) => {
    const live = el("div", { className: "set-dl" }); live.dataset.dl = src || "";
    return el("div", { className: "set-row" },
      el("div", { className: "set-text" }, el("b", { textContent: title }),
        el("div", { className: "sub" }, state),
        el("div", { className: "sub set-from" }, "From ", ...from.flatMap((f, i) => (i ? [", ", f] : [f]))),
        live),
      group(...buttons));
  };
  // Running downloads show under their row: progress bar, speed and Cancel (see ./downloads.js).
  const showLive = () => {
    for (const box of panel.querySelectorAll(".set-dl")) box.replaceChildren(...(box.dataset.dl ? ctx.downloads.active(box.dataset.dl).map(ctx.downloads.block) : []));
  };
  // When a download starts or ends, the rows' text and buttons are out of date: load them again.
  const SOURCES = ["rv", "fd", "uad", "up"];
  const downloading = () => SOURCES.reduce((sum, src) => sum + ctx.downloads.active(src).length, 0);
  let running = 0;
  ctx.downloads.onChange(() => {
    if (panel.hidden) return;
    const n = downloading();
    if (n !== running) { running = n; refresh(); } else showLive();
  });
  // A row's Download/Update button; it stays "Downloading…" for as long as that source is downloading.
  const dlAction = (src, text, fn) => {
    const b = action(text, "Downloading…", fn);
    if (ctx.downloads.active(src).length) busy(b, true, "Downloading…");
    return b;
  };

  // ---------- the pages: each returns its cards ----------
  // Custom: a swatch that opens the system colour picker. The colours change live while picking; the
  // page is only drawn again once the picker closes, so the picker isn't taken away mid-pick.
  function customSwatch() {
    const preview = (c) => { const p = globalThis.ddAccent.palette(c).light; return `background: linear-gradient(135deg, ${p.lime}, ${p.green})`; };
    const on = accent() === "custom";
    const swatch = el("i", { style: preview(customColor()) });
    const input = el("input", { type: "color", value: customColor() });
    input.setAttribute("aria-label", "Custom colour theme: pick a colour");
    const label = el("label", { className: "set-theme custom" + (on ? " on" : ""), title: on ? `Custom colour ${customColor()}. Click to change it` : "Pick your own colour" },
      swatch, el("span", { textContent: on ? customColor().toUpperCase() : "Custom" }), input);
    const pick = () => {
      set("andromon.accentColor", input.value);
      swatch.style.cssText = preview(input.value);
      setAccent("custom", true);
      for (const t of label.parentElement.children) t.classList.toggle("on", t === label);
    };
    // Choosing Custom again uses the colour picked last time, at once; the picker opens to change it.
    input.addEventListener("click", () => { if (accent() !== "custom") pick(); });
    input.addEventListener("input", pick);
    input.addEventListener("change", () => { pick(); render(); });
    return label;
  }

  function appearancePage() {
    const modes = el("div", { className: "set-seg" }, ...MODES.map(([id, label]) => {
      const b = el("button", { className: "btn sm" + (mode() === id ? " primary" : ""), type: "button", textContent: label });
      b.setAttribute("aria-pressed", String(mode() === id));
      b.onclick = () => setMode(id);
      return b;
    }));
    const swatches = el("div", { className: "set-themes" }, ...THEMES.map((t) => {
      const b = el("button", { className: "set-theme" + (accent() === t.id ? " on" : ""), type: "button", title: t.label },
        el("i", { style: `background: linear-gradient(135deg, ${t.colors[0]}, ${t.colors[1]})` }), el("span", { textContent: t.label }));
      b.setAttribute("aria-pressed", String(accent() === t.id));
      b.onclick = () => setAccent(t.id);
      return b;
    }), globalThis.ddAccent && customSwatch());
    return [card(null,
      row("Mode", "Light, dark, or the same as this computer", modes),
      row("Colour theme", "The accent colour of cards, highlights and the logo. Custom uses any colour you pick; Andromon makes matching light and dark shades that keep text readable", swatches),
      row("Collapse the sidebar", "Show only icons. Shortcut: Ctrl/⌘ + B", makeSwitch(isRail(), (on) => { setRail(on); return on; })))];
  }

  // ---------- AI features: the opt-in over all of them (./ai.js) ----------
  // Off until the person turns it on here. Turning it off stops Ask your phone, Voice typing and AI access.
  function aiCard() {
    const on = ai.on();
    const turnOn = btn("Turn on AI features", "primary");
    turnOn.onclick = async () => {
      const ok = await confirmDialog({
        title: "Turn on AI features?", confirm: "Turn on", danger: false,
        details: ["Ask your phone: a private assistant, with Ollama on this computer", "Voice typing: say it and it's typed, with a speech model on this computer", "AI access: other AI apps on this computer can use the phone (off until you turn it on below)"],
        body: "They run on this computer: nothing you say or ask is sent anywhere unless you point them at another computer or a cloud model yourself. Voice typing downloads its speech model once, after asking. You can turn them off again here at any time.",
      });
      if (!ok) return;
      ai.set(true); toast("AI features are on"); render();
    };
    const off = makeSwitch(true, async (v) => {
      if (v) return true;
      ai.set(false);
      if (api.mcp && ctx.mcp?.status()?.enabled) await api.mcp.setEnabled(false).catch(() => {});
      toast("AI features are off"); render();
      return false;
    });
    return card("AI features",
      on ? row("AI features are on", "Ask your phone, Voice typing and AI access below can each be turned on or off. Off here, all of them stop and their buttons and shortcuts go away", off)
        : el("div", { className: "set-row ai-optin" },
          el("div", { className: "set-text" },
            el("b", { textContent: "Off: Andromon doesn't use AI" }),
            el("div", { className: "sub", textContent: "Turn them on to ask questions about the phone in your own words, type by voice, or let AI apps you use reach the phone. Everything runs on this computer, and each feature has its own switch." })),
          turnOn));
  }

  // ---------- AI features › Voice typing (./voice.js) ----------
  function voiceCard() {
    const v = ctx.voice;
    if (!v) return null;
    if (!v.supported) return card("Voice typing", row("Voice typing", "This computer's browser engine can't record or run the speech model", ""));
    const p = v.prefs(), on = p.on !== false;
    const rows = [row("Voice typing", `Say it, and it's typed. A microphone button sits beside Ask your phone, the screen mirror's Type here box, new text messages and notification replies; ${VOICE_KEYS} works in any text field. It only listens while you use it`,
      makeSwitch(on, (x) => { v.setPrefs({ on: x }); render(); return x; }))];
    if (on) {
      const sizeNote = el("div", { className: "sub", textContent: "Checking…" });
      const removeBtn = btn("Remove");
      const getBtn = btn("Download now");
      const paint = async () => {
        const n = await v.stored();
        if (!sizeNote.isConnected) return;
        sizeNote.textContent = n ? `On this computer · ${fmtSize(n)}` : "Not downloaded yet: it is, after asking, the first time you use voice typing";
        removeBtn.hidden = !n; getBtn.hidden = !!n;
      };
      removeBtn.onclick = async () => {
        if (!(await confirmDialog({ title: "Remove the speech model?", body: "It is deleted from this computer. Voice typing asks to download it again the next time you use it.", confirm: "Remove", danger: true }))) return;
        await v.remove(); toast("Speech model removed"); paint();
      };
      getBtn.onclick = async () => {
        busy(getBtn, true, "Downloading…");
        try { await v.load((f, t) => { getBtn.lastChild.textContent = f != null ? ` ${Math.round(f * 100)}%` : " …"; }); toast("The speech model is ready"); }
        catch (e) { showError(e); } finally { if (getBtn.isConnected) busy(getBtn, false); paint(); }
      };
      setTimeout(paint, 0);
      rows.push(
        row("Speech model", "Whisper, an open speech model. Bigger understands better, but takes longer to download and to write. The new one is downloaded, after asking, when you next use voice typing",
          select(VOICE_MODELS.map(([id]) => [id, modelLabel(id)]), p.model, (x) => { v.setPrefs({ model: x }); render(); })),
        el("div", { className: "set-row" }, el("div", { className: "set-text" }, el("b", { textContent: "On this computer" }), sizeNote), group(getBtn, removeBtn)),
        row("Language", "What you speak. Detect automatically works for most; choosing one helps with short phrases",
          select(VOICE_LANGUAGES, p.language, (x) => v.setPrefs({ language: x }))));
    }
    return card("Voice typing", ...rows);
  }

  // ---------- AI features › Ask your phone (./assistant.js) ----------
  function assistantCard() {
    const a = ctx.assistant;
    if (!a) return null;
    const keys = /Mac/.test(navigator.platform) ? "⌘J" : "Ctrl+J";
    const on = a.isOn(), c = a.config.get();
    const rows = [row("Ask your phone", `A private assistant: ask about the phone in your own words, and a model in Ollama answers, using the tools allowed below. Off, its button, ${keys}, its Search entry and its tray menu item are gone`,
      makeSwitch(on, (v) => { a.setEnabled(v); render(); return v; }))];
    if (on) {
      // The Ollama address is checked as soon as the page shows; the model list fills in when Ollama answers.
      const status = el("div", { className: "sub", textContent: "Checking Ollama…" });
      const addr = el("input", { type: "text", value: c.base, spellcheck: false, className: "as-addr" });
      addr.setAttribute("aria-label", "Ollama address");
      const models = el("select", {}, el("option", { value: "", textContent: "Looking for models…" }));
      models.setAttribute("aria-label", "Model"); models.disabled = true;
      models.onchange = () => { a.config.set({ model: models.value }); toast(`Ask your phone uses ${models.value}`); };
      const fill = async () => {
        status.textContent = "Checking Ollama…"; models.disabled = true;
        const r = await a.config.load();
        if (!status.isConnected) return;
        const tools = r.models.filter((m) => m.tools).length;
        status.textContent = !r.ok ? r.error
          : !r.models.length ? "Ollama is running, but has no models that can chat. In a terminal: ollama pull qwen3:8b"
          : `Connected · ${r.models.length} model${r.models.length === 1 ? "" : "s"}, ${tools || "none"} of them can use tools${tools ? "" : " (try: ollama pull qwen3:8b)"}`;
        models.replaceChildren(...(r.models.length ? r.models.map((m) => el("option", { value: m.name, textContent: m.label })) : [el("option", { value: "", textContent: r.ok ? "No models yet" : "Ollama not found" })]));
        models.disabled = !r.models.length;
        if (r.selected) models.value = r.selected;
      };
      const check = btn("Check");
      check.onclick = async () => { const v = addr.value.trim() || "http://127.0.0.1:11434"; addr.value = v; a.config.set({ base: v }); busy(check, true, "Checking…"); await fill(); busy(check, false); };
      addr.onkeydown = (e) => { if (e.key === "Enter") check.click(); };
      setTimeout(() => { if (addr.isConnected) fill(); }, 0); // only when the page is really on screen (not for Search's list)
      const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/i.test(c.base);
      const open = btn("Open"); open.onclick = () => a.open();
      rows.push(
        el("div", { className: "set-row" },
          el("div", { className: "set-text" }, el("b", { textContent: "Ollama address" }),
            el("div", { className: "sub", textContent: local ? "On this computer: what you ask and what the tools find stay here" : "Another computer: what you ask and what the tools find (messages and screenshots, if allowed) are sent there" }),
            status),
          group(addr, check)),
        row("Model", "The model that answers. It needs to use tools to look at the phone; bigger models answer better, but more slowly", models),
        row("Show cloud models", "Ollama's cloud models run on ollama.com, so what you ask and what the tools find on the phone leave this computer. Off: only models on this computer are listed",
          makeSwitch(c.cloud, (v) => { a.config.set({ cloud: v }); setTimeout(() => fill(), 50); return v; })),
        row("Conversation memory", "How much of the conversation the model keeps in mind. More remembers longer chats and bigger tool results, but needs more of this computer's memory and is slower",
          select([["4096", "Small (fastest)"], ["8192", "Medium"], ["16384", "Large"], ["32768", "Very large"]], String(c.ctx), (v) => a.config.set({ ctx: Number(v) }))),
        row("Steps per question", "How many times it may use a tool for one question before it has to answer. More helps with questions that need several looks at the phone",
          select([["4", "4"], ["8", "8"], ["12", "12"], ["20", "20"]], String(c.steps), (v) => a.config.set({ steps: Number(v) }))),
        row("Open it", `The sparkle button at the top, or ${keys}`, group(open)));
    }
    return card("Ask your phone", ...rows);
  }

  // ---------- running in the background: the menu bar / tray icon (../tray.js) ----------
  let bg = { keep: true, openAtLogin: false, canLogin: false, platform: "" };
  api.tray?.settings().then((s) => { bg = s; }).catch(() => {});
  function backgroundPage() {
    const where = bg.platform === "darwin" ? "its icon in the menu bar" : "its icon in the system tray (near the clock)";
    return [card(null,
      row("Keep running when the window is closed", `Automations, AI access, call alerts and phone notifications keep working. Open Andromon again, or quit it, from ${where}`,
        makeSwitch(bg.keep, async (on) => { bg.keep = await api.tray.setKeep(on); return bg.keep; })),
      row("Start with this computer", bg.canLogin ? "Andromon opens hidden, with only its icon, when you log in" : bg.platform === "linux" ? "On Linux, add Andromon to your desktop's startup applications" : "Only the installed Andromon can start with the computer",
        (() => { const s = makeSwitch(bg.openAtLogin, async (on) => { bg.openAtLogin = await api.tray.setOpenAtLogin(on); return bg.openAtLogin; }); s.disabled = !bg.canLogin; return s; })()))];
  }

  function accessibilityPage() {
    const sw = (k, on = "on", off = "off") => makeSwitch(a11y(k) === on, (v) => { setA11y(k, v ? on : off); return v; });
    const mod = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl";
    return [
      card("Reading",
        row("Text size", "Makes text, icons and buttons bigger together", select(TEXT_SIZES, a11y("text"), (v) => setA11y("text", v))),
        row("App zoom", `Makes the whole window bigger or smaller. Also ${mod} + and ${mod} −, and ${mod} 0 to go back to 100%`,
          select(ZOOMS.map((z) => [z, z === "100" ? "100% (default)" : z + "%"]), ZOOMS.includes(a11y("zoom")) ? a11y("zoom") : "100", (v) => setA11y("zoom", v))),
        row("Bold text", "Thicker letters everywhere", sw("bold")),
        row("Plain font", "The computer's own font instead of Poppins. Some people find it easier to read", sw("font", "plain", "poppins")),
        row("High contrast", "Darker text, visible edges around cards and buttons, solid backgrounds", select(FOLLOW, a11y("contrast"), (v) => setA11y("contrast", v))),
        row("Underline links", "So links stand out without relying on colour", sw("links"))),
      card("Buttons and keyboard",
        row("Button size", "Smaller buttons leave more room for everything else", select(BUTTON_SIZES, a11y("buttons"), (v) => setA11y("buttons", v))),
        row("Icon buttons", "Buttons show an icon instead of words. Point at a button, or move to it with Tab, to see its name. Buttons with no matching icon keep their words", sw("icons")),
        row("Strong focus outline", "A thick, bright ring around whatever the keyboard is on. Move with Tab and Shift + Tab", sw("focus"))),
      card("Motion and privacy",
        row("Reduce motion", "No sliding, fading or pulsing. Loading circles still turn, slowly", select(FOLLOW, a11y("motion"), (v) => setA11y("motion", v))),
        ctx.privacyBlur && row("Blur personal data", `Blurs phone numbers, IMEI and serial numbers, messages, names, emails, addresses, Wi‑Fi names and IP addresses in this window, so it's safe to screenshot or share. Point at a blurred item to read it. Also ${mod} + Shift + P. Phone screenshots have their own switch in Settings › Screenshot`,
          makeSwitch(ctx.privacyBlur.get(), (v) => ctx.privacyBlur.set(v)))),
      a11yChanged() && card(null, row("Back to defaults", "Undo every change on this page", group(action("Reset", "Resetting…", async () => resetA11y())))),
    ];
  }

  function phonePage() {
    const copy = ctx.photoCopy(), ph = data.photo;
    return [
      card("Connecting",
        ctx.usbAuto && row("Connect when a phone is plugged in", "Connects as soon as a phone's USB cable is plugged in, and to a phone already plugged in when Andromon opens",
          makeSwitch(ctx.usbAuto.get(), (on) => ctx.usbAuto.set(on))),
        ctx.wifiAuto && row("Connect over Wi‑Fi automatically", "Connect to a phone you've paired as soon as it appears on the network",
          makeSwitch(ctx.wifiAuto.get(), (on) => ctx.wifiAuto.set(on))),
        ctx.adbTakeover && row("Keep other programs off the phone", "While a phone is connected, Andromon closes adb in other programs (Android SDK, Android Studio, scrcpy) so only it uses the phone",
          makeSwitch(ctx.adbTakeover.get(), (on) => ctx.adbTakeover.set(on)))),
      card("While a phone is connected",
        ctx.clipShare && row("Share the clipboard", "Text copied on this computer can be pasted on the phone, and the other way round. Needs Andromon Companion",
          makeSwitch(ctx.clipShare.get(), (on) => ctx.clipShare.set(on))),
        row("Call alerts", "Incoming calls pop up on this computer",
          makeSwitch(ctx.callAlerts.get(), (on) => { ctx.callAlerts.set(on); return on; })),
        ctx.showAutomations && row("Do things when a phone connects", "Copying new photos, turning on the phone RAM manager, backing up, Do Not Disturb and more are rules on the Automations page",
          group(action("Open Automations", "Opening…", async () => ctx.showAutomations())))),
      copy && card("Photo copy",
        el("div", { className: "set-row" },
          el("div", { className: "set-text" }, el("b", { textContent: "Photo copy folder" }),
            ph?.folder ? folder(ph.folder.path + (ph.folder.exists ? "" : "  (not found)")) : el("div", { className: "sub", textContent: "No folder chosen yet" }),
            el("div", { className: "sub", textContent: "Where new photos and videos go when the rule “Copy new photos to this computer” runs (Automations). Only what isn't in the folder yet is copied; nothing is ever deleted" })),
          group(action(ph?.folder ? "Change…" : "Choose folder…", "Choosing…", () => copy.choose())))),
    ];
  }

  function notificationsPage() {
    const n = ctx.notifs, muted = n.muted();
    const ta = el("textarea", { value: n.quick().join("\n"), spellcheck: false });
    ta.setAttribute("aria-label", "Quick replies, one per line");
    ta.onchange = () => { ta.value = n.setQuick(ta.value.split("\n")).join("\n"); toast("Quick replies saved"); };
    return [
      card("On this computer",
        row("Phone notifications on this computer", "WhatsApp, SMS, email and the rest appear on the Notifications page, where you can answer them. Gives Andromon Companion “Notification access” on the phone",
          makeSwitch(n.get(), (on) => { n.set(on); return on; })),
        row("Notification pop-ups", "Show each new notification in the corner of this window, and as a system notification when Andromon is in the background",
          makeSwitch(ctx.notifPopups.get(), (on) => { ctx.notifPopups.set(on); return on; }))),
      muted.length && card("Muted apps",
        row(`${muted.length} muted`, "Still listed on the Notifications page, but they don't pop up. Click one to unmute it",
          el("div", { className: "set-chips" }, ...muted.map((m) => {
            const c = el("button", { className: "chip", type: "button", title: "Unmute", textContent: `${m.label} ✕` });
            c.onclick = () => { n.unmute(m.pkg); render(); };
            return c;
          })))),
      card("Quick replies", row("Ready-made answers", "Offered under a notification that can be answered. One per line, up to 12", ta)),
    ];
  }

  function wifiPage() {
    const w = data.wifi, m = ctx.wifiMethod, method = w?.method || "auto";
    return [card(null,
      row("Transfer method", m.NOTES[method] || "", select(m.NAMES, method, async (v) => { await api.wifi.setMethod(v); await refresh(); })),
      el("div", { className: "set-row" },
        el("div", { className: "set-text" }, el("b", { textContent: "Received files go to" }), folder(w?.saveDir)),
        group(action("Open", "Opening…", () => api.wifi.openFolder()), action("Change…", "Choosing…", () => api.wifi.chooseFolder()))))];
  }

  function mirrorPage() {
    const m = ctx.mirror, p = m.get();
    const sw = (k) => makeSwitch(p[k], (on) => { m.set({ [k]: on }); return on; });
    return [
      card("Picture",
        row("Picture quality", "Used each time mirroring starts. Lower quality is smoother on a slow link", select(m.QUALITY, p.quality, (v) => m.set({ quality: v }))),
        row("Show", "The phone's screen, or one of its cameras (Android 12 and newer)", select(m.SOURCE, p.source, (v) => m.set({ source: v }))),
        row("Frame rate", "A lower limit saves the phone's battery", select(m.FPS, String(p.fps), (v) => m.set({ fps: Number(v) }))),
        row("Video format", "H.265 needs a phone and a computer that both support it; otherwise H.264 is used", select(m.CODEC, p.codec, (v) => m.set({ codec: v })))),
      card("While mirroring",
        row("Play the phone's sound here", "Android 11 and newer. With a camera, the microphone is used", sw("audio")),
        row("Copy from the phone automatically", "Text copied on the phone lands in this computer's clipboard", sw("clipboard")),
        row("Show touches on the phone", "Draws a dot on the phone's screen wherever it is touched while mirroring", sw("touches")),
        row("Keep the phone awake", "The phone's screen doesn't time out while mirroring", sw("awake")),
        row("Turn the phone's screen off while mirroring", "The phone keeps working; only its display goes dark", sw("screenOff")),
        row("Lock the phone when mirroring stops", "Turns the phone's screen off as soon as mirroring ends", sw("lockOnStop"))),
      // Keyboard shortcuts for the controls while mirroring (./shortcuts.js).
      card("Keyboard shortcuts",
        el("div", { className: "sub set-note", textContent: "Keys that press the mirror's controls. They don't reach the phone." }),
        shortcutEditor({ el, toast })),
    ];
  }

  function screenshotPage() {
    const t = ctx.shot, p = t.get();
    const sw = (k) => makeSwitch(p[k], (on) => { t.set({ [k]: on }); return on; });
    return [
      card("Picture",
        row("Picture format", "PNG keeps every pixel; JPEG and WebP make smaller files", select(t.FORMAT, p.format, (v) => t.set({ format: v }))),
        row("Picture size", "A smaller picture is quicker to share", select(t.SCALE, String(p.scale), (v) => t.set({ scale: Number(v) }))),
        row("Clean status bar", "For the capture only, the phone shows 12:00, a full battery and no notification icons", sw("clean"))),
      card("After each screenshot",
        row("Copy each screenshot", "Puts the picture on this computer's clipboard as soon as it is taken", sw("copy")),
        row("Save each screenshot", "Saves the file as soon as it is taken (Settings › Saving files says where)", sw("save"))),
      card("Privacy",
        row("Blur personal data", "Hides phone numbers, IMEI, messages, names, emails, addresses and Wi‑Fi names in screenshots and in the mirror's saved or copied frames. Only text Android can read out is found: pictures, games and some web pages aren't covered", sw("blur"))),
    ];
  }

  function shellPage() {
    const t = ctx.shell, p = t.get();
    const sw = (k) => makeSwitch(p[k], (on) => { t.set({ [k]: on }); return on; });
    return [card(null,
      row("Wrap long lines", "Off keeps each line on one row and scrolls sideways", sw("wrap")),
      row("Text size", "The size of the output text", select(t.SIZE, p.size, (v) => t.set({ size: v }))),
      row("Show the time of each command", "Next to how long it took", sw("times")),
      row("Follow new output", "Scroll to the newest command's answer by itself", sw("follow")))];
  }

  function savingPage() {
    const s = data.info?.save;
    return [card(null,
      row("Ask where to save each file", "Screenshots, recordings and exports. When off, they go straight into the folder below",
        makeSwitch(s ? s.ask : true, async (on) => { data.info.save = await api.app.saveAsk(on); render(); return data.info.save.ask; })),
      el("div", { className: "set-row" },
        el("div", { className: "set-text" }, el("b", { textContent: "Save folder" }), folder(s?.dir), s?.ask ? el("div", { className: "sub", textContent: "Used when asking is switched off" }) : ""),
        group(action("Open", "Opening…", () => api.app.saveOpen()), action("Change…", "Choosing…", () => api.app.saveChoose()))))];
  }

  // ---------- updates: is a newer Andromon published, and get its installer ----------
  let updNote = ""; // what the last "Check now" found, until the page is left
  function updateRows() {
    const u = data.upd, last = u?.last;
    const mine = u ? `Version ${u.current.version}${u.current.build ? ` (build ${u.current.build})` : ""}` : `Version ${pkg.version}`;
    const live = el("div", { className: "set-dl" }); live.dataset.dl = "up";
    const text = [el("b", { textContent: last?.available ? `Andromon ${last.version} is available` : "Updates" })];
    const buttons = [];
    if (last?.available) {
      const size = last.installer ? ` · ${fmtSize(last.installer.size)}` : "";
      text.push(el("div", { className: "sub", textContent: `${mine} is installed. New: version ${last.version}${last.build ? ` (build ${last.build})` : ""}${last.date ? `, built ${fmtDate(Date.parse(last.date), true)}` : ""}${size}` }));
      if (last.changes.length) {
        text.push(el("details", { className: "set-changes" }, el("summary", { textContent: `What's new (${last.changes.length})` }),
          el("ul", {}, ...last.changes.map((c) => el("li", { textContent: c })))));
      }
      if (u.downloaded) {
        text.push(el("div", { className: "sub", textContent: `Downloaded to your Downloads folder as ${u.downloaded.name}. Opening it starts the installer; close Andromon when it asks.` }));
        buttons.push(action("Open installer", "Opening…", () => api.updates.install(), "primary"));
      } else if (last.installer) {
        const b = action("Download update", "Downloading…", () => api.updates.download(), "primary");
        if (ctx.downloads.active("up").length) busy(b, true, "Downloading…");
        buttons.push(b);
      } else {
        text.push(el("div", { className: "sub", textContent: "There is no installer for this kind of computer in that build. See the releases page." }));
      }
      buttons.push(action("Releases page", "Opening…", () => api.updates.openReleases()));
    } else {
      const when = u?.checkedAt ? `Last checked ${fmtDate(u.checkedAt, true)}` : "Not checked yet";
      text.push(el("div", { className: "sub", textContent: updNote || `${mine}. ${when}` }));
      buttons.push(action("Check now", "Checking…", async () => {
        const s = await api.updates.check();
        updNote = s.last?.available ? "" : `${mine} is the newest. Checked just now`;
      }));
    }
    text.push(live);
    return [
      el("div", { className: "set-row" }, el("div", { className: "set-text" }, ...text), group(...buttons)),
      row("Check for updates automatically", "Once a day when Andromon starts. Only asks GitHub for the newest version; nothing is installed by itself",
        makeSwitch(u ? u.auto : true, async (on) => { data.upd = await api.updates.setAuto(on); return data.upd.auto; })),
    ];
  }

  function aboutPage() {
    const a = (text, href) => el("a", { textContent: text, href, target: "_blank", rel: "noreferrer" });
    return [
      card("Andromon",
        row("Version", `${pkg.version}${data.upd?.current.build ? ` (build ${data.upd.current.build})` : ""} · bundles companion app version ${ctx.companionVersion}` + (data.info ? ` · Electron ${data.info.versions.electron}` : ""), ""),
        ...(api.updates ? updateRows() : [])),
      card("Source code and credits",
        row("Source code", "", el("div", { className: "set-links" }, a("PC app", "https://github.com/Deshan555/Andromon_PC"), a("Android companion", "https://github.com/Deshan555/Andromon-android"))),
        row("Credits", "ADB by Tango (ya-webadb) · screen mirroring by scrcpy · Wi‑Fi transfer speaks the LocalSend protocol · icons by Lucide · Poppins type", "")),
    ];
  }

  // ---------- feedback: a bug report or an idea, written here and sent from GitHub (./feedback.js) ----------
  function feedbackPage() {
    const open = (label, kind) => { const b = el("button", { className: "btn sm", type: "button", textContent: label }); b.onclick = () => ctx.feedback?.open(kind); return b; };
    return [
      card("Help improve Andromon",
        row("Report a bug", "Something doesn't work? Describe what happened; the app, computer and phone versions can be added for you", open("Report a bug…", "bug")),
        row("Send feedback", "Ideas, likes and dislikes, as a discussion everyone can read and reply to", open("Send feedback…", "feedback"))),
      card("How it's sent",
        row("Through GitHub, by you", "The form opens github.com in your browser with your text filled in. Nothing is sent until you press Submit there, with your own GitHub account. No names, serial numbers or anything else from the phone are included", "")),
    ];
  }

  // ---------- this computer: the tools Andromon can use, and whether they are installed ----------
  const NEEDED = (it) => it.state === "missing" || it.state === "old";
  function computerPage() {
    const sys = data.sys;
    const BADGE = { ok: ["Installed", "on"], old: ["Too old", "warn"], missing: ["Not installed", "warn"], optional: ["Optional", "neutral"], unknown: ["Can't tell", "neutral"] };
    const rows = !sys ? [row("Checking this computer…", "", "")] : sys.items.map((it) => {
      const [label, cls] = BADGE[it.state] || BADGE.unknown;
      const buttons = [];
      if (it.install) buttons.push(action("Install", "Installing…", async () => { data.sys = await api.system.install(it.id); toast(`${it.name} is installed`); }, "primary"));
      if (it.page && it.state !== "ok") buttons.push(action(it.install ? "Download page" : "Get it", "Opening…", () => api.system.openPage(it.id)));
      if (it.choose && api.system.adbChoose) {
        buttons.push(action(it.custom ? "Change…" : "Choose adb…", "Choosing…", async () => { const s = await api.system.adbChoose(); if (s) { data.sys = s; toast("Andromon will use this adb"); } }));
        if (it.custom) buttons.push(action("Find it by itself", "Resetting…", async () => { data.sys = await api.system.adbReset(); }));
      }
      return el("div", { className: "set-row" },
        el("div", { className: "set-text" }, el("b", {}, it.name, " ", el("span", { className: `badge ${cls}`, textContent: label })),
          el("div", { className: "sub", textContent: it.why }), el("div", { className: "sub set-path", textContent: it.detail, title: it.detail })),
        group(...buttons));
    });
    rows.push(row("Check again", "After installing something, look for it again", group(action("Check again", "Checking…", async () => { data.sys = await api.system.requirements(true); }))));
    return [card(null, ...rows)];
  }

  function downloadsPage() {
    const { rv, fd, uad, info } = data;
    const size = (n) => (n ? ` · ${fmtSize(n)} on this computer` : "");
    const rows = [];
    if (api.revanced) {
      const have = rv && (rv.cli || rv.patches);
      const state = !rv ? "Checking…" : !have ? "Not downloaded"
        : [rv.cli ? `Patcher ${rv.cli.version}` : "", rv.patches ? `patches ${rv.patches.version}, fetched ${fmtDate(rv.patches.fetchedAt, true)}` : "patches missing"].filter(Boolean).join(" · ") + size(info?.sizes.revanced);
      rows.push(dlRow("rv", "ReVanced patcher and patches", [source("api.revanced.app", "https://api.revanced.app"), source("github.com/ReVanced", "https://github.com/ReVanced")], state,
        dlAction("rv", have ? "Update" : "Download", () => api.revanced.setup()),
        have ? armed("Remove", () => api.revanced.clear(), { title: "Remove the ReVanced patcher and patches?", body: "They are deleted from this computer. Apps you already patched stay as they are. Download them again any time.", confirm: "Remove" }) : null));
    }
    if (api.fdroid) {
      const c = fd?.catalog;
      const state = !fd ? "Checking…" : !c ? "Not downloaded" : `${c.apps.toLocaleString()} apps · fetched ${fmtDate(c.fetchedAt, true)}` + size(info?.sizes.fdroid);
      rows.push(dlRow("fd", "F-Droid app catalogue", [source("f-droid.org", "https://f-droid.org")], state,
        dlAction("fd", c ? "Update" : "Download", async () => { const r = await api.fdroid.update(); if (c && r && r.changed === false) toast("The catalogue is already up to date"); }),
        c ? armed("Remove", () => api.fdroid.clear(), { title: "Remove the F-Droid catalogue?", body: "It is deleted from this computer; the F-Droid page is empty until you download it again. Apps you installed from it stay.", confirm: "Remove" }) : null));
    }
    rows.push(dlRow("uad", "Debloat list", [source("Universal Android Debloater", "https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation")],
      uad === undefined ? "Checking…" : !uad ? "Not downloaded" : `${Object.keys(uad.list || {}).length.toLocaleString()} apps described` + (uad.fetchedAt ? ` · fetched ${fmtDate(uad.fetchedAt, true)}` : ""),
      dlAction("uad", uad ? "Update" : "Download", () => ctx.uad.update())));
    rows.push(dlRow("", "Built into Andromon", [source("scrcpy", "https://github.com/Genymobile/scrcpy"), source("Andromon Companion", "https://github.com/Deshan555/Andromon-android")],
      `Screen mirroring helper ${ctx.scrcpyVersion} · companion app ${ctx.companionVersion}. Nothing to download`));
    // The list of past downloads: the Downloads button at the top only shows while one runs.
    if (ctx.downloads) {
      const show = el("button", { className: "btn sm", type: "button", textContent: "Show list" });
      show.onclick = (e) => { e.stopPropagation(); ctx.downloads.open(show); };
      rows.push(row("Recent downloads", "What Andromon downloaded lately, with any that failed. The Downloads button at the top only appears while something downloads", show));
    }
    return [
      card("Downloads", ...rows),
      api.app && card("Andromon's data", row("Data folder", "Settings, paired phones and everything listed above", group(action("Open folder", "Opening…", () => api.app.openData())))),
    ];
  }

  // ---------- the categories, as the home page lists them ----------
  // status() puts a short word at the end of the row: [text, "good" | "warn" | ""].
  const PAGES = [
    { group: "This app", id: "appearance", title: "Appearance", sub: "Light or dark, colour theme and the sidebar", icon: () => svg(ICONS.moon), build: appearancePage },
    { group: "This app", id: "accessibility", title: "Accessibility", sub: "Text size, zoom, contrast, motion and blur", icon: () => svg(ICONS.accessibility), build: accessibilityPage,
      status: () => (a11yChanged() ? ["Changed", ""] : null) },
    { group: "This app", id: "background", title: "Running in the background", sub: "The menu bar icon, the close button, and starting with the computer", icon: () => svg(ICONS.power), build: backgroundPage, when: () => !!api.tray,
      status: () => (bg.keep ? null : ["Off", ""]) },
    { group: "This app", id: "saving", title: "Saving files", sub: "Where screenshots, recordings and exports go", icon: () => svg(ICONS.folder), build: savingPage, when: () => !!api.app },
    { group: "Phone", id: "phone", title: "Phone link", sub: "Connecting, clipboard, call alerts and the photo folder", icon: borrow("#connectBtn svg", ICONS.monitor), build: phonePage },
    { group: "Phone", id: "notifications", title: "Notifications", sub: "Pop-ups, muted apps and quick replies", icon: borrow('#nav [data-view="notifs"] svg', ICONS.info), build: notificationsPage,
      status: () => (ctx.notifs.get() ? null : ["Off", ""]) },
    { group: "Phone", id: "wifi", title: "Wi‑Fi transfer", sub: "How files travel and where they arrive", icon: borrow('#nav [data-view="wifi"] svg', ICONS.folder), build: wifiPage, when: () => !!api.wifi },
    { group: "Tools", id: "mirror", title: "Screen mirror", sub: "Picture, sound and keyboard shortcuts", icon: borrow('#nav [data-view="mirror"] svg', ICONS.monitor), build: mirrorPage },
    { group: "Tools", id: "screenshot", title: "Screenshot", sub: "Format, size, copy and save, personal data blur", icon: borrow('#nav [data-view="screen"] svg', ICONS.monitor), build: screenshotPage },
    { group: "Tools", id: "shell", title: "ADB shell", sub: "Line wrapping, text size and timing", icon: borrow('#nav [data-view="shell"] svg', ICONS.monitor), build: shellPage },
    { group: "Tools", id: "downloads", title: "Downloads and sources", sub: "ReVanced, F-Droid and the debloat list", icon: borrow("#dlBtn svg", ICONS.folder), build: downloadsPage,
      status: () => (downloading() ? ["Downloading", ""] : null) },
    { group: "System", id: "computer", title: "This computer", sub: "adb and the other tools Andromon uses", icon: () => svg(ICONS.monitor), build: computerPage, when: () => !!api.system,
      status: () => { const n = data.sys?.items.filter(NEEDED).length; return n ? [`${n} missing`, "warn"] : null; } },
    // AI features: Ask your phone (src/assistant.js), and AI access, the MCP server's tools and permissions
    // (src/mcp.js, ../mcp.js), each switched on or off here. Desktop app only.
    { group: "System", id: "ai", title: "AI features", sub: "Off until you turn them on: Ask your phone, Voice typing, AI apps through MCP", icon: () => svg(ICONS.bot),
      build: () => [aiCard(), ...(ai.on() ? [assistantCard(), voiceCard(), ...ctx.mcp.cards({ row, card, group, btn, makeSwitch, armedClick, rerender: () => render() })] : [])], when: () => !!ctx.mcp && !!api.mcp,
      status: () => (ai.on() ? ["On", "good"] : ["Off", ""]) },
    { group: "System", id: "feedback", title: "Feedback", sub: "Report a bug or share an idea", icon: () => svg(ICONS.feedback), build: feedbackPage },
    { group: "System", id: "about", title: "About and updates", sub: "Version, updates and credits", icon: () => svg(ICONS.info), build: aboutPage,
      status: () => (data.upd?.last?.available ? ["Update available", "good"] : null) },
  ];
  const pages = () => PAGES.filter((p) => !p.when || p.when());
  const pageOf = (id) => pages().find((p) => p.id === id);

  // ---------- the page: home (categories), search results, or one category ----------
  let page = null;      // the open category, or null for the home page
  let pending = null;   // a category asked for by show("settings/<id>"), opened by load()
  let pendingRow = "";  // and the option to point at on it (Search everything)
  let flash = null;     // { title, until }: that option stays lit for a moment, even if the page is drawn again
  const flashRow = () => {
    if (!flash || Date.now() > flash.until) return null;
    const hit = [...body.querySelectorAll(".set-row")].find((r) => r.querySelector(".set-text > b")?.textContent === flash.title);
    if (!hit) return null;
    hit.classList.add("flash");
    // The keyboard goes to the option's control, unless the person has already moved it. A moment later,
    // so dropdowns have replaced their native <select> (src/dropdown.js); again after the page is redrawn.
    setTimeout(() => {
      const a = document.activeElement;
      if (hit.isConnected && (!a || a === document.body || a.classList.contains("dd-native")))
        [...hit.querySelectorAll("button, select, input, textarea, a")].find((c) => c.offsetParent !== null)?.focus({ preventScroll: true });
    }, 30);
    return hit;
  };
  let toList = true;    // Settings clicked in the sidebar: load() shows the list of categories
  let query = "";
  // Only the sidebar's Settings button goes back to the list. The app also re-shows the open page by
  // itself (a phone connecting or disconnecting), and that keeps the category that is open.
  $("nav").querySelector('[data-view="settings"]')?.addEventListener("click", () => { toList = true; }, true);
  const search = el("input", { type: "search", placeholder: "Search settings", spellcheck: false });
  search.setAttribute("aria-label", "Search settings");
  search.oninput = () => { query = search.value; render(); };
  search.onkeydown = (e) => { if (e.key === "Escape" && search.value) { e.stopPropagation(); search.value = ""; query = ""; render(); } };
  const searchBar = el("div", { className: "toolbar set-search" }, search);
  const body = el("div");
  $("settingsRoot").replaceChildren(searchBar, body);

  const navRow = (p) => {
    const st = p.status?.();
    const b = el("button", { className: "set-nav", type: "button" },
      el("span", { className: "set-ic" }, p.icon()),
      el("span", { className: "set-text" }, el("b", { textContent: p.title }), el("span", { className: "sub", textContent: p.sub })),
      st ? el("span", { className: "chip" + (st[1] ? " " + st[1] : ""), textContent: st[0] }) : "",
      el("span", { className: "set-chev" }, svg(ICONS.next)));
    b.dataset.page = p.id;
    b.onclick = () => go(p.id);
    return b;
  };

  function home() {
    const list = pages();
    const groups = [...new Set(list.map((p) => p.group))];
    return [el("div", { className: "set-home" }, ...groups.map((g) => card(g, ...list.filter((p) => p.group === g).map(navRow))))];
  }

  // Every option whose name or description has the words typed, under the category it is on.
  function results() {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (text) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
    const found = [];
    for (const p of pages()) {
      const rows = p.build().filter(Boolean).flatMap((c) => {
        const all = [...c.querySelectorAll(":scope > .set-row")];
        return hit(c.querySelector(":scope > h2")?.textContent || "") ? all : all.filter((r) => hit(r.querySelector(".set-text")?.textContent || r.textContent));
      });
      if (rows.length || hit(`${p.title} ${p.sub} ${p.group}`)) found.push(card(null, navRow(p), ...rows));
    }
    return found.length ? [el("div", { className: "set-results" }, ...found)]
      : [el("div", { className: "card empty", textContent: `No settings match “${query.trim()}”.` })];
  }

  // The header shows the category's name with a back button, like the companion's Settings pages.
  function heading(p) {
    const title = $("title");
    if (!p) {
      title.classList.remove("set-sub");
      title.replaceChildren("Settings");
      document.title = "Settings · Andromon";
      return;
    }
    const back = el("button", { className: "set-back", type: "button", title: "Back to Settings" }, svg(ICONS.back));
    back.setAttribute("aria-label", "Back to Settings");
    back.onclick = () => go(null);
    title.classList.add("set-sub");
    title.replaceChildren(back, el("span", { textContent: p.title }));
    document.title = `${p.title} · Settings · Andromon`;
  }

  function render() {
    const p = page && pageOf(page);
    if (p?.id !== "ai") ctx.mcp?.hidden(); // AI access draws itself again when its server changes, only while open
    if (!p) page = null;
    searchBar.hidden = !!p;
    if (!panel.hidden) heading(p);
    body.replaceChildren(...(p ? p.build().filter(Boolean) : query.trim() ? results() : home()));
    showLive();
    if (p) flashRow();
  }

  // Open a category (or the home page with null), and put the keyboard where the person would expect it.
  function go(id) {
    const from = page;
    page = id;
    if (id) { query = ""; search.value = ""; }
    render();
    scrollTo({ top: 0 });
    if (id) $("title").querySelector(".set-back")?.focus({ preventScroll: true });
    else if (from) body.querySelector(`.set-nav[data-page="${from}"]`)?.focus({ preventScroll: true });
  }
  // Escape or Alt + ← goes back from a category to the list, unless something else is using the key.
  addEventListener("keydown", (e) => {
    if (panel.hidden || !page || e.defaultPrevented) return;
    const backKey = (e.key === "Escape" && !e.altKey && !e.metaKey && !e.ctrlKey) || (e.key === "ArrowLeft" && e.altKey);
    if (!backKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) return;
    if (document.querySelector(".modal:not([hidden]), .dd-menu:not([hidden])")) return;
    e.preventDefault(); go(null);
  });

  setRail(get("andromon.sidebar") === "rail");
  ready = true;
  return {
    // Shown from the sidebar: the list of categories. Shown with show("settings/<id>"): that category.
    load: () => {
      if (pending) page = pageOf(pending) ? pending : null;
      else if (toList) { page = null; query = ""; search.value = ""; }
      pending = null; toList = false;
      render(); refresh();
      if (pendingRow) {
        flash = { title: pendingRow, until: Date.now() + 2200 }; pendingRow = "";
        const hit = flashRow();
        if (hit) {
          hit.scrollIntoView({ block: "center", behavior: root.dataset.motion === "reduce" ? "auto" : "smooth" });
          setTimeout(() => { for (const r of body.querySelectorAll(".set-row.flash")) r.classList.remove("flash"); }, 2300);
        }
      }
    },
    open: (id, rowTitle = "") => { pending = id; pendingRow = rowTitle; },
    // Search everything (./search.js): every option on every page, by name.
    index: () => pages().flatMap((p) => p.build().filter(Boolean).flatMap((c) => [...c.querySelectorAll(".set-row")].map((r) => ({
      page: p.id, pageTitle: p.title,
      title: r.querySelector(".set-text > b")?.textContent || "",
      sub: `${p.title} · ${r.querySelector(".set-text > .sub")?.textContent || ""}`,
    })).filter((x) => x.title))),
    pageList: () => pages().map((p) => ({ id: p.id, title: p.title, sub: p.sub })),
    setMode, mode,
    setRail, isRail,
  };
}
