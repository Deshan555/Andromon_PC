// Settings › AI features: the tools the MCP server (../mcp.js, main process) offers to AI apps, and the
// settings page that controls them.
// The main process carries MCP requests here ("list" and "call"); this file decides which tools exist,
// runs them on the phone, asks the person before changes, and keeps a log of what was done.
//
// What an AI app may do is the person's choice:
//  - mode "read": only tools that read; "confirm": changes too, each one asked in Andromon's window
//    (screen control is asked once per app for 15 minutes); "auto": changes without asking.
//  - personal data, one switch each (all off at first): screen, notifications, messages, contacts,
//    call log, calendar, files. Tools for a switched-off kind aren't even listed to the AI app.
//  - managing apps (close, turn off or on, uninstall and restore, clear data, permissions): its own
//    switch, off at first. Uninstalling and clearing data always ask, even in "auto" mode.
//  - shell commands: their own switch, off at first.
// Phone info and the app list are always available while the server is on.

import { confirmDialog } from "./confirm.js";

const PREFS_KEY = "andromon.mcp";
const LOG_KEY = "andromon.mcp.log";
const LOG_MAX = 40;
const SCREEN_GRANT_MS = 15 * 60_000;
const PKG = /^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/;
const DATA = {
  screen: ["Screen", "Screenshots, and the text and buttons on the screen. Whatever is on screen can include messages and other personal things"],
  notifications: ["Notifications", "The phone's notifications (needs Settings › Notifications on)"],
  messages: ["Messages", "Read and search text messages; with changes allowed, send them"],
  contacts: ["Contacts", "Names, numbers and e‑mail addresses"],
  calls: ["Call log", "Who called and was called, and when"],
  calendar: ["Calendar", "Events in a date range"],
  files: ["Files", "List and search the phone's storage, and read text files"],
};
const MODES = [["read", "Only read"], ["confirm", "Make changes, asking me each time"], ["auto", "Make changes without asking"]];
const KEYS = { back: 4, home: 3, recents: 187, enter: 66, delete: 67, tab: 61, space: 62, power: 26, volume_up: 24, volume_down: 25, mute: 164, play_pause: 85, next: 87, previous: 88, menu: 82, search: 84, escape: 111 };

