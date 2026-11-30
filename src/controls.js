// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 The Andromon authors

// Controls page: the phone's quick settings from this computer, over adb (settings, cmd, svc, input).
//   Quick settings: tiles with an icon that switch on a click (Wi‑Fi, Bluetooth, Dark theme, NFC…).
//   Sound: ringer mode, a slider for each volume, and the media keys.
//   Display: brightness, screen timeout, font size, and the screen's resolution and density.
//   Buttons and panels: Back, Home, Recents, the notification shade, quick settings, wake and lock.
//   Open on the phone: Settings pages started on the phone (am start).
//   Power: restart (normal, recovery, bootloader) and power off, each asked first.
// Quick actions (quickPanel below): the same tiles, two sliders, the media keys and the most used
// buttons in a panel under the lightning button at the top of every page, while a phone is connected.
// A tile reads its state back after it is switched, because radios change a moment later and some
// phones refuse quietly: it says so instead of showing a state that isn't true.

import { iconButtons, tipFor } from "./iconbtn.js";

// Lucide icons (lucide.dev, ISC License).
const P = (...d) => d.map((x) => (x.startsWith("<") ? x : `<path d="${x}"/>`)).join("");
const ICONS = {
  wifi: P("M12 20h.01", "M2 8.82a15 15 0 0 1 20 0", "M5 12.86a10 10 0 0 1 14 0", "M8.5 16.43a5 5 0 0 1 7 0"),
  data: P("M2 20h.01", "M7 20v-4", "M12 20v-8", "M17 20V8", "M22 4v16"),
  bluetooth: P("m7 7 10 10-5 5V2l5 5L7 17"),
  plane: P("M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"),
  pin: P("M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0", '<circle cx="12" cy="10" r="3"/>'),
  nfc: P("M6 8.32a7.43 7.43 0 0 1 0 7.36", "M9.46 6.21a11.76 11.76 0 0 1 0 11.58", "M12.91 4.1a15.91 15.91 0 0 1 .01 15.8", "M16.37 2a20.16 20.16 0 0 1 0 20"),
  moon: P("M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"),
  rotate: P("M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"),
  sunAuto: P('<circle cx="12" cy="12" r="4"/>', "M12 2v2", "M12 20v2", "m4.93 4.93 1.41 1.41", "m17.66 17.66 1.41 1.41", "M2 12h2", "M20 12h2", "m6.34 17.66-1.41 1.41", "m19.07 4.93-1.41 1.41"),
  sparkles: P("M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"),
  touch: P('<circle cx="12" cy="12" r="3"/>', '<circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/>'),
  pointer: P("M12.586 12.586 19 19", "M3.688 3.037a.497.497 0 0 0-.651.651l6.5 15.999a.501.501 0 0 0 .947-.062l1.569-6.083a2 2 0 0 1 1.448-1.479l6.124-1.579a.5.5 0 0 0 .063-.947z"),
  sunset: P("M12 10V2", "m4.93 10.93 1.41 1.41", "M2 18h2", "M20 18h2", "m19.07 10.93-1.41 1.41", "M22 22H2", "m16 6-4 4-4-4", "M16 18a4 4 0 0 0-8 0"),
  bellOff: P("M10.268 21a2 2 0 0 0 3.464 0", "M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742", "m2 2 20 20", "M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"),
  battery: P('<rect width="16" height="10" x="2" y="7" rx="2" ry="2"/>', '<line x1="22" x2="22" y1="11" y2="13"/>', '<line x1="6" x2="6" y1="11" y2="13"/>'),
  coffee: P("M10 2v2", "M14 2v2", "M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1", "M6 2v2"),
  bell: P("M10.268 21a2 2 0 0 0 3.464 0", "M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"),
  vibrate: P("m2 8 2 2-2 2 2 2-2 2", "m22 8-2 2 2 2-2 2 2 2", '<rect width="8" height="14" x="8" y="5" rx="1"/>'),
  music: P("M9 18V5l12-2v13", '<circle cx="6" cy="18" r="3"/>', '<circle cx="18" cy="16" r="3"/>'),
  ring: P("M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"),
  alarm: P('<circle cx="12" cy="13" r="8"/>', "M12 9v4l2 2", "M5 3 2 6", "m22 6-3-3", "M6.38 18.7 4 21", "M17.64 18.67 20 21"),
  call: P("M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"),
  prev: P("M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z", "M3 20V4"),
  playPause: P("M8 5v14", "M4 5l6 7-6 7", "M16 5v14", "M20 5v14"),
  next: P("M21 4v16", "M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z"),
  volDown: P("M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z", "M16 9a5 5 0 0 1 0 6"),
  volUp: P("M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z", "M16 9a5 5 0 0 1 0 6", "M19.364 18.364a9 9 0 0 0 0-12.728"),
  mute: P("M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z", "m22 9-6 6", "m16 9 6 6"),
  back: P("m15 18-6-6 6-6"),
  home: P('<circle cx="12" cy="12" r="8"/>'),
  recents: P('<rect width="14" height="14" x="5" y="5" rx="2"/>'),
  shade: P('<rect width="18" height="18" x="3" y="3" rx="2"/>', "M3 9h18", "m9 15 3 3 3-3"),
  qs: P('<rect width="7" height="7" x="3" y="3" rx="1"/>', '<rect width="7" height="7" x="14" y="3" rx="1"/>', '<rect width="7" height="7" x="14" y="14" rx="1"/>', '<rect width="7" height="7" x="3" y="14" rx="1"/>'),
  collapse: P('<rect width="18" height="18" x="3" y="3" rx="2"/>', "M3 9h18", "m15 16-3-3-3 3"),
  camera: P("M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z", '<circle cx="12" cy="13" r="3"/>'),
  sun: P('<circle cx="12" cy="12" r="4"/>', "M12 2v2", "M12 20v2", "m4.93 4.93 1.41 1.41", "m17.66 17.66 1.41 1.41", "M2 12h2", "M20 12h2", "m6.34 17.66-1.41 1.41", "m19.07 4.93-1.41 1.41"),
  lock: P('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/>', "M7 11V7a5 5 0 0 1 10 0v4"),
  restart: P("M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"),
  lifebuoy: P('<circle cx="12" cy="12" r="10"/>', "m4.93 4.93 4.24 4.24", "m14.83 9.17 4.24-4.24", "m14.83 14.83 4.24 4.24", "m9.17 14.83-4.24 4.24", '<circle cx="12" cy="12" r="4"/>'),
  chip: P('<rect width="16" height="16" x="4" y="4" rx="2"/>', '<rect width="6" height="6" x="9" y="9" rx="1"/>', "M15 2v2", "M15 20v2", "M2 15h2", "M2 9h2", "M20 15h2", "M20 9h2", "M9 2v2", "M9 20v2"),
  power: P("M12 2v10", "M18.4 6.6a9 9 0 1 1-12.77.04"),
  refresh: P("M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", "M8 16H3v5"),
  check: P("M20 6 9 17l-5-5"),
  undo: P("M3 7v6h6", "M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"),
  settings: P("M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915", '<circle cx="12" cy="12" r="3"/>'),
  apps: P('<rect width="7" height="7" x="3" y="3" rx="1"/>', '<rect width="7" height="7" x="3" y="14" rx="1"/>', "M14 4h7", "M14 9h7", "M14 15h7", "M14 20h7"),
  storage: P('<line x1="22" x2="2" y1="12" y2="12"/>', "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"),
  display: P('<rect width="20" height="14" x="2" y="3" rx="2"/>', '<line x1="8" x2="16" y1="21" y2="21"/>', '<line x1="12" x2="12" y1="17" y2="21"/>'),
  code: P("m16 18 6-6-6-6", "m8 6-6 6 6 6"),
  sound: P("M2 10v3", "M6 6v11", "M10 3v18", "M14 8v7", "M18 5v13", "M22 10v3"),
};
const svgOf = (name) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICONS[name] || "";
  return s;
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const truthy = (v) => v !== "" && v !== "0" && v !== "0.0" && v !== "null";

