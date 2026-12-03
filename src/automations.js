// Automations page: rules of the form "when this happens, do these things".
// Triggers: a phone connects or disconnects; the battery reaches or falls to a level; free storage
// runs low; a time of day; a phone notification arrives; an app is installed or updated; the phone
// joins a Wi‑Fi network. Actions: tell me, alert me loudly, copy new photos, back up, sync folders,
// Do Not Disturb, open an app, check an app's permissions, the phone RAM manager, a shell command.
// Rules are kept in localStorage on this computer and run while Andromon is open. While a phone is
// connected and a rule needs it, battery, storage, Wi‑Fi and the app list are read once a minute.
// A level rule fires when the level crosses its mark, then waits until the level has moved back a
// little before it can fire again. A time rule is checked every 20 seconds and runs once that day.
// The page has four tabs: Rules, Diagram (the rules drawn as a flow), Ideas and Activity. Row actions are icon buttons (./iconbtn.js).

import { confirmDialog } from "./confirm.js";
import { iconButtons, pageTabs, tipFor } from "./iconbtn.js";
import { icon } from "./fileicons.js";

const KEY = "andromon.automations";
const LOG_KEY = "andromon.automationsLog";
const TAB_KEY = "andromon.automationsTab";
const LAST_KEY = "andromon.automationsLastRun"; // time rules: the day each one last ran
const LOG_MAX = 30;
const POLL_MS = 60_000;
const CLOCK_MS = 20_000;

// `phoneActions`: actions that need the phone may follow. `needsPhone`: "Run now" needs a phone.
// `fields`: what the rule asks for besides the trigger itself (see triggerFields()).
const TRIGGERS = {
  connect: { label: "A phone connects", phoneActions: true, needsPhone: true },
  disconnect: { label: "The phone disconnects", phoneActions: false, needsPhone: false },
  batteryFull: { label: "The battery reaches", unit: "% while charging", values: [80, 85, 90, 95, 100], def: 100, phoneActions: true, needsPhone: true },
  batteryLow: { label: "The battery falls to", unit: "%", values: [5, 10, 15, 20, 30], def: 15, phoneActions: true, needsPhone: true },
  storageLow: { label: "Free storage falls below", unit: "%", values: [5, 10, 15, 20], def: 10, phoneActions: true, needsPhone: true },
  schedule: { label: "At a time of day", phoneActions: true, needsPhone: false },
  notification: { label: "A phone notification arrives", phoneActions: true, needsPhone: true },
  appInstalled: { label: "An app is installed or updated", phoneActions: true, needsPhone: true },
  wifi: { label: "The phone joins a Wi‑Fi network", phoneActions: true, needsPhone: true },
};
const DAYS = { daily: "Every day", weekdays: "Monday to Friday", weekends: "Saturday and Sunday" };
const APP_EVENTS = { installed: "installed", updated: "updated", either: "installed or updated" };
// `phone`: the action needs the phone. `only`: it only makes sense after these triggers.
const ACTIONS = {
  notify: { label: "Tell me", phone: false, input: "text", placeholder: "Message (optional; {app}, {title}, {text}, {network} are filled in)" },
  alert: { label: "Alert me loudly", phone: false, input: "text", placeholder: "Message (optional; {app}, {title}, {text} are filled in)" },
  copyPhotos: { label: "Copy new photos to this computer", phone: true },
  backup: { label: "Back up the phone", phone: true },
  syncFolders: { label: "Sync folder pairs", phone: true },
  dnd: { label: "Do Not Disturb", phone: true, input: "onoff" },
  openApp: { label: "Open an app on the phone", phone: true, input: "app", placeholder: "Package, e.g. com.spotify.music" },
  permCheck: { label: "Check its permissions", phone: true, only: ["appInstalled"] },
  ramManager: { label: "Turn on the phone RAM manager", phone: true },
  shell: { label: "Run a shell command", phone: true, input: "text", placeholder: "e.g. settings put system screen_brightness 80" },
};
// One-click starting points, shown while there are few rules.
const IDEAS = [
  { title: "Battery full: tell me to unplug", rules: [{ trigger: { type: "batteryFull", value: 100 }, actions: [{ type: "notify", value: "The phone is fully charged. You can unplug it." }] }] },
  { title: "Back up every night at 2:00 while charging", rules: [{ trigger: { type: "schedule", time: "02:00", days: "daily", charging: true }, actions: [{ type: "backup" }] }] },
  { title: "Check new apps for risky permissions", rules: [{ trigger: { type: "appInstalled", event: "installed" }, actions: [{ type: "permCheck" }] }] },
  { title: "Copy new photos when the phone connects", rules: [{ trigger: { type: "connect" }, actions: [{ type: "copyPhotos" }] }] },
  { title: "A WhatsApp message: alert me loudly", rules: [{ trigger: { type: "notification", app: "com.whatsapp", contains: "" }, actions: [{ type: "alert", value: "" }] }] },
  { title: "Warn me when storage is low", rules: [{ trigger: { type: "storageLow", value: 10 }, actions: [{ type: "notify", value: "" }] }] },
  { title: "Do Not Disturb on when the phone connects", rules: [{ trigger: { type: "connect" }, actions: [{ type: "dnd", value: "on" }] }] },
];
const PKG = /^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// Runtime permissions worth naming after an install, and how to say them.
const RISKY = [
  [/^(ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION|ACCESS_BACKGROUND_LOCATION)$/, "location"],
  [/^CAMERA$/, "camera"], [/^RECORD_AUDIO$/, "microphone"],
  [/^(READ_SMS|SEND_SMS|RECEIVE_SMS)$/, "text messages"], [/^(READ_CONTACTS|WRITE_CONTACTS|GET_ACCOUNTS)$/, "contacts"],
  [/^(READ_CALL_LOG|WRITE_CALL_LOG|PROCESS_OUTGOING_CALLS)$/, "call log"], [/^(READ_PHONE_STATE|READ_PHONE_NUMBERS|CALL_PHONE|ANSWER_PHONE_CALLS)$/, "phone calls"],
  [/^(READ_CALENDAR|WRITE_CALENDAR)$/, "calendar"], [/^(BODY_SENSORS|BODY_SENSORS_BACKGROUND|ACTIVITY_RECOGNITION)$/, "body sensors and activity"],
  [/^(READ_MEDIA_IMAGES|READ_MEDIA_VIDEO|READ_MEDIA_AUDIO|READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE)$/, "photos, videos and files"],
  [/^(BLUETOOTH_SCAN|NEARBY_WIFI_DEVICES)$/, "nearby devices"],
];