export function initMcp(ctx) {
  const { el, sh, shBytes, shQuote, cc, getAdb, toast, fmtSize, withSync } = ctx;
  const api = globalThis.andromon?.mcp;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const prefs = () => {
    const p = lsGet(PREFS_KEY, {});
    return { mode: MODES.some(([m]) => m === p.mode) ? p.mode : "confirm", data: { ...Object.fromEntries(Object.keys(DATA).map((k) => [k, false])), ...(p.data || {}) }, shell: !!p.shell, apps: !!p.apps };
  };
  const setPrefs = (patch) => lsSet(PREFS_KEY, { ...prefs(), ...patch });

  // ---------- helpers for tools ----------
  const text = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 1) }] });
  const iso = (ms) => (Number(ms) > 0 ? new Date(Number(ms)).toISOString() : null);
  const need = (cond, msg) => { if (!cond) throw new Error(msg); };
  const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const str = (v, max = 500) => (typeof v === "string" ? v.slice(0, max) : "");
  async function screenSize() {
    const out = await sh("wm size");
    const m = out.match(/Override size:\s*(\d+)x(\d+)/) || out.match(/Physical size:\s*(\d+)x(\d+)/);
    return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
  }
  async function companionOk() {
    try { await cc("info"); return true; } catch { throw new Error("This needs the Andromon Companion app on the phone. Open a page that uses it in Andromon (Messages, for example) to install it."); }
  }

  // Apps an AI app may not close, turn off, uninstall or clear: Andromon's own companion, and the parts of
  // Android the phone can't work without.
  const PROTECTED = new Set([ctx.companionPkg, "android", "com.android.systemui", "com.android.settings", "com.android.phone",
    "com.android.shell", "com.android.providers.settings", "com.android.packageinstaller", "com.google.android.packageinstaller"].filter(Boolean));
  const appName = (pkg) => ctx.appLabel(pkg) || pkg;
  async function installedApp(pkg) {
    need(PKG.test(pkg || ""), "Give a package name like com.example.app");
    need(!PROTECTED.has(pkg), `${appName(pkg)} is part of Android or Andromon, so AI apps can't change it`);
    const out = await sh(`pm list packages --user 0 ${shQuote(pkg)}`);
    need(out.split("\n").some((l) => l.trim() === `package:${pkg}`), `${pkg} isn't installed`);
  }
  // What the package manager said went wrong, without Java's stack trace.
  const pmErr = (out) => {
    const lines = String(out).split("\n").map((l) => l.trim()).filter((l) => l && !/^Exception occurred/.test(l) && !/^at /.test(l));
    const ex = lines.find((l) => /Exception:|Failure/.test(l));
    return (ex ? ex.replace(/^.*?Exception:\s*/, "").replace(/^Failure\s*/, "") : lines.pop()) || "the phone said no";
  };
  const failed = (out) => /Exception|Error:|Failure|Unknown/i.test(out);

  const permName = (p) => {
    const raw = str(p, 120).trim(), perm = /^[A-Z][A-Z0-9_]+$/.test(raw) ? `android.permission.${raw}` : raw;
    need(/^[A-Za-z]\w*(\.\w+)+$/.test(perm), "Give a permission like CAMERA or android.permission.CAMERA");
    return perm;
  };

  // ---------- the tools ----------
  // data: the personal-data switch it needs (or none). change: it changes something (asks in "confirm" mode;
  // hidden in "read" mode). screen: a screen-control tool (one OK covers 15 minutes). ask(args): the question.
  // apps: needs Manage apps. always: asks even in "auto" mode. destructive: can't be undone (red button).
  // check(args): throws when it can't work, before the person is asked.
  const TOOLS = [
    {
      name: "get_phone_info", title: "Phone info", description: "The connected phone: maker and model, Android version, battery level and charging, free storage, Wi‑Fi network, screen size, uptime.",
      inputSchema: { type: "object", properties: {} },
      async run() {
        const props = {};
        for (const line of (await sh("getprop")).split("\n")) { const m = line.match(/^\[(.+?)\]: \[(.*)\]$/); if (m) props[m[1]] = m[2]; }
        const [battery, df, wifi, up, size] = await Promise.all([sh("dumpsys battery").catch(() => ""), sh("df -k /data").catch(() => ""), sh("cmd wifi status 2>/dev/null").catch(() => ""), sh("cat /proc/uptime").catch(() => ""), screenSize().catch(() => null)]);
        const cols = df.trim().split("\n").pop()?.trim().split(/\s+/) || [];
        const total = Number(cols[1]) * 1024, free = Number(cols[3]) * 1024;
        const status = Number(battery.match(/status:\s*(\d+)/)?.[1]);
        return text({
          maker: props["ro.product.manufacturer"], model: props["ro.product.model"], android: props["ro.build.version.release"], sdk: Number(props["ro.build.version.sdk"]),
          securityPatch: props["ro.build.version.security_patch"],
          battery: { percent: Number(battery.match(/level:\s*(\d+)/)?.[1]) || null, charging: status === 2 || status === 5, temperatureC: Number(battery.match(/temperature:\s*(\d+)/)?.[1]) / 10 || null },
          storage: total ? { total: fmtSize(total), free: fmtSize(free), freePercent: Math.round((free / total) * 100) } : null,
          wifi: wifi.match(/connected to "([^"]*)"/i)?.[1] || null,
          screen: size, uptimeHours: Number.isFinite(Number(up.split(" ")[0])) && up.trim() ? Math.round(Number(up.split(" ")[0]) / 360) / 10 : null,
        });
      },
    },
    {
      name: "list_apps", title: "List apps", description: "Apps on the phone, with their names when Andromon knows them. By default only apps the person installed.",
      inputSchema: { type: "object", properties: { include_system: { type: "boolean", description: "Also list apps that came with the phone" }, query: { type: "string", description: "Only apps whose name or package contains this" } } },
      async run(a) {
        const out = await sh(`pm list packages --user 0 ${a.include_system ? "" : "-3"}`);
        const q = str(a.query, 100).toLowerCase();
        const list = out.split("\n").map((l) => l.replace(/^package:/, "").trim()).filter((p) => PKG.test(p))
          .map((pkg) => ({ package: pkg, name: ctx.appLabel(pkg) || undefined })).filter((x) => !q || x.package.toLowerCase().includes(q) || (x.name || "").toLowerCase().includes(q))
          .sort((x, y) => (x.name || x.package).localeCompare(y.name || y.package));
        return text({ count: list.length, apps: list.slice(0, 500) });
      },
    },
    {
      name: "get_app_details", title: "App details", description: "One app: version, when it was installed and updated, whether it is enabled, and the sensitive permissions it has been given.",
      inputSchema: { type: "object", properties: { package: { type: "string", description: "Package name, e.g. com.spotify.music" } }, required: ["package"] },
      async run(a) {
        need(PKG.test(a.package || ""), "Give a package name like com.example.app");
        const out = await sh(`dumpsys package ${shQuote(a.package)}`);
        need(/versionName=/.test(out), `${a.package} isn't installed`);
        const granted = [...out.matchAll(/android\.permission\.([A-Z_]+): granted=true/g)].map((m) => m[1]).filter((p) => ctx.sensitive.has(p));
        const disabled = (await sh("pm list packages --user 0 -d").catch(() => "")).split("\n").some((l) => l.trim() === `package:${a.package}`);
        return text({
          package: a.package, name: ctx.appLabel(a.package) || undefined, version: out.match(/versionName=(\S+)/)?.[1], versionCode: Number(out.match(/versionCode=(\d+)/)?.[1]) || undefined,
          installed: out.match(/firstInstallTime=([^\n]+)/)?.[1]?.trim(), updated: out.match(/lastUpdateTime=([^\n]+)/)?.[1]?.trim(),
          enabled: !disabled, sensitivePermissions: [...new Set(granted)],
        });
      },
    },
    {
      name: "take_screenshot", title: "Screenshot", data: "screen", description: "A picture of what is on the phone's screen right now. Smaller than the screen when the screen is large; the text says both sizes. Coordinates for tap and swipe are the phone's own pixels.",
      inputSchema: { type: "object", properties: {} },
      async run() {
        const png = await shBytes("screencap -p");
        need(png?.length > 100, "The phone didn't give a screenshot (a secure app may be on screen)");
        const img = await createImageBitmap(new Blob([png], { type: "image/png" }));
        const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
        const c = el("canvas", { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        const jpeg = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
        const bytes = new Uint8Array(await jpeg.arrayBuffer()); let s = "";
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return { content: [
          { type: "image", data: btoa(s), mimeType: "image/jpeg" },
          { type: "text", text: `Screen ${img.width}×${img.height} pixels; this picture is ${c.width}×${c.height}${scale < 1 ? ` (multiply its coordinates by ${(1 / scale).toFixed(3)} for tap and swipe)` : ""}.` },
        ] };
      },
    },
    {
      name: "read_screen", title: "Read the screen", data: "screen", description: "The text, buttons and fields on the phone's screen, each with its center in screen pixels for tap. Faster and more exact than a screenshot for finding something to tap.",
      inputSchema: { type: "object", properties: {} },
      async run() {
        const xml = await sh("uiautomator dump /data/local/tmp/andromon-ui.xml >/dev/null 2>&1; cat /data/local/tmp/andromon-ui.xml; rm -f /data/local/tmp/andromon-ui.xml");
        need(xml.includes("<hierarchy"), "The phone didn't describe its screen (it may be locked, or a secure app is on screen)");
        const doc = new DOMParser().parseFromString(xml.slice(xml.indexOf("<?xml") >= 0 ? xml.indexOf("<?xml") : xml.indexOf("<hierarchy")), "text/xml");
        const items = [];
        for (const n of doc.querySelectorAll("node")) {
          const t = n.getAttribute("text") || "", d = n.getAttribute("content-desc") || "";
          const clickable = n.getAttribute("clickable") === "true", editable = /EditText/.test(n.getAttribute("class") || "");
          if (!t && !d && !clickable && !editable) continue;
          const b = (n.getAttribute("bounds") || "").match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
          if (!b) continue;
          const [x1, y1, x2, y2] = b.slice(1).map(Number);
          if (x2 <= x1 || y2 <= y1) continue;
          items.push({ text: t || undefined, label: d || undefined, id: (n.getAttribute("resource-id") || "").split("/").pop() || undefined,
            kind: editable ? "text field" : clickable ? "button" : "text", checked: n.getAttribute("checkable") === "true" ? n.getAttribute("checked") === "true" : undefined,
            x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) });
          if (items.length >= 250) break;
        }
        const app = (await sh("dumpsys window | grep -m1 mCurrentFocus").catch(() => "")).match(/\s([\w.]+)\/[\w.$]+/)?.[1];
        return text({ app: app ? `${ctx.appLabel(app) || app} (${app})` : undefined, screen: await screenSize().catch(() => null), items });
      },
    },
    {
      name: "get_notifications", title: "Notifications", data: "notifications", description: "The notifications on the phone now: app, title, text and time.",
      inputSchema: { type: "object", properties: { app: { type: "string", description: "Only from this app (package or name)" } } },
      async run(a) {
        need(ctx.notifsOn(), "Phone notifications are off in Andromon. Turn on Settings › Notifications › “Phone notifications on this computer”.");
        const q = str(a.app, 100).toLowerCase();
        const list = ctx.notifications().filter((n) => !q || n.pkg?.toLowerCase().includes(q) || (n.app || "").toLowerCase().includes(q))
          .map((n) => ({ app: n.app || n.pkg, package: n.pkg, title: n.title || undefined, text: n.messages?.at(-1)?.text || n.text || undefined, time: iso(n.time) }))
          .sort((x, y) => String(y.time).localeCompare(String(x.time)));
        return text({ count: list.length, notifications: list.slice(0, 100) });
      },
    },
    {
      name: "search_messages", title: "Search messages", data: "messages", description: "Text messages (SMS), newest first. Filter by words in the message, or by a number or contact name.",
      inputSchema: { type: "object", properties: { query: { type: "string", description: "Words in the message" }, contact: { type: "string", description: "A phone number or a contact's name" }, limit: { type: "integer", minimum: 1, maximum: 100, default: 30 } } },
      async run(a) {
        await companionOk();
        const list = await cc("sms.list", {});
        const q = str(a.query, 200).toLowerCase(), who = str(a.contact, 100).toLowerCase(), whoDigits = who.replace(/\D/g, "");
        const out = list.filter((m) => {
          if (q && !String(m.body || "").toLowerCase().includes(q)) return false;
          if (!who) return true;
          const name = (ctx.nameFor(m.address) || "").toLowerCase();
          return name.includes(who) || (whoDigits.length >= 3 && String(m.address || "").replace(/\D/g, "").includes(whoDigits));
        }).sort((x, y) => y.date - x.date).slice(0, int(a.limit, 1, 100, 30))
          .map((m) => ({ from: m.type === 2 ? "me" : (ctx.nameFor(m.address) || m.address), to: m.type === 2 ? (ctx.nameFor(m.address) || m.address) : "me", number: m.address, text: m.body, time: iso(m.date) }));
        return text({ count: out.length, messages: out });
      },
    },
    {
      name: "search_contacts", title: "Search contacts", data: "contacts", description: "Contacts whose name, number or e‑mail contains the query.",
      inputSchema: { type: "object", properties: { query: { type: "string", description: "Part of a name, number or e‑mail" }, limit: { type: "integer", minimum: 1, maximum: 100, default: 20 } }, required: ["query"] },
      async run(a) {
        await companionOk();
        const q = str(a.query, 100).toLowerCase(), qd = q.replace(/\D/g, "");
        need(q, "Say what to look for");
        const list = await cc("contacts.list", {});
        const out = list.filter((c) => (c.name || "").toLowerCase().includes(q) || (c.emails || []).some((e) => String(e.address || "").toLowerCase().includes(q))
          || (qd.length >= 3 && (c.phones || []).some((p) => String(p.number || "").replace(/\D/g, "").includes(qd))))
          .slice(0, int(a.limit, 1, 100, 20)).map((c) => ({ name: c.name, phones: (c.phones || []).map((p) => `${p.number}${p.type ? ` (${p.type})` : ""}`), emails: (c.emails || []).map((e) => e.address) }));
        return text({ count: out.length, contacts: out });
      },
    },
    {
      name: "get_call_log", title: "Call log", data: "calls", description: "Recent calls, newest first: number, name, incoming, outgoing or missed, when and how long.",
      inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 200, default: 30 }, contact: { type: "string", description: "Only calls with this number or name" } } },
      async run(a) {
        await companionOk();
        const TYPES = { 1: "incoming", 2: "outgoing", 3: "missed", 4: "voicemail", 5: "declined", 6: "blocked" };
        const who = str(a.contact, 100).toLowerCase(), wd = who.replace(/\D/g, "");
        const list = (await cc("calls.list", {})).filter((c) => !who || (c.name || "").toLowerCase().includes(who) || (wd.length >= 3 && String(c.number || "").replace(/\D/g, "").includes(wd)))
          .sort((x, y) => y.date - x.date).slice(0, int(a.limit, 1, 200, 30))
          .map((c) => ({ number: c.number, name: c.name || ctx.nameFor(c.number) || undefined, type: TYPES[c.type] || String(c.type), time: iso(c.date), seconds: c.duration }));
        return text({ count: list.length, calls: list });
      },
    },
    {
      name: "get_calendar_events", title: "Calendar events", data: "calendar", description: "Events on the phone's calendars between two dates (at most 92 days apart).",
      inputSchema: { type: "object", properties: { from: { type: "string", description: "Start, ISO date or date-time. Default: now" }, to: { type: "string", description: "End, ISO date or date-time. Default: 7 days after the start" } } },
      async run(a) {
        await companionOk();
        const from = a.from ? Date.parse(a.from) : Date.now();
        need(Number.isFinite(from), "“from” isn't a date");
        const to = a.to ? Date.parse(a.to) : from + 7 * 86400_000;
        need(Number.isFinite(to) && to > from, "“to” must be a date after “from”");
        need(to - from <= 92 * 86400_000, "Ask for at most 92 days at a time");
        const r = await cc("calendar.list", { from, to });
        const byId = new Map((r.events || []).map((e) => [e.id, e]));
        const cals = new Map((r.calendars || []).map((c) => [c.id, c.name]));
        const out = (r.instances || []).map((i) => { const e = byId.get(i.eventId) || {}; return { title: e.title || "(no title)", start: iso(i.begin), end: iso(i.end), allDay: !!e.allDay, location: e.location || undefined, calendar: cals.get(e.calendarId) || undefined }; }).slice(0, 300);
        return text({ count: out.length, events: out });
      },
    },
    {
      name: "search_files", title: "Search files", data: "files", description: "Files and folders in the phone's storage whose name contains the query (hidden folders skipped, at most 50).",
      inputSchema: { type: "object", properties: { query: { type: "string", description: "Part of the name, at least 2 letters" } }, required: ["query"] },
      async run(a) {
        const q = str(a.query, 100).replace(/[*?[\]\\]/g, "");
        need(q.length >= 2, "Give at least 2 letters of the name");
        const out = await sh(`timeout 8 find /sdcard/ -iname ${shQuote(`*${q}*`)} -not -path '*/.*' 2>/dev/null | head -n 50`).catch(() => "");
        const paths = out.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("/sdcard/"));
        return text({ count: paths.length, paths });
      },
    },
    {
      name: "list_folder", title: "List a folder", data: "files", description: "What is in a folder on the phone: names, folder or file, size and date. Default: the main storage (/sdcard).",
      inputSchema: { type: "object", properties: { path: { type: "string", description: "Folder, e.g. /sdcard/Download" } } },
      async run(a) {
        const path = str(a.path, 1000) || "/sdcard";
        need(path.startsWith("/"), "Give a full path, starting with /");
        const entries = await withSync((s) => s.readdir(path));
        const list = entries.filter((e) => e.name !== "." && e.name !== "..").map((e) => ({ name: e.name, folder: e.type === ctx.LinuxFileType.Directory, size: e.type === ctx.LinuxFileType.Directory ? undefined : fmtSize(Number(e.size)), modified: iso(Number(e.mtime) * 1000) }))
          .sort((x, y) => (y.folder - x.folder) || x.name.localeCompare(y.name));
        return text({ path, count: list.length, entries: list.slice(0, 500) });
      },
    },
    {
      name: "read_text_file", title: "Read a text file", data: "files", description: "The contents of a text file on the phone (at most 200 KB).",
      inputSchema: { type: "object", properties: { path: { type: "string", description: "Full path, e.g. /sdcard/Download/notes.txt" } }, required: ["path"] },
      async run(a) {
        const path = str(a.path, 1000);
        need(path.startsWith("/"), "Give a full path, starting with /");
        const bytes = await withSync(async (s) => {
          const r = s.read(path).getReader(); const parts = []; let got = 0;
          for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value.slice()); got += value.length; if (got > 200_000) { r.cancel().catch(() => {}); break; } }
          const all = new Uint8Array(Math.min(got, 200_000)); let at = 0; for (const p of parts) { const n = Math.min(p.length, all.length - at); all.set(p.subarray(0, n), at); at += n; if (at >= all.length) break; }
          return all;
        });
        need(!bytes.subarray(0, 4096).includes(0), "That file isn't text");
        return text(new TextDecoder().decode(bytes) + (bytes.length >= 200_000 ? "\n…(cut at 200 KB)" : ""));
      },
    },
    // ---- changes ----
    {
      name: "tap", title: "Tap the screen", change: true, screen: true, description: "Tap a point on the phone's screen (phone pixels; read_screen gives the centers of things to tap).",
      inputSchema: { type: "object", properties: { x: { type: "integer", minimum: 0 }, y: { type: "integer", minimum: 0 } }, required: ["x", "y"] },
      async run(a) { await sh(`input tap ${int(a.x, 0, 20000, 0)} ${int(a.y, 0, 20000, 0)}`); return text("Tapped"); },
    },
    {
      name: "swipe", title: "Swipe", change: true, screen: true, description: "Swipe from one point to another (phone pixels), for scrolling or dragging.",
      inputSchema: { type: "object", properties: { x1: { type: "integer" }, y1: { type: "integer" }, x2: { type: "integer" }, y2: { type: "integer" }, duration_ms: { type: "integer", minimum: 50, maximum: 5000, default: 300 } }, required: ["x1", "y1", "x2", "y2"] },
      async run(a) { const c = (v) => int(v, 0, 20000, 0); await sh(`input swipe ${c(a.x1)} ${c(a.y1)} ${c(a.x2)} ${c(a.y2)} ${int(a.duration_ms, 50, 5000, 300)}`); return text("Swiped"); },
    },
    {
      name: "type_text", title: "Type text", change: true, screen: true, description: "Type text into the field that has the focus on the phone (tap the field first). Letters, numbers and common symbols.",
      inputSchema: { type: "object", properties: { text: { type: "string", maxLength: 1000 } }, required: ["text"] },
      async run(a) {
        const t = str(a.text, 1000);
        need(t, "Nothing to type");
        need(/^[\x20-\x7e\n]*$/.test(t), "Android's typing command only takes plain English letters, numbers and symbols. For other text, paste it from the clipboard on the phone.");
        for (const [i, line] of t.split("\n").entries()) {
          if (i) await sh("input keyevent 66");
          if (line) await sh(`input text ${shQuote(line.replace(/ /g, "%s"))}`);
        }
        return text("Typed");
      },
    },
    {
      name: "press_key", title: "Press a key", change: true, screen: true, description: `Press a phone key: ${Object.keys(KEYS).join(", ")}.`,
      inputSchema: { type: "object", properties: { key: { type: "string", enum: Object.keys(KEYS) } }, required: ["key"] },
      async run(a) { need(KEYS[a.key], `Unknown key. Use one of: ${Object.keys(KEYS).join(", ")}`); await sh(`input keyevent ${KEYS[a.key]}`); return text(`Pressed ${a.key}`); },
    },
    {
      name: "open_app", title: "Open an app", change: true, description: "Open an app on the phone by its package name (list_apps gives them).",
      inputSchema: { type: "object", properties: { package: { type: "string" } }, required: ["package"] },
      ask: (a) => ({ title: `open ${ctx.appLabel(a.package) || a.package} on the phone`, details: [a.package] }),
      async run(a) {
        need(PKG.test(a.package || ""), "Give a package name like com.example.app");
        const comp = (await sh(`cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${shQuote(a.package)}`)).trim().split("\n").pop().trim();
        need(/^[\w.]+\/[\w.$]+$/.test(comp), `${a.package} isn't installed, or has no screen to open`);
        const out = await sh(`am start -n ${shQuote(comp)}`);
        need(!/^Error|Exception/m.test(out), "The phone couldn't open it");
        return text(`Opened ${ctx.appLabel(a.package) || a.package}`);
      },
    },
    // ---- managing apps (Settings › AI features › Manage apps) ----
    {
      name: "close_app", title: "Close an app", change: true, apps: true, description: "Close (force stop) an app on the phone: it stops running until it is opened again. Unsaved things in it may be lost.",
      inputSchema: { type: "object", properties: { package: { type: "string" } }, required: ["package"] },
      ask: (a) => ({ title: `close ${appName(a.package)} on the phone`, details: [a.package], body: "It stops right away; anything unsaved in it may be lost.", confirm: "Close it" }),
      check: (a) => installedApp(a.package),
      async run(a) { await sh(`am force-stop ${shQuote(a.package)}`); return text(`Closed ${appName(a.package)}`); },
    },
    {
      name: "set_app_enabled", title: "Turn an app off or on", change: true, apps: true, description: "Turn an app off (disabled: hidden, can't run, keeps its data) or on again. Works for apps that came with the phone too.",
      inputSchema: { type: "object", properties: { package: { type: "string" }, enabled: { type: "boolean", description: "false turns it off, true turns it on again" } }, required: ["package", "enabled"] },
      ask: (a) => ({ title: `turn ${a.enabled ? "on" : "off"} ${appName(a.package)}`, details: [a.package], body: a.enabled ? "" : "It disappears from the phone and can't run until it is turned on again. Its data is kept.", confirm: a.enabled ? "Turn on" : "Turn off" }),
      check: (a) => installedApp(a.package),
      async run(a) {
        const out = await sh(`pm ${a.enabled ? "enable" : "disable-user"} --user 0 ${shQuote(a.package)} 2>&1`);
        need(!failed(out), `Couldn't turn ${a.enabled ? "on" : "off"} ${a.package}: ${pmErr(out)}`);
        return text(`${appName(a.package)} is ${a.enabled ? "on" : "off"}`);
      },
    },
    {
      name: "uninstall_app", title: "Uninstall an app", change: true, apps: true, always: true, destructive: true,
      description: "Uninstall an app from the phone. Apps that came with the phone are removed for this user only and can be brought back with restore_app; apps the person installed must be installed again. keep_data keeps its data for a later reinstall. Andromon always asks the person first.",
      inputSchema: { type: "object", properties: { package: { type: "string" }, keep_data: { type: "boolean", description: "Keep the app's data and cache" } }, required: ["package"] },
      ask: (a) => ({ title: `uninstall ${appName(a.package)}`, details: [a.package, a.keep_data ? "Its data is kept" : "Its data is deleted"], body: "Apps that came with the phone can be brought back; others have to be installed again.", confirm: "Uninstall" }),
      check: (a) => installedApp(a.package),
      async run(a) {
        const out = await sh(`pm uninstall ${a.keep_data ? "-k " : ""}--user 0 ${shQuote(a.package)} 2>&1`);
        need(/Success/.test(out), `Couldn't uninstall ${a.package}: ${pmErr(out)}`);
        return text(`Uninstalled ${appName(a.package)}`);
      },
    },
    {
      name: "restore_app", title: "Restore an app", change: true, apps: true, description: "Bring back an app that came with the phone after uninstall_app removed it for this user (or one uninstalled the same way by Debloat).",
      inputSchema: { type: "object", properties: { package: { type: "string" } }, required: ["package"] },
      ask: (a) => ({ title: `restore ${appName(a.package)}`, details: [a.package], confirm: "Restore" }),
      check: (a) => need(PKG.test(a.package || ""), "Give a package name like com.example.app"),
      async run(a) {
        const q = shQuote(a.package);
        const out = await sh(`cmd package install-existing --user 0 ${q} 2>&1 || pm install-existing --user 0 ${q} 2>&1`);
        need(/installed for user|Success/i.test(out), `Couldn't restore ${a.package}: ${pmErr(out)}`);
        return text(`Restored ${appName(a.package)}`);
      },
    },
    {
      name: "clear_app_data", title: "Clear an app's data", change: true, apps: true, always: true, destructive: true,
      description: "Delete all of an app's data on the phone (sign-ins, settings, downloads inside it), as if it was just installed. Can't be undone. Andromon always asks the person first.",
      inputSchema: { type: "object", properties: { package: { type: "string" } }, required: ["package"] },
      ask: (a) => ({ title: `clear all of ${appName(a.package)}'s data`, details: [a.package], body: "Sign-ins, settings and everything saved in the app are deleted. This can't be undone.", confirm: "Clear data" }),
      check: (a) => installedApp(a.package),
      async run(a) {
        const out = await sh(`pm clear --user 0 ${shQuote(a.package)} 2>&1`);
        need(/Success/.test(out), `Couldn't clear ${a.package}: ${pmErr(out)}`);
        return text(`Cleared ${appName(a.package)}'s data`);
      },
    },
    {
      name: "set_app_permission", title: "Change an app's permission", change: true, apps: true,
      description: "Give an app a permission or take it away, e.g. CAMERA, RECORD_AUDIO, ACCESS_FINE_LOCATION, READ_CONTACTS, POST_NOTIFICATIONS (get_app_details lists the ones it has). Only permissions the app asks for, and only ones Android lets people change.",
      inputSchema: { type: "object", properties: { package: { type: "string" }, permission: { type: "string", description: "CAMERA, or the full name android.permission.CAMERA" }, granted: { type: "boolean", description: "true gives it, false takes it away" } }, required: ["package", "permission", "granted"] },
      ask: (a) => ({ title: `${a.granted ? "give" : "take away"} ${appName(a.package)}'s ${String(a.permission || "").replace(/^android\.permission\./, "").toLowerCase().replace(/_/g, " ")} permission`, details: [a.package, String(a.permission || "")], confirm: a.granted ? "Give it" : "Take it away" }),
      check: async (a) => { await installedApp(a.package); permName(a.permission); },
      async run(a) {
        const perm = permName(a.permission);
        const out = await sh(`pm ${a.granted ? "grant" : "revoke"} --user 0 ${shQuote(a.package)} ${shQuote(perm)} 2>&1`);
        need(!failed(out), `Couldn't change it: ${pmErr(out)}`);
        return text(`${appName(a.package)} ${a.granted ? "now has" : "no longer has"} ${perm.replace(/^android\.permission\./, "")}`);
      },
    },
    {
      name: "open_url", title: "Open a web page", change: true, description: "Open a web address (http or https) on the phone, in its browser or the app that handles it.",
      inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      ask: (a) => ({ title: "open a web page on the phone", details: [str(a.url, 300)] }),
      async run(a) {
        const url = str(a.url, 2000);
        need(/^https?:\/\/\S+$/i.test(url), "Give an http:// or https:// address");
        await sh(`am start -a android.intent.action.VIEW -d ${shQuote(url)}`);
        return text("Opened");
      },
    },
    {
      name: "set_do_not_disturb", title: "Do Not Disturb", change: true, description: "Turn the phone's Do Not Disturb on or off.",
      inputSchema: { type: "object", properties: { on: { type: "boolean" } }, required: ["on"] },
      ask: (a) => ({ title: `turn ${a.on ? "on" : "off"} Do Not Disturb on the phone` }),
      async run(a) { await sh(`cmd notification set_dnd ${a.on ? "on" : "off"}`); return text(`Do Not Disturb is ${a.on ? "on" : "off"}`); },
    },
    {
      name: "send_sms", title: "Send a text", change: true, data: "messages", description: "Send a text message (SMS) from the phone. The person's usual SMS charges apply.",
      inputSchema: { type: "object", properties: { to: { type: "string", description: "Phone number" }, text: { type: "string", maxLength: 2000 } }, required: ["to", "text"] },
      ask: (a) => ({ title: `send a text to ${ctx.nameFor(a.to) || a.to}`, details: [str(a.text, 500)], body: "The phone sends it as a normal SMS, so your usual charges apply.", confirm: "Send" }),
      async run(a) {
        const to = str(a.to, 40).trim(), body = str(a.text, 2000);
        need(/^\+?[\d\s()-]{3,}$/.test(to), "Give a phone number");
        need(body.trim(), "The message is empty");
        await companionOk();
        const r = await cc("sms.send", { to, body });
        return text(`Sent${r?.parts > 1 ? ` (${r.parts} parts)` : ""}`);
      },
    },
    {
      name: "run_shell_command", title: "Run a shell command", change: true, shell: true, description: "Run an adb shell command on the phone and get its output (at most 50 KB). Only when the person allowed shell commands.",
      inputSchema: { type: "object", properties: { command: { type: "string", maxLength: 2000 } }, required: ["command"] },
      ask: (a) => ({ title: "run a shell command on the phone", details: [str(a.command, 500)], body: "Shell commands can change or delete anything adb can reach. Only allow ones you understand." }),
      async run(a) { const c = str(a.command, 2000).trim(); need(c, "No command"); const out = await sh(c); return text(out.length > 50_000 ? out.slice(0, 50_000) + "\n…(cut at 50 KB)" : out || "(no output)"); },
    },
  ];

  // ---------- which tools an AI app sees ----------
  const allowed = (t, p = prefs()) => (!t.change || p.mode !== "read") && (!t.data || p.data[t.data]) && (!t.shell || p.shell) && (!t.apps || p.apps);
  const listTools = () => TOOLS.filter((t) => allowed(t)).map((t) => ({
    name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
    annotations: { title: t.title, readOnlyHint: !t.change, destructiveHint: !!t.change && (t.shell || !!t.destructive || t.name === "send_sms"), openWorldHint: false },
  }));

  // ---------- the activity log ----------
  let log = lsGet(LOG_KEY, []);
  const summary = (t, a) => {
    if (t.name === "tap") return `(${a.x}, ${a.y})`;
    if (t.name === "type_text" || t.name === "send_sms") return `${a.to ? `to ${a.to}, ` : ""}${String(a.text || "").length} characters`;
    const v = Object.entries(a || {}).filter(([, x]) => x !== "" && x != null).map(([k, x]) => `${k}: ${String(x).slice(0, 60)}`).join(", ");
    return v;
  };
  const addLog = (entry) => { log = [{ time: Date.now(), ...entry }, ...log].slice(0, LOG_MAX); lsSet(LOG_KEY, log); onChange?.(); };

  // ---------- asking first ----------
  const screenGrants = new Map(); // client → until when screen control is allowed
  async function confirmFor(t, a, client) {
    if (!t.change || (prefs().mode === "auto" && !t.always)) return true; // uninstalling and clearing data always ask
    if (t.screen) {
      if ((screenGrants.get(client) || 0) > Date.now()) return true;
      await api?.focus();
      const ok = await confirmDialog({ title: `Let ${client} control the phone's screen?`, confirm: "Allow for 15 minutes", danger: false,
        body: "It can tap, swipe, type and press keys on the phone for the next 15 minutes, without asking again. Watch the phone, and switch AI access off in Settings to stop it at any time." });
      if (ok) screenGrants.set(client, Date.now() + SCREEN_GRANT_MS);
      return ok;
    }
    await api?.focus();
    const q = t.ask ? t.ask(a) : { title: t.title.toLowerCase() };
    return confirmDialog({ title: `${client.charAt(0).toUpperCase()}${client.slice(1)} wants to ${q.title}`, details: q.details || [], body: q.body || "Only allow it if you asked for this.", confirm: q.confirm || "Allow", danger: !!t.shell || !!t.destructive });
  }

  async function callTool(name, a, client) {
    const t = TOOLS.find((x) => x.name === name);
    if (!t) return { ...text(`There is no tool called ${name}.`), isError: true };
    if (!allowed(t)) return { ...text(`${t.title} isn't allowed in Andromon › Settings › AI features.`), isError: true };
    if (!getAdb()) return { ...text("No phone is connected to Andromon. Connect one (USB cable or Wi‑Fi) and try again."), isError: true };
    // Things that would fail anyway are said before the person is asked.
    try { await t.check?.(a || {}); } catch (e) { addLog({ client, tool: t.title, args: summary(t, a), ok: false, result: String(e?.message || e).slice(0, 200) }); return { ...text(String(e?.message || e)), isError: true }; }
    if (!(await confirmFor(t, a, client))) { addLog({ client, tool: t.title, args: summary(t, a), ok: false, result: "Not allowed by you" }); return { ...text("The person said no in Andromon."), isError: true }; }
    try {
      const r = await t.run(a || {});
      const first = r.content.find((c) => c.type === "text")?.text || (r.content[0]?.type === "image" ? "Picture" : "");
      addLog({ client, tool: t.title, args: summary(t, a), ok: true, result: first.slice(0, 160) });
      if (t.change && prefs().mode === "auto" && !t.always) toast(`${client}: ${t.title}`);
      return r;
    } catch (e) {
      addLog({ client, tool: t.title, args: summary(t, a), ok: false, result: String(e?.message || e).slice(0, 200) });
      return { ...text(String(e?.message || e)), isError: true };
    }
  }

  api?.onRequest(async (req) => {
    try {
      if (req.kind === "list") return api.reply(req.id, true, listTools());
      if (req.kind === "call") return api.reply(req.id, true, await callTool(String(req.name), req.args || {}, String(req.client || "An AI app")));
      api.reply(req.id, false, "Unknown request");
    } catch (e) { api.reply(req.id, false, String(e?.message || e)); }
  });

  // ---------- Settings › AI features ----------
  let status = null, onChange = null, shown = false;
  api?.onStatus((st) => { status = st; onChange?.(); });
  api?.status().then((st) => { status = st; }).catch(() => {});
  const refresh = async () => { status = await api.status().catch(() => status); onChange?.(); };
  const copy = async (value, what) => { await navigator.clipboard.writeText(value).then(() => toast(`${what} copied`), () => toast("Couldn't copy")); };

  // Cards for the settings page; rerender() draws the page again (src/settings.js).
  function cards({ row, card, group, btn, makeSwitch, armedClick, rerender }) {
    onChange = () => { if (shown) rerender(); };
    shown = true;
    if (!status) { refresh(); return [card(null, row("Reading…", "", ""))]; }
    const p = prefs(), st = status;
    const btnOf = (label, fn, cls) => { const b = btn(label, cls); b.onclick = fn; return b; };
    const sw = (on, set) => makeSwitch(on, async (v) => { await set(v); rerender(); return v; });
    const stateText = !st.enabled ? "Off. AI apps can't reach Andromon." : st.running ? `On at ${st.url}${st.clients.length ? ` · ${st.clients.length} app${st.clients.length === 1 ? "" : "s"} connected (${[...new Set(st.clients.map((c) => c.name))].join(", ")})` : " · no app connected yet"}` : st.error || "Starting…";
    const tokenBox = el("code", { className: "mcp-token", textContent: "•".repeat(24) });
    const show = btnOf("Show", () => { const hidden = tokenBox.textContent.startsWith("•"); tokenBox.textContent = hidden ? st.token : "•".repeat(24); show.textContent = hidden ? "Hide" : "Show"; });
    const renew = btn("New token", "danger");
    armedClick(renew, async () => { status = await api.newToken(); rerender(); toast("New token made. Update it in your AI apps"); },
      { title: "Make a new token?", body: "AI apps using the old token stop working until you paste the new one into them.", confirm: "Make a new token" });
    const port = el("input", { type: "number", min: 1024, max: 65535, value: st.port, className: "mcp-port" });
    port.setAttribute("aria-label", "Port");
    port.onchange = async () => { try { status = await api.setPort(Number(port.value)); toast(`Port ${port.value}`); } catch (e) { toast(String(e.message || e)); } rerender(); };
    const claudeCode = `claude mcp add --transport http andromon ${st.url} --header "Authorization: Bearer ${st.token}"`;
    const json = JSON.stringify({ mcpServers: { andromon: { url: st.url, headers: { Authorization: `Bearer ${st.token}` } } } }, null, 2);
    const bridge = JSON.stringify({ mcpServers: { andromon: { command: "npx", args: ["-y", "mcp-remote", st.url, "--header", `Authorization:Bearer ${st.token}`] } } }, null, 2);
    const snippet = (title, sub, value) => el("div", { className: "set-row mcp-snip" },
      el("div", { className: "set-text" }, el("b", { textContent: title }), el("div", { className: "sub", textContent: sub }), el("pre", { className: "mcp-code", textContent: value.replace(st.token, "<token>") })),
      group(btnOf("Copy", () => copy(value, title))));
    const logList = !log.length ? el("p", { className: "muted", style: "margin:0", textContent: "Nothing yet. What AI apps do through Andromon shows up here." })
      : el("ul", { className: "au-log" }, ...log.slice(0, 20).map((l) => el("li", {},
        el("span", { className: "au-dot " + (l.ok ? "ok" : "bad") }),
        el("div", {}, el("b", { textContent: `${l.client}: ${l.tool}` }), el("div", { className: "sub", textContent: [l.args, l.result].filter(Boolean).join(" → ") })),
        el("span", { className: "sub au-time", textContent: new Date(l.time).toLocaleString([], { dateStyle: "short", timeStyle: "short" }) }))));
    const clear = log.length ? btnOf("Clear", () => { log = []; lsSet(LOG_KEY, log); rerender(); }) : "";
    const modeSel = el("select", {}, ...MODES.map(([v, l]) => el("option", { value: v, textContent: l })));
    modeSel.value = p.mode; modeSel.onchange = () => { setPrefs({ mode: modeSel.value }); screenGrants.clear(); rerender(); };
    return [
      card("AI apps (MCP)",
        row("Let AI apps use Andromon", "An MCP server on this computer for Claude, LM Studio, Open WebUI, Cursor and other AI apps. They reach the connected phone only through the tools allowed below, while Andromon runs (also in the background)",
          sw(st.enabled, async (v) => { status = await api.setEnabled(v); })),
        el("div", { className: "set-row" }, el("div", { className: "set-text" }, el("b", { textContent: "Status" }), el("div", { className: "sub" + (st.error ? " mcp-err" : ""), textContent: stateText })), "")),
      card("What AI apps may do",
        row("Changes", "Reading is always allowed. Changes (tapping, typing, opening apps, sending texts) can be off, asked each time in this window, or allowed. Screen control is asked once per app for 15 minutes", modeSel),
        ...Object.entries(DATA).map(([k, [title, sub]]) => row(title, sub, sw(p.data[k], (v) => setPrefs({ data: { ...prefs().data, [k]: v } })))),
        row("Manage apps", "Close apps, turn them off or on, uninstall and restore them, clear their data, and give or take away their permissions. Uninstalling and clearing data always ask you first. Andromon's companion and core parts of Android can't be changed",
          sw(p.apps, (v) => setPrefs({ apps: v }))),
        row("Shell commands", "Run any adb shell command on the phone. Powerful: only for people who know what the commands do", sw(p.shell, (v) => setPrefs({ shell: v }))),
        el("p", { className: "muted small", style: "margin:12px 0 0", textContent: "Always available: phone info (model, battery, storage) and the list of apps. What an AI app reads is sent to that app, and to its AI service unless the model runs on this computer." })),
      card("Connect an AI app",
        el("div", { className: "set-row" }, el("div", { className: "set-text" }, el("b", { textContent: "Address" }), el("div", { className: "sub set-path", textContent: st.url })), group(btnOf("Copy", () => copy(st.url, "Address")))),
        el("div", { className: "set-row" }, el("div", { className: "set-text" }, el("b", { textContent: "Token" }), el("div", { className: "sub", textContent: "The password AI apps send. Keep it private" }), tokenBox), group(show, btnOf("Copy", () => copy(st.token, "Token")), renew)),
        row("Port", "Change it if another program uses this one", port),
        snippet("Claude Code", "Run this once in a terminal", claudeCode),
        snippet("LM Studio, Cursor and other apps", "Add this to the app's MCP settings (mcp.json)", json),
        snippet("Claude Desktop and apps that only start programs", "Uses the mcp-remote bridge (needs Node.js)", bridge)),
      el("div", { className: "card" }, el("div", { className: "au-head" }, el("h2", { textContent: "Recent activity" }), clear), logList),
    ];
  }

  return {
    cards,
    hidden: () => { shown = false; },
    status: () => status,
  };
}