export function initControls(ctx) {
  const { $, el, sh, shQuote, toast, showError, clearError, getAdb, confirmDialog, show: showPage } = ctx;
  const root = $("controlsRoot");
  const getSetting = async (ns, key) => (await sh(`settings get ${ns} ${key}`)).trim();
  const putSetting = (ns, key, v) => sh(`settings put ${ns} ${key} ${shQuote(String(v))}`);
  const key = (k) => sh(`input keyevent ${k}`);
  const { iconBtn, group } = iconButtons({ el, onError: showError });

  // ---------- quick settings: each tile reads its state and sets it ----------
  // `cmd ... || svc ...` falls back for older Android.
  const TILES = [
    { label: "Wi‑Fi", icon: "wifi",
      read: async () => {
        const s = await sh("cmd wifi status 2>/dev/null").catch(() => "");
        const m = s.match(/Wifi is (enabled|disabled)/i);
        return m ? m[1].toLowerCase() === "enabled" : ["1", "2"].includes(await getSetting("global", "wifi_on"));
      },
      set: (on) => sh(`cmd wifi set-wifi-enabled ${on ? "enabled" : "disabled"} || svc wifi ${on ? "enable" : "disable"}`) },
    { label: "Mobile data", icon: "data", read: async () => (await getSetting("global", "mobile_data")) === "1", set: (on) => sh(`svc data ${on ? "enable" : "disable"}`) },
    { label: "Bluetooth", icon: "bluetooth", read: async () => (await getSetting("global", "bluetooth_on")) === "1",
      set: (on) => sh(`cmd bluetooth_manager ${on ? "enable" : "disable"} || svc bluetooth ${on ? "enable" : "disable"}`) },
    { label: "Airplane mode", icon: "plane", read: async () => (await getSetting("global", "airplane_mode_on")) === "1",
      set: (on) => sh(`cmd connectivity airplane-mode ${on ? "enable" : "disable"}`) },
    { label: "Location", icon: "pin", read: async () => truthy(await getSetting("secure", "location_mode")), set: (on) => sh(`cmd location set-location-enabled ${on}`) },
    { label: "NFC", icon: "nfc",
      read: async () => {
        const out = await sh("dumpsys nfc 2>/dev/null | grep -m1 -i 'mState='");
        const m = out.match(/mState=(\w+)/i);
        if (!m) throw new Error("no NFC");
        return /on/i.test(m[1]);
      },
      set: (on) => sh(`svc nfc ${on ? "enable" : "disable"}`) },
    { label: "Dark theme", icon: "moon", read: async () => /yes/i.test(await sh("cmd uimode night")), set: (on) => sh(`cmd uimode night ${on ? "yes" : "no"}`) },
    { label: "Night light", icon: "sunset", sub: "Warmer colours in the evening",
      read: async () => (await getSetting("secure", "night_display_activated")) === "1",
      set: (on) => putSetting("secure", "night_display_activated", on ? 1 : 0) },
    { label: "Auto-rotate", icon: "rotate", read: async () => (await getSetting("system", "accelerometer_rotation")) === "1",
      set: (on) => putSetting("system", "accelerometer_rotation", on ? 1 : 0) },
    { label: "Auto brightness", icon: "sunAuto", read: async () => (await getSetting("system", "screen_brightness_mode")) === "1",
      set: (on) => putSetting("system", "screen_brightness_mode", on ? 1 : 0), after: () => refresh() },
    { label: "Do Not Disturb", icon: "bellOff", read: async () => truthy(await getSetting("global", "zen_mode")),
      set: (on) => sh(`cmd notification set_dnd ${on ? "on" : "off"}`), after: () => refreshRinger() },
    { label: "Battery saver", icon: "battery", read: async () => (await getSetting("global", "low_power")) === "1",
      set: (on) => sh(`cmd power set-mode ${on ? 1 : 0} 2>/dev/null || settings put global low_power ${on ? 1 : 0}`) },
    { label: "Animations", icon: "sparkles", sub: "Off makes the phone feel snappier",
      read: async () => truthy(await getSetting("global", "window_animation_scale")),
      set: (on) => Promise.all(["window_animation_scale", "transition_animation_scale", "animator_duration_scale"].map((k) => putSetting("global", k, on ? 1 : 0))) },
    { label: "Stay awake", icon: "coffee", sub: "Screen stays on while charging",
      read: async () => truthy(await getSetting("global", "stay_on_while_plugged_in")), set: (on) => sh(`svc power stayon ${on ? "true" : "false"}`) },
    { label: "Show taps", icon: "touch", sub: "A dot where you touch", read: async () => (await getSetting("system", "show_touches")) === "1",
      set: (on) => putSetting("system", "show_touches", on ? 1 : 0) },
    { label: "Pointer location", icon: "pointer", sub: "Touch coordinates on screen", read: async () => (await getSetting("system", "pointer_location")) === "1",
      set: (on) => putSetting("system", "pointer_location", on ? 1 : 0) },
  ];

  const tiles = [];
  function tile(t, into = tiles) {
    const state = el("span", { className: "qs-state", textContent: "…" });
    const b = el("button", { type: "button", className: "qs-tile" }, el("span", { className: "qs-ic" }, svgOf(t.icon)), el("span", { className: "qs-text" }, el("b", { textContent: t.label }), state));
    b.setAttribute("aria-pressed", "false");
    tipFor(b, t.sub ? `${t.label}: ${t.sub}` : t.label);
    const show = (on) => {
      b.dataset.on = on === null ? "" : String(on);
      b.classList.toggle("on", on === true);
      b.setAttribute("aria-pressed", String(on === true));
      state.textContent = on === null ? "Not on this phone" : on ? "On" : "Off";
      b.disabled = on === null;
    };
    b.onclick = async () => {
      const want = b.dataset.on !== "true";
      b.classList.add("busy"); state.textContent = want ? "Turning on…" : "Turning off…";
      try {
        const out = await t.set(want);
        // Radios and some settings change a moment later: look again a few times.
        let actual;
        for (let i = 0; i < 5; i++) { await wait(i ? 600 : 250); actual = await t.read(); if (actual === want) break; }
        show(actual);
        if (actual !== want) {
          const detail = typeof out === "string" && out.trim() ? ` The phone said: ${out.trim().split("\n")[0]}` : "";
          showError(`${t.label} didn't change.${detail} Some phones (Xiaomi, for one) need "USB debugging (Security settings)" turned on in Developer options.`);
        } else { clearError(); toast(`${t.label} ${want ? "on" : "off"}`); }
        t.after?.();
      } catch (e) { showError(e); refreshTile(t, show); }
      finally { b.classList.remove("busy"); }
    };
    into.push([t, show]);
    return b;
  }
  const refreshTile = (t, show) => t.read().then(show, () => show(null));

  // ---------- sound ----------
  const STREAMS = [[3, "Media", "music"], [2, "Ring", "ring"], [5, "Notifications", "bell"], [4, "Alarm", "alarm"], [0, "Calls", "call"]];
  const sliders = new Map(); // stream -> { input, row, val }
  function volumeRow([stream, label, ic]) {
    const input = el("input", { type: "range", min: 0, max: 15, step: 1 });
    input.setAttribute("aria-label", `${label} volume`);
    const val = el("span", { className: "vol-v" });
    input.oninput = () => { val.textContent = input.value; };
    input.onchange = () => sh(`cmd media_session volume --stream ${stream} --set ${Number(input.value)}`).then(() => refreshVolume(stream)).catch(showError);
    const row = el("div", { className: "vol-row" }, el("span", { className: "vol-ic" }, svgOf(ic)), el("span", { className: "vol-k", textContent: label }), input, val);
    sliders.set(stream, { input, row, val });
    return row;
  }
  async function refreshVolume(stream) {
    const s = sliders.get(stream);
    try {
      const out = await sh(`cmd media_session volume --stream ${stream} --get`);
      const m = out.match(/volume is (\d+) in range \[(\d+)\.\.(\d+)\]/);
      s.row.hidden = !m;
      if (m) { s.input.min = m[2]; s.input.max = m[3]; s.input.value = m[1]; s.val.textContent = m[1]; }
    } catch { s.row.hidden = true; }
  }
  // Ringer mode: Sound, Vibrate, Silent (mode_ringer 2, 1, 0).
  const RINGER = [["NORMAL", "Sound", "bell", "2"], ["VIBRATE", "Vibrate", "vibrate", "1"], ["SILENT", "Silent", "bellOff", "0"]];
  let lastRing = 0; // the ring volume before Vibrate, to go back to
  const ringer = el("div", { className: "seg ring-seg", role: "radiogroup" });
  ringer.setAttribute("aria-label", "Ringer mode");
  for (const [mode, label, ic, v] of RINGER) {
    const b = el("button", { type: "button", role: "radio" }, svgOf(ic), el("span", { textContent: label }));
    b.dataset.v = v;
    b.onclick = async () => {
      try {
        const out = await sh(`cmd audio set-ringer-mode ${mode} 2>&1`);
        // Android 12 and older have no "cmd audio": the ring volume does it instead (0 is vibrate).
        if (/No shell command|Unknown command/i.test(out)) {
          if (mode === "SILENT") throw new Error("Android 12 and older don't let a computer switch the ringer to silent. Use the Do Not Disturb tile, or the phone's volume buttons.");
          const got = (await sh("cmd media_session volume --stream 2 --get")).match(/volume is (\d+) in range \[(\d+)\.\.(\d+)\]/);
          const nowVol = Number(got?.[1] ?? 0), max = Number(got?.[3] ?? 7);
          if (mode === "VIBRATE" && nowVol > 0) lastRing = nowVol;
          const to = mode === "VIBRATE" ? 0 : nowVol > 0 ? nowVol : lastRing || Math.ceil(max / 2);
          await sh(`cmd media_session volume --stream 2 --set ${to}`);
        }
        // The phone reports the new mode a moment later: look a few times.
        let now = "";
        for (let i = 0; i < 7; i++) { await wait(300); now = (await getSetting("global", "mode_ringer")).trim(); if (now === v) break; }
        if (now !== v) throw new Error(mode === "VIBRATE" && now === "0" ? "This phone can't vibrate, so it went silent instead." : "This phone didn't let adb change the ringer mode. Use its volume buttons, or the Do Not Disturb tile.");
        toast(`Ringer: ${label}`);
      } catch (e) { showError(e); }
      refreshRinger();
    };
    ringer.append(b);
  }
  async function refreshRinger() {
    const v = await getSetting("global", "mode_ringer").catch(() => "");
    for (const b of ringer.children) { const on = b.dataset.v === v; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }
    refreshVolume(2).catch(() => {}); refreshVolume(5).catch(() => {});
  }
  const mediaKeys = group(
    iconBtn("", "Previous track", () => key("KEYCODE_MEDIA_PREVIOUS")),
    iconBtn("", "Play or pause what's playing on the phone", () => key("KEYCODE_MEDIA_PLAY_PAUSE")),
    iconBtn("", "Next track", () => key("KEYCODE_MEDIA_NEXT")),
    iconBtn("", "Volume down", () => key("KEYCODE_VOLUME_DOWN").then(() => wait(250)).then(refreshAllVolumes)),
    iconBtn("", "Volume up", () => key("KEYCODE_VOLUME_UP").then(() => wait(250)).then(refreshAllVolumes)),
    iconBtn("", "Mute: the phone's speaker", () => key("KEYCODE_VOLUME_MUTE").then(() => wait(250)).then(refreshAllVolumes)));
  ["prev", "playPause", "next", "volDown", "volUp", "mute"].forEach((n, i) => mediaKeys.children[i].replaceChildren(svgOf(n)));
  const refreshAllVolumes = () => Promise.all(STREAMS.map(([s]) => refreshVolume(s)));

  // ---------- display ----------
  const TIMEOUTS = [[15e3, "15 seconds"], [30e3, "30 seconds"], [60e3, "1 minute"], [120e3, "2 minutes"], [300e3, "5 minutes"], [600e3, "10 minutes"], [1800e3, "30 minutes"]];
  const FONT_SCALES = [["0.85", "Small"], ["1.0", "Default"], ["1.15", "Large"], ["1.3", "Largest"]];
  const bright = el("input", { type: "range", min: 1, max: 255 });
  bright.setAttribute("aria-label", "Brightness");
  bright.addEventListener("change", async () => {
    try { await putSetting("system", "screen_brightness_mode", 0); await putSetting("system", "screen_brightness", bright.value); refresh(); }
    catch (e) { showError(e); }
  });
  const timeout = el("select");
  for (const [ms, label] of TIMEOUTS) timeout.append(el("option", { value: ms, textContent: label }));
  timeout.setAttribute("aria-label", "Screen timeout");
  timeout.addEventListener("change", () => putSetting("system", "screen_off_timeout", timeout.value).then(() => toast("Screen timeout updated")).catch(showError));
  const font = el("select");
  for (const [v, label] of FONT_SCALES) font.append(el("option", { value: v, textContent: label }));
  font.setAttribute("aria-label", "Font size");
  font.addEventListener("change", () => putSetting("system", "font_scale", font.value).then(() => toast("Font size updated")).catch(showError));
  const sizeIn = el("input", { type: "text", placeholder: "1080x2400", size: 10 });
  sizeIn.setAttribute("aria-label", "Resolution");
  const dpiIn = el("input", { type: "number", placeholder: "420", min: 120, max: 960, style: "width:84px" });
  dpiIn.setAttribute("aria-label", "Density (dpi)");
  const displayInfo = el("div", { className: "sub" });
  const applyBtn = iconBtn("", "Apply: the new resolution and density", async () => {
    if (sizeIn.value.trim()) {
      if (!/^\d{3,5}x\d{3,5}$/.test(sizeIn.value.trim())) throw new Error("Resolution must look like 1080x2400");
      await sh(`wm size ${sizeIn.value.trim()}`);
    }
    if (dpiIn.value) await sh(`wm density ${Math.round(Number(dpiIn.value))}`);
    toast("Display size updated"); await refresh();
  });
  const resetBtn = iconBtn("", "Reset: back to the phone's own resolution and density", async () => {
    await sh("wm size reset"); await sh("wm density reset"); toast("Display size reset"); await refresh();
  });
  applyBtn.replaceChildren(svgOf("check")); resetBtn.replaceChildren(svgOf("undo"));
  const row = (label, sub, control) => el("div", { className: "ctl" }, el("div", {}, el("div", { textContent: label }), sub ? el("div", { className: "sub", textContent: sub }) : ""), control);

  // ---------- buttons, panels, settings pages and power: tiles with an icon and a short name ----------
  const action = (ic, label, tip, fn, cls = "") => {
    const b = el("button", { type: "button", className: "act-tile" + (cls ? " " + cls : "") }, svgOf(ic), el("span", { textContent: label }));
    tipFor(b, tip);
    b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { showError(e); } finally { if (b.isConnected) b.disabled = false; } };
    return b;
  };
  const sure = (fn, q) => async () => { if (await confirmDialog({ danger: true, ...q })) await fn(); };
  const settingsPage = (ic, label, intent) => action(ic, label, `${label}: opens it on the phone`, async () => {
    const out = await sh(`am start -a ${intent} 2>&1`);
    if (/Error|Exception/.test(out)) throw new Error(`The phone couldn't open ${label}: ${out.trim().split("\n").pop()}`);
    toast(`Opened ${label} on the phone`);
  });
  const power = (fn) => fn(getAdb());

  // ---------- the page ----------
  const card = (title, sub, ...kids) => el("div", { className: "card" }, el("div", { className: "ctl-head" }, el("h2", { textContent: title }), sub || ""), ...kids);
  const refreshBtn = iconBtn("", "Reload: read every setting from the phone again", () => refresh(), { cls: "fx-ib" });
  refreshBtn.replaceChildren(svgOf("refresh"));
  root.replaceChildren(
    el("div", { className: "toolbar ctl-bar" }, el("span", { className: "muted", textContent: "Changes apply to the phone immediately." }), refreshBtn),
    card("Quick settings", el("span", { className: "muted small", textContent: "Click a tile to switch it" }), el("div", { className: "qs-grid" }, ...TILES.map((t) => tile(t)))),
    el("div", { className: "ctl-cols" },
      card("Sound", mediaKeys, el("div", { className: "ring-row" }, ringer), el("div", { className: "vol-list" }, ...STREAMS.map(volumeRow))),
      card("Display", null,
        el("div", { className: "vol-row" }, el("span", { className: "vol-ic" }, svgOf("sun")), el("span", { className: "vol-k", textContent: "Brightness" }), bright, el("span")),
        el("div", { className: "ctl-grid", style: "margin-top:12px" }, row("Screen timeout", "", timeout), row("Font size", "", font)),
        el("div", { className: "ctl-sub" }, el("b", { textContent: "Resolution & density" }), displayInfo,
          el("div", { className: "toolbar", style: "margin:10px 0 0" }, sizeIn, dpiIn, group(applyBtn, resetBtn))))),
    card("Buttons and panels", el("span", { className: "muted small", textContent: "Pressed on the phone" }), el("div", { className: "act-grid" },
      action("back", "Back", "Back", () => key("KEYCODE_BACK")),
      action("home", "Home", "Home", () => key("KEYCODE_HOME")),
      action("recents", "Recents", "Recent apps", () => key("KEYCODE_APP_SWITCH")),
      action("shade", "Notifications", "Notifications: pulls down the notification shade", () => sh("cmd statusbar expand-notifications")),
      action("qs", "Quick settings", "Quick settings: pulls down the quick settings panel", () => sh("cmd statusbar expand-settings")),
      action("collapse", "Close panels", "Close panels: pushes the shade back up", () => sh("cmd statusbar collapse")),
      action("camera", "Screenshot", "Screenshot: taken and saved on the phone, like its own buttons do", () => key("KEYCODE_SYSRQ").then(() => toast("Screenshot taken on the phone"))),
      action("sun", "Wake", "Wake: turns the screen on", () => key("KEYCODE_WAKEUP")),
      action("lock", "Lock", "Lock: turns the screen off", () => key("KEYCODE_SLEEP")))),
    card("Open on the phone", el("span", { className: "muted small", textContent: "Settings pages, opened on the phone's screen" }), el("div", { className: "act-grid" },
      settingsPage("settings", "Settings", "android.settings.SETTINGS"),
      settingsPage("wifi", "Wi‑Fi", "android.settings.WIFI_SETTINGS"),
      settingsPage("bluetooth", "Bluetooth", "android.settings.BLUETOOTH_SETTINGS"),
      settingsPage("display", "Display", "android.settings.DISPLAY_SETTINGS"),
      settingsPage("sound", "Sound", "android.settings.SOUND_SETTINGS"),
      settingsPage("battery", "Battery", "android.intent.action.POWER_USAGE_SUMMARY"),
      settingsPage("storage", "Storage", "android.settings.INTERNAL_STORAGE_SETTINGS"),
      settingsPage("apps", "Apps", "android.settings.MANAGE_APPLICATIONS_SETTINGS"),
      settingsPage("pin", "Location", "android.settings.LOCATION_SOURCE_SETTINGS"),
      settingsPage("code", "Developer options", "android.settings.APPLICATION_DEVELOPMENT_SETTINGS"))),
    card("Power", el("span", { className: "muted small", textContent: "Each asks first" }), el("div", { className: "act-grid" },
      action("restart", "Restart", "Restart: the connection drops while the phone restarts",
        sure(() => power((a) => a.power.reboot()), { title: "Restart the phone?", body: "The connection drops while it restarts. Anything unsaved in apps on the phone may be lost.", confirm: "Restart" }), "warn"),
      action("lifebuoy", "Recovery", "Recovery: restart into the recovery menu",
        sure(() => power((a) => a.power.recovery()), { title: "Restart into recovery?", body: "The phone restarts into its recovery menu, which you use with the volume and power buttons. Choose “Reboot system now” there to come back.", confirm: "Restart into recovery" }), "warn"),
      action("chip", "Bootloader", "Bootloader: restart into fastboot",
        sure(() => power((a) => a.power.bootloader()), { title: "Restart into the bootloader?", body: "The phone restarts into its bootloader (fastboot) screen. Android doesn't run there; restart it from that screen to come back.", confirm: "Restart into bootloader" }), "warn"),
      action("power", "Power off", "Power off: turn it back on with its power button",
        sure(() => power((a) => a.power.powerOff()), { title: "Turn the phone off?", body: "The connection ends. Turn it back on with its power button.", confirm: "Power off" }), "danger"))),
  );

  async function refresh() {
    if (!getAdb()) return;
    await Promise.all([
      ...tiles.map(([t, show]) => refreshTile(t, show)),
      refreshAllVolumes(), refreshRinger().catch(() => {}),
      (async () => { const v = Number(await getSetting("system", "screen_brightness")); if (isFinite(v)) { bright.max = Math.max(255, v); bright.value = v; } })().catch(() => {}),
      (async () => {
        const v = await getSetting("system", "screen_off_timeout");
        if (![...timeout.options].some((o) => o.value === v) && /^\d+$/.test(v)) {
          const ms = Number(v), label = ms >= 2147483647 ? "Never" : ms >= 3600e3 ? `${Math.round(ms / 3600e3)} hours` : ms >= 60e3 ? `${Math.round(ms / 60e3)} minutes` : `${Math.round(ms / 1000)} seconds`;
          timeout.append(el("option", { value: v, textContent: label }));
        }
        timeout.value = v;
      })().catch(() => {}),
      (async () => {
        const v = Number(await getSetting("system", "font_scale")) || 1;
        font.value = FONT_SCALES.reduce((a, b) => (Math.abs(b[0] - v) < Math.abs(a[0] - v) ? b : a))[0];
      })().catch(() => {}),
      (async () => {
        const [size, density] = await Promise.all([sh("wm size"), sh("wm density")]);
        const ps = size.match(/Physical size:\s*(\S+)/)?.[1], os = size.match(/Override size:\s*(\S+)/)?.[1];
        const pd = density.match(/Physical density:\s*(\d+)/)?.[1], od = density.match(/Override density:\s*(\d+)/)?.[1];
        displayInfo.textContent = `Physical: ${ps ?? "?"} @ ${pd ?? "?"} dpi` + (os || od ? ` · Now: ${os ?? ps} @ ${od ?? pd} dpi` : " · Not changed");
        sizeIn.placeholder = os ?? ps ?? "1080x2400"; dpiIn.placeholder = od ?? pd ?? "420";
      })().catch(() => {}),
    ]);
  }
  // ---------- quick actions: the panel under the lightning button at the top of every page ----------
  const QUICK = ["Wi‑Fi", "Mobile data", "Bluetooth", "Airplane mode", "Do Not Disturb", "Dark theme", "Auto-rotate", "Location"];
  const quickTiles = [];
  let quick = null;
  function buildQuick() {
    const qBright = el("input", { type: "range", min: 1, max: 255 });
    qBright.setAttribute("aria-label", "Brightness");
    qBright.onchange = async () => {
      try { await putSetting("system", "screen_brightness_mode", 0); await putSetting("system", "screen_brightness", qBright.value); refreshQuick(); }
      catch (e) { showError(e); }
    };
    const qVol = el("input", { type: "range", min: 0, max: 15 });
    qVol.setAttribute("aria-label", "Media volume");
    qVol.onchange = () => sh(`cmd media_session volume --stream 3 --set ${Number(qVol.value)}`).catch(showError);
    const slider = (ic, input, label) => el("label", { className: "qa-sl" }, el("span", { className: "vol-ic" }, svgOf(ic)), el("span", { className: "qa-sl-k", textContent: label }), input);
    const keys = group(
      iconBtn("", "Previous track", () => key("KEYCODE_MEDIA_PREVIOUS")),
      iconBtn("", "Play or pause what's playing on the phone", () => key("KEYCODE_MEDIA_PLAY_PAUSE")),
      iconBtn("", "Next track", () => key("KEYCODE_MEDIA_NEXT")),
      iconBtn("", "Volume down", () => key("KEYCODE_VOLUME_DOWN").then(() => wait(250)).then(refreshQuick)),
      iconBtn("", "Volume up", () => key("KEYCODE_VOLUME_UP").then(() => wait(250)).then(refreshQuick)));
    ["prev", "playPause", "next", "volDown", "volUp"].forEach((n, i) => keys.children[i].replaceChildren(svgOf(n)));
    const go = (page) => () => { close(); showPage(page); };
    const small = (ic, label, tip, fn) => { const b = action(ic, label, tip, fn); b.classList.add("qa-act"); return b; };
    const link = el("button", { type: "button", className: "btn sm", textContent: "All controls" });
    link.onclick = go("controls");
    const root = el("div", { className: "qa" },
      el("div", { className: "qa-head" }, el("h2", { textContent: "Quick actions" }), link),
      el("div", { className: "qa-tiles" }, ...QUICK.map((label) => tile(TILES.find((t) => t.label === label), quickTiles))),
      el("div", { className: "qa-sliders" }, slider("sun", qBright, "Brightness"), slider("music", qVol, "Media")),
      el("div", { className: "qa-keys" }, el("span", { className: "muted small", textContent: "Media on the phone" }), keys),
      el("div", { className: "qa-acts" },
        small("home", "Home", "Home", () => key("KEYCODE_HOME")),
        small("back", "Back", "Back", () => key("KEYCODE_BACK")),
        small("recents", "Recents", "Recent apps", () => key("KEYCODE_APP_SWITCH")),
        small("shade", "Notifications", "Notifications: pulls down the shade on the phone", () => sh("cmd statusbar expand-notifications")),
        small("camera", "Screenshot", "Screenshot: taken and saved on the phone", () => key("KEYCODE_SYSRQ").then(() => toast("Screenshot taken on the phone"))),
        small("lock", "Lock", "Lock: turns the screen off", () => key("KEYCODE_SLEEP")),
        small("sun", "Wake", "Wake: turns the screen on", () => key("KEYCODE_WAKEUP")),
        small("display", "Mirror", "Mirror: the phone's screen on this computer", go("mirror"))));
    root.querySelectorAll(".qs-tile").forEach((b) => b.classList.add("qa-tile"));
    async function refreshQuick() {
      if (!getAdb()) return;
      await Promise.all([
        ...quickTiles.map(([t, show]) => refreshTile(t, show)),
        (async () => { const v = Number(await getSetting("system", "screen_brightness")); if (isFinite(v)) { qBright.max = Math.max(255, v); qBright.value = v; } })().catch(() => {}),
        (async () => {
          const m = (await sh("cmd media_session volume --stream 3 --get")).match(/volume is (\d+) in range \[(\d+)\.\.(\d+)\]/);
          if (m) { qVol.min = m[2]; qVol.max = m[3]; qVol.value = m[1]; }
        })().catch(() => {}),
      ]);
    }
    return { root, refresh: refreshQuick };
  }
  let qBtn = null, qPanel = null;
  function place() {
    const r = qBtn.getBoundingClientRect(), z = document.documentElement.currentCSSZoom || 1;
    qPanel.style.top = `${Math.round(r.bottom / z + 10)}px`;
    qPanel.style.right = `${Math.max(16, Math.round((innerWidth * z - r.right) / z))}px`;
  }
  function open() {
    if (!getAdb()) return;
    quick ??= buildQuick();
    if (!qPanel.firstChild) qPanel.append(quick.root);
    qPanel.hidden = false; qBtn.setAttribute("aria-expanded", "true");
    place();
    quick.refresh().catch(() => {});
  }
  function close() { if (!qPanel || qPanel.hidden) return; qPanel.hidden = true; qBtn.setAttribute("aria-expanded", "false"); }
  /** Wires the lightning button and its panel (both in index.html). */
  function bindQuick(btn, panel) {
    qBtn = btn; qPanel = panel;
    btn.addEventListener("click", (e) => { e.stopPropagation(); qPanel.hidden ? open() : close(); });
    panel.addEventListener("click", (e) => e.stopPropagation());
    addEventListener("click", close);
    addEventListener("keydown", (e) => { if (e.key === "Escape" && !qPanel.hidden) { close(); qBtn.focus(); } });
    addEventListener("resize", () => { if (!qPanel.hidden) place(); });
  }

  return { load: () => refresh(), bindQuick, closeQuick: close };
}