export function initAutomations(ctx) {
  const { $, el, makeSwitch, toast, armedClick, sh, shQuote, getAdb, fmtDate } = ctx;
  const { iconBtn, group } = iconButtons({ el, onError: ctx.showError || ((e) => toast(String(e?.message || e))) });
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const uid = () => Math.random().toString(36).slice(2, 10);
  const str = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

  // ---------- the rules ----------
  const cleanTrigger = (raw) => {
    const t = TRIGGERS[raw?.type] ? raw.type : "connect", spec = TRIGGERS[t], out = { type: t };
    if (spec.values) out.value = spec.values.includes(Number(raw.value)) ? Number(raw.value) : spec.def;
    if (t === "schedule") { out.time = TIME.test(raw.time || "") ? raw.time : "08:00"; out.days = DAYS[raw.days] ? raw.days : "daily"; out.charging = !!raw.charging; }
    if (t === "notification") { out.app = PKG.test(raw.app || "") ? raw.app : ""; out.contains = str(raw.contains, 100).trim(); }
    if (t === "appInstalled") out.event = APP_EVENTS[raw.event] ? raw.event : "installed";
    if (t === "wifi") out.ssid = str(raw.ssid, 64).trim();
    return out;
  };
  const allowed = (a, t) => ACTIONS[a] && (TRIGGERS[t].phoneActions || !ACTIONS[a].phone) && (!ACTIONS[a].only || ACTIONS[a].only.includes(t));
  const clean = (r) => {
    const trigger = cleanTrigger(r?.trigger || {});
    const actions = (Array.isArray(r?.actions) ? r.actions : []).filter((a) => allowed(a?.type, trigger.type))
      .map((a) => ({ type: a.type, value: str(a.value, 500) }));
    return { id: typeof r?.id === "string" ? r.id : uid(), on: r?.on !== false, trigger, actions };
  };
  let rules = (lsGet(KEY, null) || []).map(clean);
  const save = () => lsSet(KEY, rules);

  // The old one-off switches (Settings › Phone link) become rules the first time this runs.
  if (lsGet(KEY, null) === null) {
    const moved = [];
    if (ctx.legacy?.photos?.on()) { moved.push({ trigger: { type: "connect" }, actions: [{ type: "copyPhotos" }] }); ctx.legacy.photos.off(); }
    if (ctx.legacy?.ram?.on()) { moved.push({ trigger: { type: "connect" }, actions: [{ type: "ramManager" }] }); ctx.legacy.ram.off(); }
    rules = moved.map(clean);
    save();
  }

  // ---------- describing a rule in words ----------
  const appName = (pkg) => ctx.appLabel?.(pkg) || pkg;
  const whenText = (t) => {
    const spec = TRIGGERS[t.type];
    switch (t.type) {
      case "schedule": return `${DAYS[t.days]} at ${t.time}${t.charging ? ", if the phone is charging" : ""}`;
      case "notification": return `When a notification arrives${t.app ? ` from ${appName(t.app)}` : ""}${t.contains ? ` containing “${t.contains}”` : ""}`;
      case "appInstalled": return `When an app is ${APP_EVENTS[t.event]}`;
      case "wifi": return t.ssid ? `When the phone joins “${t.ssid}”` : "When the phone joins any Wi‑Fi network";
      default: return `When ${spec.label.toLowerCase()}${spec.values ? ` ${t.value}${spec.unit}` : ""}`;
    }
  };
  const actionText = (a) => {
    if (a.type === "notify") return a.value ? `Tell me: “${a.value}”` : "Tell me";
    if (a.type === "alert") return a.value ? `Alert me loudly: “${a.value}”` : "Alert me loudly";
    if (a.type === "dnd") return `Turn Do Not Disturb ${a.value === "off" ? "off" : "on"}`;
    if (a.type === "openApp") return a.value ? `Open ${appName(a.value)}` : "Open an app (none chosen)";
    if (a.type === "shell") return a.value ? `Run “${a.value}”` : "Run a shell command (none written)";
    return ACTIONS[a.type].label;
  };
  const defaultMessage = (t, f) => ({
    connect: "A phone connected.",
    disconnect: "The phone disconnected.",
    batteryFull: `The battery is at ${f?.level ?? t.value}%. You can unplug the phone.`,
    batteryLow: `The battery is down to ${f?.level ?? t.value}%. Plug the phone in.`,
    storageLow: `Only ${f?.freePct ?? t.value}% of the phone's storage is free${f?.free ? ` (${ctx.fmtSize(f.free)})` : ""}.`,
    schedule: `It's ${t.time}.`,
    notification: f?.pkg ? `${appName(f.pkg)}: ${[f.title, f.text].filter(Boolean).join(" · ")}` : "A notification arrived.",
    appInstalled: f?.pkg ? `${appName(f.pkg)} was ${f.event}.` : "An app was installed.",
    wifi: f?.ssid ? `The phone joined “${f.ssid}”.` : "The phone joined a Wi‑Fi network.",
  }[t.type]);
  // {app}, {title}, {text}, {network}, {level} in a message, from what the trigger saw.
  const fill = (msg, f) => msg.replace(/\{(app|title|text|network|level)\}/g, (_, k) =>
    String({ app: f?.pkg ? appName(f.pkg) : "", title: f?.title || "", text: f?.text || "", network: f?.ssid || "", level: f?.level ?? "" }[k]));

  // Rules | Ideas | Activity: one at a time; the one used last is remembered.
  const tabs = pageTabs({ el, key: TAB_KEY, tabs: [["rules", "Rules"], ["diagram", "Diagram"], ["ideas", "Ideas"], ["activity", "Activity"]], onPick: () => render() });

  // ---------- the activity list ----------
  let log = lsGet(LOG_KEY, []);
  const addLog = (rule, ok, text) => {
    log = [{ time: Date.now(), when: whenText(rule.trigger), ok, text: String(text || "").slice(0, 300) }, ...log].slice(0, LOG_MAX);
    lsSet(LOG_KEY, log);
    if (!panel.hidden) renderLog();
  };

  // ---------- running a rule ----------
  function beep() {
    try {
      const ac = new AudioContext(), now = ac.currentTime;
      for (const [i, f] of [[0, 880], [0.25, 1175], [0.5, 880]]) {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = f; o.type = "sine"; o.connect(g); g.connect(ac.destination);
        g.gain.setValueAtTime(0.0001, now + i); g.gain.exponentialRampToValueAtTime(0.4, now + i + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + i + 0.22);
        o.start(now + i); o.stop(now + i + 0.24);
      }
      setTimeout(() => ac.close(), 1200);
    } catch {}
  }
  async function permissionsOf(pkg) {
    const out = await sh(`dumpsys package ${shQuote(pkg)}`);
    const granted = [...out.matchAll(/android\.permission\.([A-Z_]+): granted=true/g)].map((m) => m[1]);
    const said = [];
    for (const [re, word] of RISKY) if (granted.some((p) => re.test(p)) && !said.includes(word)) said.push(word);
    return said;
  }
  const busyRules = new Set();
  async function runAction(a, rule, f) {
    if (ACTIONS[a.type].phone && !getAdb()) throw new Error("no phone is connected");
    switch (a.type) {
      case "notify": {
        const text = fill(a.value, f) || defaultMessage(rule.trigger, f);
        toast(text);
        if (!document.hasFocus()) ctx.notify?.show({ id: `auto-${rule.id}`, title: "Andromon", body: text }).catch(() => {});
        return "Told you";
      }
      case "alert": {
        const text = fill(a.value, f) || defaultMessage(rule.trigger, f);
        toast(text); beep();
        ctx.notify?.show({ id: `auto-${rule.id}`, title: "Andromon", body: text, urgent: true }).catch(() => {});
        return "Told you";
      }
      case "copyPhotos": return (await ctx.run.copyPhotos()) || "Photo copy checked";
      case "backup": await ctx.run.backup(); return "Backup started (see the Backup page for its folder and parts)";
      case "syncFolders": return await ctx.run.syncFolders();
      case "dnd": await sh(`cmd notification set_dnd ${a.value === "off" ? "off" : "on"}`); return `Do Not Disturb ${a.value === "off" ? "off" : "on"}`;
      case "openApp": {
        if (!PKG.test(a.value || "")) throw new Error("no app chosen");
        // Ask Android for the app's launch screen, then start it (`monkey` doesn't bring it to the front everywhere).
        const comp = (await sh(`cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${shQuote(a.value)}`)).trim().split("\n").pop().trim();
        if (!/^[\w.]+\/[\w.$]+$/.test(comp)) throw new Error(`${appName(a.value)} isn't installed, or has no screen to open`);
        const out = await sh(`am start -n ${shQuote(comp)}`);
        if (/^Error|Exception/m.test(out)) throw new Error(`${appName(a.value)} couldn't be opened`);
        return `Opened ${appName(a.value)}`;
      }
      case "permCheck": {
        if (!f?.pkg) throw new Error("no app to check (this runs after an app is installed or updated)");
        const words = await permissionsOf(f.pkg);
        const text = words.length ? `${appName(f.pkg)} can use: ${words.join(", ")}. Review it on the Apps page, or in the phone's Settings.` : `${appName(f.pkg)} has no sensitive permissions.`;
        toast(text);
        if (words.length && !document.hasFocus()) ctx.notify?.show({ id: `auto-${rule.id}`, title: "Andromon", body: text }).catch(() => {});
        return words.length ? `Can use ${words.join(", ")}` : "Nothing sensitive";
      }
      case "ramManager": return await ctx.run.ramManager();
      case "shell": {
        if (!a.value?.trim()) throw new Error("no command written");
        const out = (await sh(a.value)).trim();
        return out ? `Output: ${out.split("\n").slice(0, 3).join(" ")}` : "Ran, no output";
      }
    }
    return "";
  }
  async function runRule(rule, f, { manual = false, note = "" } = {}) {
    if (busyRules.has(rule.id)) return;
    busyRules.add(rule.id);
    refresh();
    const done = [], failed = [];
    try {
      for (const a of rule.actions) {
        try { const r = await runAction(a, rule, f); done.push(`${actionText(a)}${r && r !== "Told you" ? ` (${r})` : ""}`); }
        catch (e) { failed.push(`${actionText(a)}: ${e?.message || e}`); }
      }
    } finally { busyRules.delete(rule.id); }
    const text = [...done, ...failed].join(" · ") || "Nothing to do";
    addLog(rule, !failed.length, (manual ? "Run by hand. " : "") + note + text);
    if (failed.length) toast(`Automation “${whenText(rule.trigger)}”: ${failed[0]}`);
    refresh();
  }
  const active = (type) => rules.filter((r) => r.on && r.trigger.type === type && r.actions.length);
  // One rule after another, so two rules never fight over the phone.
  const runList = (list, f) => list.reduce((p, r) => p.then(() => runRule(r, f)), Promise.resolve());
  const runAll = (type, f) => runList(active(type), f);

  // ---------- reading the phone ----------
  async function readFacts() {
    const [battery, df] = await Promise.all([sh("dumpsys battery").catch(() => ""), sh("df -k /data").catch(() => "")]);
    const level = Number(battery.match(/level:\s*(\d+)/)?.[1]);
    const status = Number(battery.match(/status:\s*(\d+)/)?.[1]);
    const plugged = /(AC|USB|Wireless|Dock) powered:\s*true/i.test(battery);
    const cols = df.trim().split("\n").pop()?.trim().split(/\s+/) || [];
    const total = Number(cols[1]) * 1024, free = Number(cols[3]) * 1024;
    return {
      level: Number.isFinite(level) ? level : null,
      charging: status === 2 || status === 5 || plugged,
      free: total ? free : null,
      freePct: total ? Math.round((free / total) * 100) : null,
    };
  }
  // The Wi‑Fi network the phone is on, or "" when it isn't on one.
  async function readSsid() {
    const st = await sh("cmd wifi status 2>/dev/null").catch(() => "");
    let ssid = st.match(/connected to "([^"]*)"/i)?.[1];
    if (ssid == null && !/disconnected|not connected|disabled/i.test(st)) {
      const info = await sh("dumpsys wifi | grep -m1 'mWifiInfo'").catch(() => "");
      ssid = info.match(/SSID: "?([^",]*)"?,/)?.[1];
    }
    return ssid && ssid !== "<unknown ssid>" ? ssid : "";
  }
  // Every app on the phone with its version number: Map(pkg → versionCode).
  async function readApps() {
    const out = await sh("pm list packages --user 0 --show-versioncode").catch(() => "");
    const map = new Map();
    for (const m of out.matchAll(/^package:(\S+)\s+versionCode:(\d+)/gm)) map.set(m[1], m[2]);
    return map;
  }

  // ---------- watching while a phone is connected: levels, Wi‑Fi, installs ----------
  let timer = null, session = null;
  const LEVELS = /^(batteryFull|batteryLow|storageLow)$/;
  const watched = () => rules.filter((r) => r.on && r.actions.length && (LEVELS.test(r.trigger.type) || r.trigger.type === "wifi" || r.trigger.type === "appInstalled"));
  // For each level rule: is its condition true now? Fires on false → true; the first reading only arms
  // the battery rules (a phone plugged in already full shouldn't ping), but a full disk is said at once.
  const MARGIN = { batteryFull: 3, batteryLow: 3, storageLow: 2 };
  function met(r, f, wasMet) {
    const v = r.trigger.value, m = wasMet ? MARGIN[r.trigger.type] : 0; // once met, it takes a real change to un-meet it
    if (r.trigger.type === "batteryFull") return f.level != null && f.charging && f.level >= v - m;
    if (r.trigger.type === "batteryLow") return f.level != null && !f.charging && f.level <= v + m;
    if (r.trigger.type === "storageLow") return f.freePct != null && f.freePct < v + m;
    return false;
  }
  async function poll() {
    const s = session;
    if (!s || getAdb() !== s.phone) return;
    const list = watched();
    if (!list.length) return;
    const need = (re) => list.some((r) => re.test(r.trigger.type));
    const [f, ssid, apps] = await Promise.all([
      need(LEVELS) ? readFacts().catch(() => null) : null,
      need(/^wifi$/) ? readSsid().catch(() => null) : null,
      need(/^appInstalled$/) ? readApps().catch(() => null) : null,
    ]);
    if (session !== s) return;
    const fire = [];
    if (f) for (const r of list.filter((x) => LEVELS.test(x.trigger.type))) {
      const key = `${r.id}:${r.trigger.type}:${r.trigger.value}`;
      const before = s.state.get(key), now = met(r, f, !!before);
      s.state.set(key, now);
      if (now && !before && (before !== undefined || r.trigger.type === "storageLow")) fire.push([r, f]);
    }
    // Wi‑Fi: joining counts, and so does already being on the network when the phone connects.
    if (ssid != null) {
      const was = s.ssid; s.ssid = ssid;
      if (ssid && ssid !== was) for (const r of list.filter((x) => x.trigger.type === "wifi"))
        if (!r.trigger.ssid || r.trigger.ssid.toLowerCase() === ssid.toLowerCase()) fire.push([r, { ssid }]);
    }
    // Apps: the first list is only remembered; after that, new packages are installs and new version numbers updates.
    if (apps && apps.size) {
      const was = s.apps; s.apps = apps;
      if (was) for (const [pkg, v] of apps) {
        const event = !was.has(pkg) ? "installed" : was.get(pkg) !== v ? "updated" : "";
        if (!event) continue;
        for (const r of list.filter((x) => x.trigger.type === "appInstalled"))
          if (r.trigger.event === "either" || r.trigger.event === event) fire.push([r, { pkg, event }]);
      }
    }
    for (const [r, facts] of fire) await runRule(r, facts);
  }
  function startWatching() {
    stopWatching();
    session = { phone: getAdb(), state: new Map(), ssid: undefined, apps: null };
    timer = setInterval(() => poll().catch(console.warn), POLL_MS);
    setTimeout(() => poll().catch(console.warn), 8000); // after the connect rules have had a head start
  }
  function stopWatching() { clearInterval(timer); timer = null; session = null; }
  // After rules change: watch if a rule now needs it.
  const ensureWatching = () => { if (getAdb() && !session && watched().length) startWatching(); };

  // ---------- time rules: a clock that runs whether or not a phone is connected ----------
  let lastRun = lsGet(LAST_KEY, {});
  const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const dayFits = (days, d) => days === "daily" || (days === "weekdays" ? d.getDay() % 6 !== 0 : d.getDay() % 6 === 0);
  async function tick() {
    const now = new Date(), hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`, today = dayKey(now);
    const due = active("schedule").filter((r) => r.trigger.time === hhmm && dayFits(r.trigger.days, now) && lastRun[r.id] !== today);
    if (!due.length) return;
    for (const r of due) lastRun[r.id] = today;
    lsSet(LAST_KEY, lastRun);
    for (const r of due) {
      if (r.trigger.charging) {
        const f = getAdb() ? await readFacts().catch(() => null) : null;
        if (!f) { addLog(r, false, "Skipped: no phone was connected to check that it was charging."); continue; }
        if (!f.charging) { addLog(r, true, `Skipped: the phone wasn't charging (${f.level ?? "?"}%).`); continue; }
        await runRule(r, f);
      } else await runRule(r, getAdb() ? await readFacts().catch(() => null) : null);
    }
  }
  setInterval(() => tick().catch(console.warn), CLOCK_MS);

  // ---------- the page ----------
  const panel = document.querySelector('[data-panel="automations"]');
  const root = $("autoRoot");
  let editing = null; // { rule, isNew } while a rule is being written
  let appOptions = []; // installed apps, for "Open an app" and "from this app"
  // Draw the page again, unless a rule is being written (that would take the cursor away).
  const refresh = () => { if (!panel.hidden && !editing) render(); };

  const btn = (text, cls = "") => el("button", { className: "btn sm" + (cls ? " " + cls : ""), type: "button", textContent: text });
  const select = (options, value, onChange) => {
    const s = el("select", {}, ...options.map(([v, label]) => el("option", { value: String(v), textContent: label })));
    s.value = String(value); s.onchange = () => onChange(s.value);
    return s;
  };
  const appInput = (value, placeholder, onInput, id) => {
    const input = el("input", { type: "text", value: value || "", placeholder, spellcheck: false, className: "au-value" });
    input.oninput = () => onInput(input.value.trim());
    input.setAttribute("aria-label", placeholder);
    const list = el("datalist", { id }, ...appOptions.map((o) => el("option", { value: o.pkg, label: o.label || "" })));
    input.setAttribute("list", id);
    return el("span", { className: "au-valuebox" }, input, list);
  };
  // A note on a rule that can't work as things are set up now.
  function warning(r) {
    if (r.trigger.type === "notification" && !ctx.notifsOn?.()) {
      const go = btn("Turn it on"); go.onclick = () => ctx.showSettings?.("notifications");
      return el("div", { className: "notice au-note" }, el("span", { textContent: "Needs “Phone notifications on this computer” (Settings › Notifications). " }), go);
    }
    return "";
  }

  function ruleCard(r) {
    const running = busyRules.has(r.id);
    const spec = TRIGGERS[r.trigger.type];
    const sw = makeSwitch(r.on, (on) => { r.on = on; save(); if (on) ensureWatching(); refresh(); return on; });
    sw.setAttribute("aria-label", `${whenText(r.trigger)}: on or off`);
    const edit = iconBtn("pencil", "Edit this rule", () => { editing = { rule: structuredClone(r), isNew: false }; render(); });
    const only = r.actions.some((a) => ACTIONS[a.type].only);
    const cantRun = (spec.needsPhone && !getAdb()) || !r.actions.length || only;
    const runNow = iconBtn("play", running ? "Running…" : only ? "This rule needs the app that was installed, so it can only run when one is"
      : cantRun ? "Connect a phone to run this rule now" : "Run now: do these things without waiting for the trigger", async () => {
      const f = getAdb() ? { ...(await readFacts().catch(() => ({}))), ssid: r.trigger.type === "wifi" ? await readSsid().catch(() => "") : undefined } : null;
      runRule(r, f, { manual: true });
    }, { disabled: running || cantRun });
    const del = iconBtn("trash-2", "Delete this rule", null, { cls: "fx-gb danger" });
    armedClick(del, async () => { rules = rules.filter((x) => x !== r); save(); render(); toast("Rule deleted"); },
      { title: "Delete this rule?", details: [`${whenText(r.trigger)}: ${r.actions.map(actionText).join(", ") || "no actions"}`], body: "It stops running and is removed. Switch it off instead to keep it for later.", confirm: "Delete rule" });
    return el("div", { className: "card au-rule" + (r.on ? "" : " off") },
      el("div", { className: "au-head" }, sw, el("h2", { textContent: whenText(r.trigger) }), group(runNow, edit, del)),
      warning(r),
      r.actions.length
        ? el("ol", { className: "au-steps" }, ...r.actions.map((a) => el("li", { textContent: actionText(a) })))
        : el("p", { className: "muted", textContent: "No actions yet. Click Edit to add one." }));
  }

  // The settings a trigger has besides its type, in the "When" line of the editor.
  function triggerFields(t) {
    const spec = TRIGGERS[t.type];
    if (spec.values) {
      const s = select(spec.values.map((n) => [n, `${n}${spec.unit}`]), t.value, (v) => { t.value = Number(v); });
      s.setAttribute("aria-label", "Level");
      return [s];
    }
    if (t.type === "schedule") {
      const time = el("input", { type: "time", value: t.time, className: "au-time-in", required: true });
      time.setAttribute("aria-label", "Time");
      time.oninput = () => { if (TIME.test(time.value)) t.time = time.value; };
      const days = select(Object.entries(DAYS), t.days, (v) => { t.days = v; }); days.setAttribute("aria-label", "Days");
      const charging = el("input", { type: "checkbox", checked: t.charging }); charging.onchange = () => { t.charging = charging.checked; };
      return [time, days, el("label", { className: "au-check" }, charging, " only if the phone is charging")];
    }
    if (t.type === "notification") {
      const contains = el("input", { type: "text", value: t.contains, placeholder: "containing (optional), e.g. Mom", spellcheck: false, className: "au-value" });
      contains.setAttribute("aria-label", "Only when it contains these words");
      contains.oninput = () => { t.contains = contains.value; };
      return [appInput(t.app, "From this app (empty: any app), e.g. com.whatsapp", (v) => { t.app = v; }, "au-trig-apps"), contains];
    }
    if (t.type === "appInstalled") {
      const s = select(Object.entries(APP_EVENTS).map(([k, v]) => [k, v.charAt(0).toUpperCase() + v.slice(1)]), t.event, (v) => { t.event = v; });
      s.setAttribute("aria-label", "Installed, updated or either");
      return [s];
    }
    if (t.type === "wifi") {
      const ssid = el("input", { type: "text", value: t.ssid, placeholder: "Network name (empty: any network)", spellcheck: false, className: "au-value" });
      ssid.setAttribute("aria-label", "Wi‑Fi network name");
      ssid.oninput = () => { t.ssid = ssid.value; };
      const cur = btn("Use the phone's network"); cur.disabled = !getAdb();
      cur.title = getAdb() ? "Fill in the network the phone is on now" : "Connect a phone first";
      cur.onclick = async () => { const n = await readSsid().catch(() => ""); if (!n) return toast("The phone isn't on a Wi‑Fi network right now"); ssid.value = n; t.ssid = n; };
      return [ssid, cur];
    }
    return [];
  }
  const triggerHint = (t) => ({
    disconnect: "The phone is already gone at this point, so only “Tell me” and “Alert me loudly” can follow.",
    schedule: "Runs once at that time each day it applies, while Andromon is open. Actions that need the phone are skipped if none is connected.",
    notification: "Needs “Phone notifications on this computer” (Settings › Notifications). {app}, {title} and {text} in a message are filled in from the notification.",
    appInstalled: "Andromon looks at the phone's apps once a minute while it is connected. “Check its permissions” says what the new app can use.",
    wifi: "Checked once a minute while the phone is connected, and once when it connects. {network} in a message is the network's name.",
  }[t.type] || "");

  function editor() {
    const { rule } = editing;
    const t = TRIGGERS[rule.trigger.type];
    const trig = select(Object.entries(TRIGGERS).map(([k, v]) => [k, v.label]), rule.trigger.type, (v) => {
      rule.trigger = cleanTrigger({ type: v });
      rule.actions = rule.actions.filter((a) => allowed(a.type, v));
      render();
    });
    trig.setAttribute("aria-label", "When");
    const choices = Object.entries(ACTIONS).filter(([k]) => allowed(k, rule.trigger.type));
    const steps = rule.actions.map((a, i) => {
      const kind = select(choices.map(([k, v]) => [k, v.label]), a.type, (v) => { rule.actions[i] = { type: v, value: v === "dnd" ? "on" : "" }; render(); });
      kind.setAttribute("aria-label", `Action ${i + 1}`);
      let value = "";
      const spec = ACTIONS[a.type];
      if (spec.input === "onoff") value = select([["on", "On"], ["off", "Off"]], a.value || "on", (v) => { a.value = v; });
      else if (spec.input === "app") value = appInput(a.value, spec.placeholder, (v) => { a.value = v; }, `au-apps-${i}`);
      else if (spec.input) {
        value = el("input", { type: "text", value: a.value || "", placeholder: spec.placeholder, spellcheck: false, className: "au-value" });
        value.oninput = () => { a.value = value.value; };
        value.setAttribute("aria-label", spec.placeholder);
      }
      const up = iconBtn("arrow-up", "Move up", () => { [rule.actions[i - 1], rule.actions[i]] = [rule.actions[i], rule.actions[i - 1]]; render(); }, { disabled: i === 0 });
      const down = iconBtn("arrow-down", "Move down", () => { [rule.actions[i + 1], rule.actions[i]] = [rule.actions[i], rule.actions[i + 1]]; render(); }, { disabled: i === rule.actions.length - 1 });
      const rm = iconBtn("x", "Remove this action", () => { rule.actions.splice(i, 1); render(); });
      return el("li", { className: "au-edit-step" }, kind, value, group(up, down, rm));
    });
    const add = btn("Add an action"); add.onclick = () => { rule.actions.push({ type: choices[0][0], value: "" }); render(); };
    const ok = btn(editing.isNew ? "Add rule" : "Save", "primary");
    ok.disabled = !rule.actions.length;
    ok.title = ok.disabled ? "Add at least one action" : "";
    ok.onclick = async () => {
      const r = clean(rule);
      if (r.actions.find((a) => a.type === "openApp" && !PKG.test(a.value))) return toast("Pick an app for “Open an app”, or remove that action");
      if (rule.trigger.type === "notification" && rule.trigger.app && !PKG.test(rule.trigger.app)) return toast("Type the app's package name (for example com.whatsapp), or leave it empty for any app");
      const i = rules.findIndex((x) => x.id === r.id);
      // Changing a rule asks first, showing before and after; a new rule is just added.
      if (i >= 0) {
        const was = rules[i], say = (x) => `${whenText(x.trigger)}: ${x.actions.map(actionText).join(", ")}`;
        if (say(was) !== say(r) && !(await confirmDialog({ title: "Save changes to this rule?", details: [`Before: ${say(was)}`, `After: ${say(r)}`], confirm: "Save changes" }))) return;
      }
      if (i >= 0) rules[i] = r; else rules.push(r);
      if (r.trigger.type === "schedule") delete lastRun[r.id]; // a changed time can run today
      save(); editing = null; render();
      toast(i >= 0 ? "Rule saved" : "Rule added");
      ensureWatching();
    };
    const cancel = btn("Cancel"); cancel.onclick = () => { editing = null; render(); };
    const hint = triggerHint(rule.trigger);
    return el("div", { className: "card au-editor" },
      el("h2", { textContent: editing.isNew ? "New rule" : "Edit rule" }),
      el("div", { className: "au-line" }, el("b", { textContent: "When" }), trig, ...triggerFields(rule.trigger)),
      hint ? el("p", { className: "muted au-hint", textContent: hint }) : "",
      el("div", { className: "au-line au-top" }, el("b", { textContent: "Do" }),
        el("div", { className: "au-grow" },
          steps.length ? el("ol", { className: "au-edit-steps" }, ...steps) : el("p", { className: "muted", style: "margin:6px 0", textContent: "Nothing yet." }),
          add)),
      el("div", { className: "toolbar", style: "margin:16px 0 0" }, ok, cancel));
  }

  function ideas() {
    const sig = (r) => JSON.stringify([clean(r).trigger, r.actions.map((a) => a.type)]);
    const have = new Set(rules.map(sig));
    const list = IDEAS.filter((i) => !i.rules.every((r) => have.has(sig(r))));
    if (!list.length) return el("div", { className: "card empty", textContent: "You've added every idea. Edit them on the Rules tab to make them your own." });
    return el("div", { className: "card" },
      el("h2", { textContent: rules.length ? "More ideas" : "Start with an idea" }),
      el("p", { className: "muted small", style: "margin:-6px 0 14px", textContent: "Click one to add it as a rule. You can change what it does afterwards." }),
      el("div", { className: "au-ideas" }, ...list.map((idea) => {
        const b = el("button", { className: "au-idea", type: "button" }, el("b", { textContent: idea.title }),
          el("span", { className: "sub", textContent: idea.rules.map((r) => `${whenText(clean(r).trigger)} → ${clean(r).actions.map(actionText).join(", ")}`).join(" · ") }));
        b.onclick = () => { rules.push(...idea.rules.map(clean)); save(); tabs.set("rules"); render(); toast("Rule added. Edit it to change what it does"); ensureWatching(); };
        return b;
      })));
  }

  // ---------- Diagram: the rules as a flow. One node per trigger on the left; each rule that starts
  // from it is a branch of action nodes to the right, joined by arrows. A click on a branch edits it. ----------
  const TRIG_ICON = { connect: "plug", disconnect: "unplug", batteryFull: "battery-full", batteryLow: "battery-low", storageLow: "hard-drive",
    schedule: "alarm-clock", notification: "bell", appInstalled: "package", wifi: "wifi" };
  const ACT_ICON = { notify: "bell", alert: "volume-2", copyPhotos: "images", backup: "archive", syncFolders: "refresh-cw", dnd: "bell-off",
    openApp: "smartphone", permCheck: "lock", ramManager: "zap", shell: "file-terminal" };
  let wireWatch = null;
  function diagram() {
    wireWatch?.disconnect(); wireWatch = null;
    if (!rules.length) {
      const toIdeas = btn("Browse ideas"); toIdeas.onclick = () => { tabs.set("ideas"); render(); };
      return el("div", { className: "card empty" }, el("div", { textContent: "No rules to draw yet. Add one on the Rules tab, or start with an idea." }), el("div", { style: "margin-top:12px" }, toIdeas));
    }
    // Rules with the same trigger (and the same settings) share one trigger node.
    const groups = new Map();
    for (const r of rules) { const k = JSON.stringify(r.trigger); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const lanes = [...groups.values()].map((rs) => {
      const t = rs[0].trigger;
      const allOff = rs.every((r) => !r.on);
      const trig = el("div", { className: "ad-trig" + (allOff ? " off" : "") },
        el("span", { className: "ad-ic" }, icon(TRIG_ICON[t.type] || "zap")),
        el("span", { className: "ad-t" }, el("span", { className: "ad-k", textContent: "When" }), el("b", { textContent: whenText(t).replace(/^When /, "").replace(/^./, (c) => c.toUpperCase()) })));
      const branches = rs.map((r) => {
        const nodes = r.actions.length ? r.actions.map((a) => el("span", { className: "ad-node" },
          el("span", { className: "ad-ic" }, icon(ACT_ICON[a.type] || "zap")),
          el("span", { className: "ad-t", textContent: actionText(a) }),
          ACTIONS[a.type].phone ? el("span", { className: "ad-badge", title: "Needs the phone" }, icon("smartphone")) : ""))
          : [el("span", { className: "ad-node empty", textContent: "No actions yet" })];
        const b = el("button", { type: "button", className: "ad-branch" + (r.on ? "" : " off") + (busyRules.has(r.id) ? " running" : "") },
          ...nodes, r.on ? "" : el("span", { className: "ad-offtag", textContent: "Off" }));
        tipFor(b, `Edit this rule: ${r.on ? "on" : "switched off"}${busyRules.has(r.id) ? ", running now" : ""}`);
        b.onclick = () => { editing = { rule: structuredClone(r), isNew: false }; tabs.set("rules"); render(); };
        return b;
      });
      const wires = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      wires.setAttribute("class", "ad-wires"); wires.setAttribute("aria-hidden", "true");
      return el("div", { className: "ad-lane" }, trig, wires, el("div", { className: "ad-branches" }, ...branches));
    });
    const on = rules.filter((r) => r.on).length;
    const legend = el("div", { className: "ad-legend" },
      el("span", { className: "ad-sum", textContent: `${rules.length} rule${rules.length === 1 ? "" : "s"} · ${on} on · ${groups.size} trigger${groups.size === 1 ? "" : "s"}` }),
      el("span", { className: "pd-grow" }),
      el("span", { className: "ad-key trig" }, el("i"), "When"),
      el("span", { className: "ad-key act" }, el("i"), "Then"),
      el("span", { className: "ad-key phone" }, icon("smartphone"), "Needs the phone"),
      el("span", { className: "ad-key off" }, el("i"), "Off"));
    const board = el("div", { className: "card ad-board" }, legend, ...lanes);
    // The curves from a trigger to its rules depend on where the boxes ended up: drawn after layout, and again on resize.
    const draw = () => { for (const lane of board.querySelectorAll(".ad-lane")) drawWires(lane); };
    wireWatch = new ResizeObserver(draw);
    wireWatch.observe(board);
    requestAnimationFrame(draw);
    return board;
  }
  function drawWires(lane) {
    const svg = lane.querySelector(".ad-wires"), trig = lane.querySelector(".ad-trig");
    if (!svg || !trig) return;
    const NS = "http://www.w3.org/2000/svg", z = document.documentElement.currentCSSZoom || 1;
    const box = lane.getBoundingClientRect(), t = trig.getBoundingClientRect();
    svg.setAttribute("width", String(box.width / z)); svg.setAttribute("height", String(box.height / z));
    const x0 = (t.right - box.left) / z, y0 = (t.top + t.height / 2 - box.top) / z;
    const paths = [...lane.querySelectorAll(".ad-branch")].map((b) => {
      const first = b.firstElementChild.getBoundingClientRect();
      const x1 = (first.left - box.left) / z - 2, y1 = (first.top + first.height / 2 - box.top) / z, mid = (x0 + x1) / 2;
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", `M${x0},${y0} C${mid},${y0} ${mid},${y1} ${x1},${y1}`);
      p.setAttribute("class", b.classList.contains("off") ? "off" : b.classList.contains("running") ? "running" : "");
      return p;
    });
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("cx", String(x0)); dot.setAttribute("cy", String(y0)); dot.setAttribute("r", "4");
    svg.replaceChildren(...paths, dot);
  }

  const logBox = el("div");
  function renderLog() {
    tabs.label("activity", log.length ? `Activity (${Math.min(log.length, 99)})` : "Activity");
    logBox.replaceChildren(!log.length ? el("p", { className: "muted", style: "margin:0", textContent: "Nothing has run yet. Rules that run show up here." })
      : el("ul", { className: "au-log" }, ...log.slice(0, 15).map((l) => el("li", {},
        el("span", { className: "au-dot " + (l.ok ? "ok" : "bad"), title: l.ok ? "Done" : "Something didn't work" }),
        el("div", {}, el("b", { textContent: l.when }), el("div", { className: "sub", textContent: l.text })),
        el("span", { className: "sub au-time", textContent: fmtDate(l.time, true) })))));
  }

  const seenNotifs = new Map(); // recent notifications by content → when (see onNotification)
  const newRule = () => ({ rule: { id: uid(), on: true, trigger: { type: "connect" }, actions: [{ type: "notify", value: "" }] }, isNew: true });
  function render() {
    if (!root) return;
    const tab = editing ? "rules" : tabs.get();
    if (tab !== tabs.get()) tabs.set(tab);
    if (tab !== "diagram") { wireWatch?.disconnect(); wireWatch = null; }
    tabs.label("rules", rules.length ? `Rules (${rules.length})` : "Rules");
    let body;
    if (tab === "ideas") body = [ideas()];
    else if (tab === "diagram") {
      const add = btn("New rule", "primary");
      add.onclick = () => { editing = newRule(); tabs.set("rules"); render(); root.querySelector(".au-editor select")?.focus(); };
      body = [el("div", { className: "toolbar au-bar" }, add, el("span", { className: "muted", textContent: "Each rule flows from its trigger to its actions. Click a rule to edit it." })), diagram()];
    }
    else if (tab === "activity") {
      const clear = iconBtn("trash-2", "Clear the activity list", () => { log = []; lsSet(LOG_KEY, log); renderLog(); render(); }, { disabled: !log.length });
      body = [el("div", { className: "card" }, el("div", { className: "au-head" }, el("h2", { textContent: "Recent activity" }), group(clear)), logBox)];
    } else {
      const add = btn("New rule", "primary");
      add.onclick = () => { editing = newRule(); render(); root.querySelector(".au-editor select")?.focus(); };
      const listed = rules.map((r) => (editing && !editing.isNew && editing.rule.id === r.id ? editor() : ruleCard(r)));
      const toIdeas = btn("Browse ideas"); toIdeas.onclick = () => { tabs.set("ideas"); render(); };
      body = [
        el("div", { className: "toolbar au-bar" }, add, el("span", { className: "muted", textContent: getAdb() ? "Rules run while Andromon is open." : "Rules run while Andromon is open. Most need a connected phone." })),
        ...(editing?.isNew ? [editor()] : []),
        ...listed,
        !rules.length && !editing ? el("div", { className: "card empty" }, el("div", { textContent: "No rules yet. Add one, or start with a ready-made idea." }), el("div", { style: "margin-top:12px" }, toIdeas)) : "",
      ];
    }
    root.replaceChildren(tabs.node, ...body);
    renderLog();
  }

  async function loadApps() {
    if (!getAdb()) return;
    const out = await sh("pm list packages --user 0 -3").catch(() => "");
    appOptions = out.split("\n").map((l) => l.replace(/^package:/, "").trim()).filter((p) => PKG.test(p)).sort()
      .map((pkg) => ({ pkg, label: ctx.appLabel?.(pkg) || "" }));
  }

  return {
    load() { render(); loadApps().then(() => { if (editing && !panel.hidden) render(); }).catch(() => {}); },
    // The phone connected (startSession in app.js): connect rules, then watch what the rules need.
    onConnected() {
      const phone = getAdb();
      setTimeout(() => { if (getAdb() === phone) runAll("connect").catch(console.warn); }, 2500);
      if (watched().length) startWatching();
      appOptions = [];
      refresh();
    },
    onDisconnected() {
      stopWatching();
      runAll("disconnect").catch(console.warn);
      refresh();
    },
    // A notification from the phone (onNotifEvent in app.js): { pkg, app, title, text }.
    onNotification(n) {
      const text = [n.title, n.text, ...(n.messages || []).map((m) => m.text)].filter(Boolean).join(" ").toLowerCase();
      // The same message can arrive twice in a row (its own alert, then its group's): once is enough.
      const sig = `${n.pkg}|${n.title}|${n.messages?.at(-1)?.text || n.text || ""}`, now = Date.now();
      if (seenNotifs.get(sig) > now - 5000) return;
      seenNotifs.set(sig, now);
      if (seenNotifs.size > 100) seenNotifs.delete(seenNotifs.keys().next().value);
      const list = active("notification").filter((r) => (!r.trigger.app || r.trigger.app === n.pkg) && (!r.trigger.contains || text.includes(r.trigger.contains.toLowerCase())));
      if (list.length) runList(list, { pkg: n.pkg, title: n.title || "", text: n.messages?.at(-1)?.text || n.text || "" }).catch(console.warn);
    },
    // How many rules are switched on (the tray menu says so).
    activeCount: () => rules.filter((r) => r.on && r.actions.length).length,
    // Is there a rule, switched on, with this action? (The Backup and Shizuku pages say so.)
    uses: (type) => rules.some((r) => r.on && r.actions.some((a) => a.type === type)),
    // Search everything (./search.js): start a new rule.
    newRule() { editing = newRule(); },
  };
}
