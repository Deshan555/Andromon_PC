// "Back up this phone", "Restore from a backup…" and the automatic photo copy.
//
// A backup is a dated folder on this computer:
//   Andromon backup <model> <yyyy-mm-dd HHmm>/
//     backup.json     what is inside, counts, phone and app details
//     contacts.vcf    vCard 3.0 with photos
//     messages.xml    SMS and MMS ("SMS Backup & Restore" layout), mms/ holds the attachments
//     calls.csv, calls.xml
//     calendar.ics
//     apps.csv        installed user apps; apps/<package>/*.apk when installers are included
//     photos/<album>/…  original photo and video files, photos.json says where each one was
// A backup locked with a password has the same files, each encrypted (./backupcrypto.js); its
// backup.json holds only the lock's settings and the real backup.json, encrypted.
// Backups can also run by themselves when the phone connects, every day, week or month.
// Files are written by the main process (../backupfs.js) inside a folder the person picked; this
// file only sends relative paths made of sanitised names. Everything read back from a backup is
// treated like data from a stranger: parsed, validated, never run and never used as a path as is.
import { version as APP_VERSION } from "../package.json";
import {
  safeName, safeRelPath, attachmentName, buildSmsXml, parseSmsXml, buildCallsCsv, buildCallsXml, parseCallsFile, parseCsv, toCsv,
  parseVcf, makeContactMatcher, base64ToBytes, folderStamp,
} from "./pdata.js";
import { parseIcs } from "./ics.js";
import { createProgress } from "./progress.js";
import { icon } from "./fileicons.js";
import { iconButtons } from "./iconbtn.js";
import { makeWizard } from "./stepper.js";
import { newLock, unlock, sealer, sealBytes, openBytes, openPieces, toBase64, fromBase64 } from "./backupcrypto.js";

const FORMAT = "andromon-backup";
const AUTO_KEY = "andromon.autoPhotoBackup";
const OPTS_KEY = "andromon.backupParts";
const LOCK_KEY = "andromon.backupLock";          // lock new backups with a password
const SCHED_KEY = "andromon.backupSchedule";     // "off" | "day" | "week" | "month"
const LAST_KEY = "andromon.backupLastAuto";      // { serial: time of the last scheduled backup }
const EVERY = { day: 864e5, week: 7 * 864e5, month: 30 * 864e5 };
const NOT_INCLUDED = "Not included: what apps keep inside themselves (chats, game progress, logins), phone settings, Wi‑Fi passwords and music. MMS are saved with their pictures but can't be put back onto a phone.";
const PARTS = [
  ["contacts", "Contacts", "with photos", true],
  ["messages", "Messages", "SMS, and MMS with their attachments", true],
  ["calls", "Call log", "", true],
  ["calendar", "Calendar", "", true],
  ["apps", "List of apps", "name, package, version, where it was installed from", true],
  ["apks", "App installers (APK files)", "lets Restore put the apps back, without their data", false],
  ["photos", "Photos and videos", "original files, one folder per album", false],
];
// The page's tiles: an icon and a short line for each part.
const PART_ICON = { contacts: "contact", messages: "message-circle", calls: "phone-call", calendar: "calendar", apps: "layout-grid", apks: "package", photos: "images" };
const PART_NOTE = {
  contacts: "With their photos", messages: "SMS, and MMS with attachments", calls: "Every call in and out", calendar: "Events on the phone",
  apps: "Names, versions, where from", apks: "To put apps back, without data", photos: "Original files, by album",
};
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const hr = Math.round(m / 60); if (hr < 24) return `${hr} hour${hr === 1 ? "" : "s"} ago`;
  const d = Math.round(hr / 24); if (d < 45) return d === 1 ? "yesterday" : `${d} days ago`;
  return new Date(t).toLocaleDateString([], { dateStyle: "medium" });
};
class Cancelled extends Error { constructor() { super("Cancelled"); } }

export function initBackup(h) {
  const { $, el, toast, showError, clearError, busy, armedClick, makeSwitch, cc, sh, shQuote, withSync, fmtSize, spinner } = h;
  const fsApi = globalThis.andromon?.backupFs || null;
  const { iconBtn, group } = iconButtons({ el, onError: showError });
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const n = (x) => Number(x || 0).toLocaleString();
  const errText = (e) => String(e?.message || e || "failed").slice(0, 300);
  const count = (x, word, plural = word + "s") => `${n(x)} ${Number(x) === 1 ? word : plural}`;
  let job = null;       // a running backup or restore
  let mode = "backup";  // the page shows the Back up steps or the Restore steps
  let bkStep = 0, rsStep = 0, rw = null, modeLock = () => {};
  let rst = null;       // the backup picked for restoring: what it holds, and what is chosen
  let autoJob = null;   // a running automatic photo copy
  let estimate = null;  // { count, bytes } of the phone's photos and videos, once known
  let lastAuto = "";
  // While a locked backup is written or one is restored: the key for the "backup" or "restore" folder.
  let writeKey = null, readKey = null;

  // ---------- small helpers ----------
  async function phoneFacts() {
    const out = await sh("getprop ro.product.model; getprop ro.product.manufacturer; getprop ro.build.version.release; getprop ro.build.version.sdk");
    const [model, manufacturer, android, sdk] = out.split("\n").map((s) => s.trim());
    return { model: model || "Android phone", manufacturer: manufacturer || "", android: android || "", sdk: Number(sdk) || 0, serial: String(h.getAdb()?.serial || "") };
  }
  const enc = new TextEncoder();
  const sealIf = async (kind, bytes) => (kind === "backup" && writeKey ? sealBytes(writeKey, bytes) : bytes);
  const openIf = async (kind, bytes) => (kind === "restore" && readKey ? openBytes(readKey, bytes) : bytes);
  const writeText = async (kind, rel, text, opts) => fsApi.writeFile(kind, rel, await sealIf(kind, enc.encode(text)), opts);
  const readFile = async (kind, rel) => openIf(kind, await fsApi.readFile(kind, rel));
  const readText = async (kind, rel) => new TextDecoder().decode(await readFile(kind, rel));
  /** Different names for files that would land on the same path (case-insensitive, as on Windows/macOS). */
  function uniqueRel(used, dir, name) {
    const base = safeName(name);
    let rel = dir ? `${dir}/${base}` : base;
    for (let i = 1; used.has(rel.toLowerCase()); i++) rel = (dir ? dir + "/" : "") + base.replace(/(\.[^.]*)?$/, ` (${i})$1`);
    used.add(rel.toLowerCase());
    return rel;
  }
  /** Copies one file from the phone to disk in 1 MB pieces. The file only gets its name once complete. */
  async function pullToFile(remote, kind, rel, { mtime = 0, onBytes = null, task = null } = {}) {
    const id = await fsApi.open(kind, rel);
    const seal = kind === "backup" && writeKey ? sealer(writeKey) : null;
    try {
      if (seal) await fsApi.write(id, seal.start());
      const total = await withSync(async (s) => {
        const reader = s.read(remote).getReader();
        let parts = [], held = 0, sum = 0;
        const flush = async () => {
          if (!held) return;
          const out = new Uint8Array(held); let o = 0;
          for (const p of parts) { out.set(p, o); o += p.length; }
          parts = []; held = 0;
          await fsApi.write(id, seal ? await seal.piece(out) : out);
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (task?.cancelled) { reader.cancel().catch(() => {}); throw new Cancelled(); }
          parts.push(value.slice()); held += value.length; sum += value.length;
          onBytes?.(value.length);
          if (held >= 1 << 20) await flush();
        }
        await flush();
        if (seal) await fsApi.write(id, await seal.end());
        return sum;
      });
      await fsApi.close(id, { mtime });
      return total;
    } catch (e) { await fsApi.abort(id).catch(() => {}); throw e; }
  }
  /** A file on disk as a stream for adb push, read in 4 MB pieces. */
  function diskStream(kind, rel, size, onBytes) {
    if (kind === "restore" && readKey) { // a locked backup: opened piece by piece
      const pieces = openPieces(readKey, (o, l) => fsApi.read(kind, rel, o, l));
      return new ReadableStream({
        async pull(ctrl) {
          const { done, value } = await pieces.next();
          if (done) return ctrl.close();
          onBytes?.(value.length); ctrl.enqueue(value);
        },
      }, { highWaterMark: 1 });
    }
    let off = 0;
    return new ReadableStream({
      async pull(ctrl) {
        if (off >= size) return ctrl.close();
        const chunk = await fsApi.read(kind, rel, off, 4 << 20);
        if (!chunk.length) return ctrl.close();
        off += chunk.length; onBytes?.(chunk.length);
        ctrl.enqueue(chunk);
      },
    }, { highWaterMark: 1 });
  }
  async function needCompanion() {
    if (await h.companionAvailable()) return;
    throw new Error("This needs the Andromon Companion on the phone. Open Messages, Contacts or Photos once to install it, then try again.");
  }
  async function listMedia() {
    const p = h.companionInfo()?.permissions || {};
    if (p.MEDIA_IMAGES === false || p.MEDIA_VIDEO === false) throw new Error("The companion doesn't have access to photos and videos (Settings › Apps › Andromon Companion › Permissions on the phone).");
    const [images, videos] = await Promise.all([cc("media.list", { kind: "image" }), cc("media.list", { kind: "video" })]);
    return [...images.map((x) => ({ ...x, kind: "image" })), ...videos.map((x) => ({ ...x, kind: "video" }))].filter((it) => it.path);
  }
  /** Installed user apps: [{pkg, name, version, versionCode, installer}]. */
  async function listApps() {
    const lines = (await sh("pm list packages --user 0 -3 -i --show-versioncode")).split("\n");
    const apps = [];
    for (const l of lines) {
      const m = l.trim().match(/^package:(\S+)(?:\s+versionCode:(\d+))?(?:\s+installer=(\S+))?/);
      if (m && /^[\w.]+$/.test(m[1])) apps.push({ pkg: m[1], name: "", version: "", versionCode: m[2] || "", installer: m[3] && m[3] !== "null" ? m[3] : "" });
    }
    // Version names: one dump of all packages instead of a command per app.
    try {
      const dump = await sh("dumpsys package packages");
      const byPkg = new Map(apps.map((a) => [a.pkg, a]));
      let cur = null;
      for (const line of dump.split("\n")) {
        const p = line.match(/^\s*Package \[([\w.]+)\]/);
        if (p) { cur = byPkg.get(p[1]) || null; continue; }
        const v = cur && line.match(/^\s*versionName=(.*)$/);
        if (v && !cur.version) cur.version = v[1].trim();
      }
    } catch (e) { console.warn("App versions:", e); }
    // Names as the phone shows them, from the companion when it's there.
    try {
      if (await h.companionAvailable()) {
        for (let i = 0; i < apps.length; i += 40) {
          const got = await cc("apps.icons", { pkgs: apps.slice(i, i + 40).map((a) => a.pkg), size: 32 });
          for (const a of apps.slice(i, i + 40)) a.name = String(got?.[a.pkg]?.label || "");
        }
      }
    } catch (e) { console.warn("App names:", e); }
    return apps.sort((a, b) => (a.name || a.pkg).localeCompare(b.name || b.pkg));
  }

  // ---------- progress list (shared by backup and restore) ----------
  function progressList(items) {
    const rows = new Map();
    const box = el("div", { className: "bk-steps" });
    for (const [key, label] of items) {
      const state = el("span", { className: "bk-state", textContent: "·" });
      const text = el("span", { className: "muted small", textContent: "waiting" });
      const row = el("div", { className: "bk-step" }, state, el("b", { textContent: label }), text);
      rows.set(key, { state, text, row, bar: null, kind: "" });
      box.append(row);
    }
    // While a step copies files with a known size, a bar under it shows how far (and the speed).
    const set = (key, kind, text, done, total) => {
      const r = rows.get(key); if (!r) return;
      if (r.kind !== kind) {
        r.kind = kind;
        r.state.className = "bk-state " + kind;
        r.state.replaceChildren(kind === "run" ? spinner() : kind === "ok" ? "✓" : kind === "fail" ? "✕" : kind === "warn" ? "!" : kind === "skip" ? "–" : "·");
      }
      r.text.textContent = text;
      if (kind === "run" && total > 0) {
        if (!r.bar) { r.bar = createProgress({ el, fmtSize }); r.row.append(r.bar.node); }
        r.bar.update("", done, total);
      } else if (r.bar && kind !== "run") { r.bar.node.remove(); r.bar = null; }
    };
    return { box, set };
  }
  /** Runs steps one after another; a failing step is reported and the rest still run. */
  async function runSteps(task, steps, ui) {
    const results = {};
    for (const [key, fn] of steps) {
      if (task.cancelled) { ui.set(key, "skip", "cancelled"); continue; }
      ui.set(key, "run", "working…");
      try {
        const r = await fn((text, done, total) => ui.set(key, "run", text, done, total));
        results[key] = { ok: true, ...r };
        ui.set(key, r?.warn ? "warn" : "ok", r?.summary || "done"); // "warn": done, but not everything made it
      } catch (e) {
        if (e instanceof Cancelled || task.cancelled) { ui.set(key, "skip", "cancelled"); results[key] = { ok: false, error: "cancelled" }; continue; }
        console.warn(`${key}:`, e);
        results[key] = { ok: false, error: errText(e) };
        ui.set(key, "fail", errText(e));
      }
    }
    return results;
  }
  const check = (task) => { if (task.cancelled) throw new Cancelled(); if (h.getAdb() !== task.phone) throw new Error("The phone was disconnected"); };

  // ---------- backup ----------
  const backupSteps = (task, root, facts) => ({
    contacts: async (say) => {
      const list = await cc("contacts.list");
      const { text, photos } = await h.contactsVcf(list, (i, total) => { check(task); say(`photos ${i} of ${total}…`); });
      await writeText("backup", `${root}/contacts.vcf`, text);
      return { file: "contacts.vcf", count: list.length, photos, summary: `${count(list.length, "contact")}${photos ? `, ${n(photos)} with a photo` : ""}` };
    },
    messages: async (say) => {
      const sms = await cc("sms.list");
      let mms = [], mmsError = "";
      try { mms = await cc("mms.list"); } catch (e) { mmsError = /Unknown method/.test(e?.message) ? "MMS need a newer companion" : `MMS couldn't be read (${errText(e)})`; }
      const used = new Set(), files = new Map(); // partId -> relative file
      let saved = 0, failed = 0, bytes = 0;
      const parts = mms.flatMap((m) => (m.parts || []).map((p) => [m, p]));
      for (const [i, [m, p]] of parts.entries()) {
        check(task);
        say(`attachment ${i + 1} of ${parts.length}…`);
        try {
          const r = await cc("mms.part", { partId: p.partId });
          const data = base64ToBytes(r.data);
          const rel = uniqueRel(used, "mms", attachmentName(p, m.id));
          await fsApi.writeFile("backup", `${root}/${rel}`, await sealIf("backup", data), { mtime: m.date });
          files.set(p.partId, rel); saved++; bytes += data.length;
        } catch (e) { console.warn("MMS attachment", p.partId, e); failed++; }
      }
      const xml = buildSmsXml({ sms, mms, nameFor: h.nameFor, fmtDate: (d) => h.fmtDate(d, true), partRef: (_m, p) => (files.has(p.partId) ? { file: files.get(p.partId) } : null) });
      await writeText("backup", `${root}/messages.xml`, xml);
      const warn = failed || mmsError;
      return { file: "messages.xml", sms: sms.length, mms: mms.length, attachments: saved, attachmentsFailed: failed, attachmentBytes: bytes, warn: !!warn,
        summary: `${n(sms.length)} SMS, ${n(mms.length)} MMS, ${count(saved, "attachment")}${failed ? ` (${failed} more couldn't be saved)` : ""}${mmsError ? ` · ${mmsError}` : ""}` };
    },
    calls: async () => {
      const calls = await cc("calls.list");
      await writeText("backup", `${root}/calls.csv`, buildCallsCsv(calls, h.nameFor));
      await writeText("backup", `${root}/calls.xml`, buildCallsXml(calls, h.nameFor, (d) => h.fmtDate(d, true)));
      return { file: "calls.csv", xml: "calls.xml", count: calls.length, summary: count(calls.length, "call") };
    },
    calendar: async () => {
      const { text, count: events, calendars } = await h.calendar().exportIcs({ name: facts.model });
      await writeText("backup", `${root}/calendar.ics`, text);
      return { file: "calendar.ics", count: events, calendars: calendars.length, summary: `${count(events, "event")} in ${count(calendars.length, "calendar")}` };
    },
    apps: async (say) => {
      const apps = await listApps();
      await writeText("backup", `${root}/apps.csv`, "﻿" + toCsv(["Name", "Package", "Version", "Version code", "Installed from"], apps.map((a) => [a.name || a.pkg, a.pkg, a.version, a.versionCode, a.installer])));
      const out = { file: "apps.csv", count: apps.length, apks: 0, apkBytes: 0, summary: `${count(apps.length, "app")} listed` };
      if (!task.opts.apks) return out;
      let failed = 0;
      for (const [i, a] of apps.entries()) {
        check(task);
        say(`installer ${i + 1} of ${apps.length} · ${a.name || a.pkg}`);
        try {
          const paths = (await sh(`pm path --user 0 ${shQuote(a.pkg)}`)).split("\n").map((l) => l.trim()).filter((l) => l.startsWith("package:")).map((l) => l.slice(8));
          if (!paths.length) throw new Error("no APK path");
          const used = new Set();
          for (const p of paths) out.apkBytes += await pullToFile(p, "backup", `${root}/${uniqueRel(used, `apps/${safeName(a.pkg)}`, p.split("/").pop() || "base.apk")}`, { task });
          out.apks++;
        } catch (e) { if (e instanceof Cancelled) throw e; console.warn("APK", a.pkg, e); failed++; }
      }
      out.summary = `${count(apps.length, "app")} listed, ${count(out.apks, "installer")} saved (${fmtSize(out.apkBytes)})${failed ? ` · ${failed} couldn't be copied` : ""}`;
      out.warn = failed > 0;
      return out;
    },
    photos: async (say) => {
      const items = await listMedia();
      const total = items.reduce((s, it) => s + (Number(it.size) || 0), 0);
      const used = new Set(), index = [];
      let done = 0, bytes = 0, failed = 0;
      for (const it of items) {
        check(task);
        const rel = uniqueRel(used, `photos/${safeName(it.album || "No album", "No album")}`, it.name || `${it.kind}-${it.id}`);
        try {
          await pullToFile(it.path, "backup", `${root}/${rel}`, { mtime: it.date, task, onBytes: (b) => { bytes += b; say(`${n(done + 1)} of ${n(items.length)} files`, bytes, total); } });
          index.push({ file: rel, path: it.path, size: it.size, date: it.date, kind: it.kind });
        } catch (e) { if (e instanceof Cancelled) throw e; check(task); console.warn(it.path, e); failed++; }
        done++;
      }
      await writeText("backup", `${root}/photos.json`, JSON.stringify(index));
      return { folder: "photos", index: "photos.json", count: index.length, bytes, failed, warn: failed > 0, summary: `${count(index.length, "file")}, ${fmtSize(bytes)}${failed ? ` · ${failed} couldn't be copied` : ""}` };
    },
  });

  async function runBackup(opts, ui, task) {
    const lock = task.password ? await newLock(task.password) : null;
    writeKey = lock?.key || null;
    try { return await writeBackup(opts, ui, task, lock); } finally { writeKey = null; }
  }
  async function writeBackup(opts, ui, task, lock) {
    const facts = await phoneFacts();
    let root = safeName(`Andromon backup ${facts.model} ${folderStamp()}`);
    for (let i = 2; await fsApi.stat("backup", root); i++) root = safeName(`Andromon backup ${facts.model} ${folderStamp()} (${i})`);
    await fsApi.mkdir("backup", root);
    task.root = root;
    const all = backupSteps(task, root, facts);
    const keys = ["contacts", "messages", "calls", "calendar", "apps", "photos"].filter((k) => opts[k] || (k === "apps" && opts.apks));
    const results = await runSteps(task, keys.map((k) => [k, all[k]]), ui);
    const manifest = {
      format: FORMAT, version: 1, createdAt: new Date().toISOString(), complete: !task.cancelled && Object.values(results).every((r) => r.ok),
      cancelled: !!task.cancelled, app: { name: "Andromon", version: APP_VERSION, companion: h.companionInfo()?.version ?? null },
      phone: facts, items: Object.fromEntries(Object.entries(results).map(([k, r]) => { const { summary, warn, ...rest } = r; return [k, rest]; })),
      notIncluded: ["app data", "settings", "music", "MMS can't be restored"],
    };
    if (lock) {
      // Only what is needed to open it stays readable; the rest of backup.json is sealed too.
      const sealed = await sealBytes(lock.key, enc.encode(JSON.stringify(manifest)));
      await fsApi.writeFile("backup", `${root}/backup.json`, enc.encode(JSON.stringify({ format: FORMAT, version: 1, createdAt: manifest.createdAt, locked: lock.info, sealed: toBase64(sealed) }, null, 2)));
    } else await writeText("backup", `${root}/backup.json`, JSON.stringify(manifest, null, 2));
    return { root, results, manifest };
  }

  // ---------- restore ----------
  const SD = /^\/(?:sdcard|storage\/emulated\/0)\//;
  /** Where a backed-up photo goes on the phone: its old place when that is on shared storage, else Pictures/Restored. */
  function photoTarget(entry, rel) {
    const p = String(entry?.path || "");
    if (SD.test(p) && p.length < 512 && !p.split("/").some((s) => s === ".." || s === ".") && !/[\u0000-\u001f]/.test(p) && !/\/Android\/(data|obb)\//i.test(p)) return p.replace(/^\/sdcard\//, "/storage/emulated/0/");
    const parts = rel.split("/").slice(1); // drop "photos"
    return `/storage/emulated/0/Pictures/Restored/${parts.join("/")}`;
  }
  const restoreSteps = (task, found) => ({
    contacts: async (say) => {
      const list = parseVcf(await readText("restore", "contacts.vcf"));
      const isKnown = makeContactMatcher(await cc("contacts.list"));
      const fresh = list.filter((c) => !isKnown(c));
      const added = fresh.length ? await h.addContacts(fresh, (i, total) => { say(`${n(i)} of ${n(total)}…`); }) : 0;
      h.contactsChanged();
      return { summary: `${count(added, "contact")} added · ${n(list.length - fresh.length)} already on the phone` };
    },
    messages: async (say) => {
      const { sms, mmsCount, bad } = parseSmsXml(await readText("restore", "messages.xml"));
      if (!sms.length) return { summary: `no text messages in the backup${mmsCount ? ` · ${n(mmsCount)} MMS skipped` : ""}` };
      const r = await h.restoreSms(sms, (i, total) => { say(`${n(i)} of ${n(total)}…`); });
      return { warn: r.failed > 0, summary: `${count(r.added, "message")} added · ${n(r.skipped)} already there${r.failed ? ` · ${n(r.failed)} couldn't be stored` : ""}${mmsCount ? ` · ${n(mmsCount)} MMS skipped` : ""}${bad ? ` · ${n(bad)} unreadable` : ""}` };
    },
    calls: async (say) => {
      const file = found.has("calls.csv") ? "calls.csv" : "calls.xml";
      const { calls, bad } = parseCallsFile(await readText("restore", file));
      if (!calls.length) return { summary: "no calls in the backup" };
      const r = await h.restoreCalls(calls, (i, total) => { say(`${n(i)} of ${n(total)}…`); });
      return { warn: r.failed > 0, summary: `${count(r.added, "call")} added · ${n(r.skipped)} already there${r.failed ? ` · ${n(r.failed)} couldn't be stored` : ""}${bad ? ` · ${n(bad)} unreadable` : ""}` };
    },
    calendar: async (say) => {
      const parsed = parseIcs(await readText("restore", "calendar.ics"));
      if (!parsed.events.length) return { summary: "no events in the backup" };
      const cal = h.calendar();
      const writable = await cal.writableCalendars();
      let fallback = task.opts.calendarId;
      if (fallback === "new" || fallback == null) fallback = null;
      const byName = new Map(writable.map((c) => [String(c.name || "").trim().toLowerCase(), c.id]));
      const groups = new Map(); // calendar id -> events
      for (const ev of parsed.events) {
        let id = byName.get(String(ev.calendarName || "").trim().toLowerCase());
        if (id == null) { if (fallback == null) fallback = await cal.createLocal(); id = Number(fallback); }
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(ev);
      }
      const total = { added: 0, skipped: 0, failed: 0 };
      for (const [id, events] of groups) {
        check(task);
        const r = await cal.addEvents(id, events, (i, t) => say(`${n(i)} of ${n(t)}…`));
        for (const k of Object.keys(total)) total[k] += r[k];
      }
      return { warn: total.failed > 0, summary: `${count(total.added, "event")} added · ${n(total.skipped)} already there${total.failed ? ` · ${n(total.failed)} couldn't be added` : ""}` };
    },
    photos: async (say) => {
      let index = [];
      if (found.has("photos.json")) { try { index = JSON.parse(await readText("restore", "photos.json")); } catch {} }
      const onDisk = await fsApi.list("restore", "photos", true);
      const byRel = new Map(onDisk.map((f) => [`photos/${f.rel}`, f]));
      const entries = new Map();
      if (Array.isArray(index)) for (const e of index) { const rel = safeRelPath(e?.file || ""); if (rel.startsWith("photos/") && byRel.has(rel)) entries.set(rel, e); }
      for (const rel of byRel.keys()) if (!entries.has(rel)) entries.set(rel, null); // files without an index entry
      const total = [...entries.keys()].reduce((s, rel) => s + byRel.get(rel).size, 0);
      let done = 0, bytes = 0, skipped = 0, failed = 0;
      const pushed = [], dirs = new Set();
      for (const [rel, entry] of entries) {
        check(task);
        const f = byRel.get(rel), target = photoTarget(entry, rel);
        done++;
        try {
          const dir = target.replace(/\/[^/]*$/, "");
          if (!dirs.has(dir)) { await sh(`mkdir -p ${shQuote(dir)}`); dirs.add(dir); }
          const there = await withSync((s) => s.stat(target)).catch(() => null);
          const size = readKey ? Number(entry?.size) : f.size; // a locked file is bigger on disk than on the phone
          if (there && Number(there.size) === size) { skipped++; bytes += f.size; continue; }
          if (there) { failed++; continue; } // a different file has that name: never overwrite
          const mtime = Math.floor((Number(entry?.date) || f.mtime || Date.now()) / 1000);
          await withSync((s) => s.write({ filename: target, file: diskStream("restore", rel, f.size, (b) => { bytes += b; say(`${n(done)} of ${n(entries.size)} files`, bytes, total); }), permission: 0o660, mtime }));
          pushed.push(target);
        } catch (e) { check(task); console.warn(rel, e); failed++; }
      }
      say("adding to the phone's gallery…");
      for (let i = 0; i < pushed.length; i += 200) await cc("media.scan", { paths: pushed.slice(i, i + 200) }).catch((e) => console.warn("media.scan:", e));
      return { warn: failed > 0, summary: `${count(pushed.length, "file")} copied to the phone · ${n(skipped)} already there${failed ? ` · ${n(failed)} not copied (a different file has that name, or the copy failed)` : ""}` };
    },
    apps: async (say) => {
      const dirs = (await fsApi.list("restore", "apps", false)).filter((d) => d.dir && /^[\w.]+$/.test(d.rel));
      const installed = new Set((await sh("pm list packages --user 0")).split("\n").map((l) => l.trim().replace(/^package:/, "")));
      const names = new Map(found.apps.map((a) => [a.pkg, a.name]));
      let ok = 0, skipped = 0, failed = 0;
      for (const [i, d] of dirs.entries()) {
        check(task);
        const pkg = d.rel, label = names.get(pkg) || pkg;
        if (installed.has(pkg)) { skipped++; continue; }
        say(`${i + 1} of ${dirs.length} · ${label}`);
        try {
          const files = (await fsApi.list("restore", `apps/${pkg}`, false)).filter((f) => !f.dir && /\.apk$/i.test(f.rel));
          if (!files.length) throw new Error("no APK files");
          const parts = [];
          for (const f of files.sort((a, b) => (a.rel === "base.apk" ? -1 : b.rel === "base.apk" ? 1 : a.rel.localeCompare(b.rel)))) {
            const bytes = await readFile("restore", `apps/${pkg}/${f.rel}`);
            parts.push({ bytes, size: bytes.length, split: f.rel.replace(/\.apk$/i, "") });
          }
          await h.installApk(parts, label, pkg, (t, d, tot) => say(`${i + 1} of ${dirs.length} · ${t}`, d, tot));
          ok++;
        } catch (e) { check(task); console.warn("Install", pkg, e); failed++; }
      }
      return { warn: failed > 0, summary: `${count(ok, "app")} installed · ${n(skipped)} already on the phone${failed ? ` · ${n(failed)} couldn't be installed` : ""} (without their data)` };
    },
  });

  // ---------- dialogs ----------
  function dialog(title) {
    const body = el("div", {});
    const modal = el("div", { className: "modal" }, el("div", { className: "card pd-dialog wide" }, el("h2", { textContent: title }), body));
    document.body.append(modal);
    return { modal, body, close: () => modal.remove() };
  }

  /** Asks for a locked backup's password until it is right (or the person gives up). Resolves to the key or null. */
  function askPassword(info) {
    return new Promise((resolve) => {
      const d = dialog("This backup is locked");
      const input = el("input", { type: "password", className: "bk-pass", placeholder: "Password", autocomplete: "off" });
      const note = el("div", { className: "muted small", textContent: "Type the password that was set when the backup was made." });
      const ok = el("button", { className: "btn primary", type: "button", textContent: "Open" });
      const no = el("button", { className: "btn", type: "button", textContent: "Cancel" });
      const finish = (key) => { d.close(); resolve(key); };
      ok.onclick = async () => {
        if (!input.value) return input.focus();
        busy(ok, true, "Checking…");
        try { const key = await unlock(info, input.value); if (key) return finish(key); note.textContent = "That password isn't right. Try again."; input.select(); }
        catch (e) { note.textContent = errText(e); }
        finally { if (ok.isConnected) busy(ok, false); }
      };
      no.onclick = () => finish(null);
      input.onkeydown = (e) => { if (e.key === "Enter") ok.click(); if (e.key === "Escape") no.click(); };
      d.body.append(input, note, el("div", { className: "toolbar", style: "margin:12px 0 0" }, ok, no));
      input.focus();
    });
  }

  // ---------- restore: pick a backup, choose what to put back, restore (steps on the page) ----------
  // Opens the Backup page on Restore and asks for a backup folder.
  async function openRestore() { mode = "restore"; rsStep = 0; await renderCard(); await pickBackup(); }

  /** Asks for a backup folder and reads what it holds into `rst`. */
  async function pickBackup() {
    if (!fsApi) return showError("Restoring a backup needs the Andromon desktop app.");
    if (job) return toast("A backup or restore is already running");
    clearError();
    const picked = await fsApi.pickBackup();
    if (!picked) return;
    let m;
    try { m = JSON.parse(picked.manifest); } catch { m = null; }
    readKey = null;
    if (m?.locked && (m.format === FORMAT) && typeof m.sealed === "string") {
      const key = await askPassword(m.locked);
      if (!key) return;
      try { m = JSON.parse(new TextDecoder().decode(await openBytes(key, fromBase64(m.sealed)))); }
      catch { throw new Error("This backup's backup.json is damaged, so it can't be opened."); }
      readKey = key;
    }
    // "droiddesk-backup": made before the app was renamed from Droid Desk
    if (!m || (m.format !== FORMAT && m.format !== "droiddesk-backup") || typeof m.items !== "object" || !m.items) throw new Error("That file isn't an Andromon backup (choose the backup.json inside a backup folder).");
    const files = await fsApi.list("restore", "", false);
    const found = new Set(files.map((f) => f.rel));
    found.apps = [];
    if (found.has("apps.csv")) {
      try {
        found.apps = parseCsv(await readText("restore", "apps.csv")).slice(1).map((r) => ({ name: String(r[0] || ""), pkg: String(r[1] || ""), version: String(r[2] || ""), installer: String(r[4] || "") })).filter((a) => /^[\w.]+$/.test(a.pkg));
      } catch (e) { console.warn("apps.csv:", e); }
    }
    const apkDirs = found.has("apps") ? (await fsApi.list("restore", "apps", false)).filter((d) => d.dir).length : 0;
    useBackup(m, picked, found, apkDirs);
  }

  /** Shows what an opened backup holds, on the Restore steps (step 2). */
  function useBackup(m, picked, found, apkDirs) {
    const it = m.items, num = (v) => (isFinite(Number(v)) ? n(v) : "?");
    const rows = [
      ["contacts", "Contacts", found.has("contacts.vcf"), `${num(it.contacts?.count)} contacts`, "Ones already on the phone are skipped"],
      ["messages", "Text messages", found.has("messages.xml"), `${num(it.messages?.sms)} SMS`, `Ones already on the phone are skipped${Number(it.messages?.mms) ? `; the ${num(it.messages.mms)} MMS stay in the backup only` : ""}`],
      ["calls", "Call log", found.has("calls.csv") || found.has("calls.xml"), `${num(it.calls?.count)} calls`, "Ones already on the phone are skipped"],
      ["calendar", "Calendar", found.has("calendar.ics"), `${num(it.calendar?.count)} events`, "Added to the calendar with the same name, or the one you choose"],
      ["photos", "Photos and videos", found.has("photos"), `${num(it.photos?.count)} files${isFinite(Number(it.photos?.bytes)) ? `, ${fmtSize(it.photos.bytes)}` : ""}`, "Copied back to where they were, then added to the gallery"],
      ["apps", "Apps", apkDirs > 0, `${n(apkDirs)} installers`, "Apps already on the phone are skipped; apps come back empty (no data, no logins)"],
    ];
    rst = { m, picked, found, apkDirs, rows, chosen: new Set(rows.filter((r) => r[2] && r[0] !== "apps").map((r) => r[0])), calId: "new", cals: null };
    rsStep = 1;
    renderCard();
  }

  /** The three restore steps, built from `rst`. Returns { panes, ready, start }. */
  function restorePanes() {
    const head = (title, ...right) => el("div", { className: "bk-head" }, el("h2", { textContent: title }), el("span", { className: "pd-grow" }), ...right);
    const pick = el("button", { className: "btn" + (rst ? "" : " primary"), type: "button" }, icon("folder-open"), el("span", { textContent: rst ? "Choose another…" : "Choose a backup…" }));
    pick.classList.add("bk-ibtn");
    pick.onclick = () => pickBackup().catch(showError);
    // 1. Which backup
    let info;
    if (rst) {
      const { m, picked } = rst, when = new Date(m.createdAt), phone = m.phone && typeof m.phone === "object" ? m.phone : {};
      const warn = m.cancelled ? "This backup was cancelled before it finished" : m.complete === false ? "Some parts of this backup failed" : "";
      info = el("div", { className: "bk-picked" }, icon(readKey ? "lock" : "archive"),
        el("span", { className: "bk-picked-t" },
          el("b", { textContent: `${String(phone.model || "A phone").slice(0, 80)}${phone.android ? ` · Android ${String(phone.android).slice(0, 20)}` : ""}` }),
          el("span", { className: "sub", textContent: `Made ${isFinite(when) ? when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "at an unknown time"} · ${picked.name}` }),
          warn ? el("span", { className: "sub bk-warn", textContent: warn }) : ""));
    } else info = el("div", { className: "empty bk-pick-empty", textContent: "Choose the folder of a backup made by Andromon (its backup.json). Locked backups ask for their password." });
    const p1 = el("div", { className: "bk-pane" }, head("Which backup", pick), info);
    // 2. What to put back
    const rsCount = el("span", { className: "bk-count", textContent: rst ? `${rst.chosen.size} chosen` : "" });
    const tiles = rst ? rst.rows.map(([key, label, present, count, note]) => {
      const box = el("input", { type: "checkbox", className: "bk-cb", checked: rst.chosen.has(key), disabled: !present });
      box.onchange = () => {
        if (box.checked) rst.chosen.add(key); else rst.chosen.delete(key);
        rsCount.textContent = `${rst.chosen.size} chosen`;
        calRow.hidden = !rst.chosen.has("calendar"); if (key === "calendar") loadCals();
        rw?.paint();
      };
      return el("label", { className: "bk-tile" + (present ? "" : " off") }, box,
        el("span", { className: "bk-ti" }, icon(PART_ICON[key] || "archive")),
        el("span", { className: "bk-tt" }, el("b", { textContent: label }), el("span", { className: "sub", textContent: present ? `${count} · ${note}` : "Not in this backup" })),
        el("span", { className: "bk-tick" }, icon("check")));
    }) : [];
    const calPick = el("select", {}, el("option", { value: "new", textContent: "A new calendar kept only on the phone (“Andromon”)" }));
    calPick.onchange = () => { if (rst) rst.calId = calPick.value; };
    const calRow = el("div", { className: "bk-opt", hidden: !rst?.chosen.has("calendar") }, el("span", { className: "bk-oi" }, icon("calendar")),
      el("span", { className: "bk-ot" }, el("b", { textContent: "Calendar for events" }), el("span", { className: "sub", textContent: "For events whose calendar isn't on this phone" })), calPick);
    const loadCals = async () => {
      if (!rst || calRow.hidden) return;
      try {
        if (!rst.cals) { if (!(await h.companionAvailable())) return; rst.cals = await h.calendar().writableCalendars(); }
        calPick.replaceChildren(el("option", { value: "new", textContent: "A new calendar kept only on the phone (“Andromon”)" }),
          ...rst.cals.map((c) => el("option", { value: String(c.id), textContent: `${c.name || "Calendar"}${c.account ? ` (${c.account})` : ""}` })));
        if (rst.calId === "new") { const pref = rst.cals.find((c) => c.primary) || rst.cals[0]; if (pref) rst.calId = String(pref.id); }
        calPick.value = rst.calId;
      } catch (e) { console.warn("Calendars:", e); }
    };
    loadCals();
    const apps = rst?.found.apps || [];
    const appList = apps.length ? el("details", { className: "bk-apps" }, el("summary", { textContent: `Apps that were installed (${apps.length})${rst.apkDirs ? "" : ": installers weren't saved, so this is a list to reinstall from"}` }),
      el("div", { className: "bk-applist" }, ...apps.slice(0, 500).map((a) => el("div", {}, el("span", { textContent: a.name || a.pkg }), el("span", { className: "sub mono", textContent: `${a.pkg}${a.version ? ` · ${a.version}` : ""}${a.installer === "com.android.vending" ? " · Play Store" : ""}` }))))) : "";
    const p2 = el("div", { className: "bk-pane" }, head("What to put back", rsCount),
      el("div", { className: "bk-tiles" }, ...tiles), calRow, appList,
      el("div", { className: "bk-note" }, icon("info"), el("span", { textContent: "Nothing on the phone is deleted or replaced. A backup can't bring back what apps keep inside themselves (chats, game progress, logins), MMS, or phone settings." })));
    // 3. Restore
    const summary = el("div", { className: "bk-sum" });
    const status = el("div", { className: "bk-status" });
    const go = el("button", { className: "btn primary bk-go", type: "button" }, icon("archive-restore"), el("span", { textContent: "Restore now" }));
    const stop = el("button", { className: "btn", type: "button", textContent: "Cancel", hidden: true });
    stop.onclick = () => { if (job) { job.cancelled = true; stop.disabled = true; stop.textContent = "Stopping…"; } };
    go.onclick = async () => {
      if (!rst) return;
      const keys = rst.rows.map((r) => r[0]).filter((k) => rst.chosen.has(k));
      if (!keys.length) return toast("Pick what to restore first");
      if (!h.getAdb()) return showError("Connect the phone first.");
      clearError();
      const task = (job = { cancelled: false, phone: h.getAdb(), card: true, opts: { calendarId: rst.calId === "new" ? "new" : Number(rst.calId) } });
      go.hidden = true; stop.hidden = false; rw?.lock(true); modeLock(true);
      const ui = progressList(rst.rows.filter((r) => keys.includes(r[0])).map((r) => [r[0], r[1]]));
      status.replaceChildren(ui.box);
      try {
        if (keys.some((k) => k !== "apps")) await needCompanion();
        const steps = restoreSteps(task, rst.found);
        const results = await runSteps(task, keys.map((k) => [k, steps[k]]), ui);
        const bad = Object.values(results).filter((r) => !r.ok || r.warn).length;
        status.append(el("p", { className: "muted", textContent: task.cancelled ? "Stopped. What was already restored stays on the phone." : bad ? "Finished, with problems in the parts marked ! or ✕. Running the restore again is safe: what is already on the phone is skipped." : "Everything chosen was restored." }));
        toast(task.cancelled ? "Restore stopped" : bad ? "Restore finished with problems" : "Restore finished");
      } catch (e) { showError(e); status.append(el("p", { className: "muted", textContent: errText(e) })); }
      finally { job = null; stop.hidden = true; stop.disabled = false; stop.textContent = "Cancel"; go.hidden = false; rw?.lock(false); modeLock(false); }
    };
    const p3 = el("div", { className: "bk-pane" }, head("Restore"), summary, el("div", { className: "bk-acts" }, go, stop), status);
    const paintSummary = () => {
      if (!rst) return summary.replaceChildren();
      const keys = rst.rows.filter((r) => rst.chosen.has(r[0]));
      summary.replaceChildren(
        el("div", { className: "bk-sum-row" }, el("span", { className: "sub", textContent: "From" }), el("b", { textContent: rst.picked.name })),
        el("div", { className: "bk-sum-row" }, el("span", { className: "sub", textContent: "Puts back" }), el("div", { className: "bk-chips" }, ...keys.map(([k, label, , count]) => el("span", { className: "bk-chip" }, icon(PART_ICON[k] || "archive"), el("span", { textContent: `${label} · ${count}` }))))));
    };
    return { panes: [p1, p2, p3], ready: (i) => (i === 0 ? !!rst : i === 1 ? !!rst && rst.chosen.size > 0 : false), paintSummary };
  }

  // ---------- the card on the Overview ----------
  const partOpts = () => ({ ...Object.fromEntries(PARTS.map((p) => [p[0], p[3]])), ...lsGet(OPTS_KEY, {}) });
  async function renderCard() {
    const card = $("backupCard"); if (!card) return;
    if (!h.getAdb()) { card.hidden = true; return; }
    card.hidden = false;
    if (job?.card) return; // a backup is showing its progress here
    if (!fsApi) {
      card.replaceChildren(el("div", { className: "card" }, el("h2", { textContent: "Back up this phone" }), el("p", { className: "muted", style: "margin:0", textContent: "Backups, restore and the automatic photo copy need the Andromon desktop app (they write to a folder on this computer)." })));
      return;
    }
    const [folder, photoFolder] = await Promise.all([fsApi.get("backup").catch(() => null), fsApi.get("photos").catch(() => null)]);
    const opts = partOpts();
    const boxes = new Map();
    const est = el("span", { className: "sub" });
    const showEstimate = async () => {
      if (!boxes.get("photos").checked) { est.textContent = ""; return; }
      if (estimate) { est.textContent = `${n(estimate.count)} files, about ${fmtSize(estimate.bytes)} on this computer`; return; }
      est.textContent = "working out the size…";
      try {
        if (!(await h.companionAvailable())) { if (boxes.get("photos")?.checked) est.textContent = "size unknown until the companion is installed (open Photos once)"; return; }
        const items = await listMedia();
        estimate = { count: items.length, bytes: items.reduce((s, it) => s + (Number(it.size) || 0), 0) };
        if (boxes.get("photos")?.checked) est.textContent = `${n(estimate.count)} files, about ${fmtSize(estimate.bytes)} on this computer`;
      } catch (e) { if (boxes.get("photos")?.checked) est.textContent = errText(e); }
    };
    const chosenCount = el("span", { className: "bk-count" });
    let allBtn = null;
    const paintCount = () => {
      const k = [...boxes.values()].filter((b) => b.checked).length;
      chosenCount.textContent = `${k} of ${boxes.size}`;
      if (allBtn) allBtn.textContent = k === boxes.size ? "None" : "All";
      bw?.paint();
    };
    let bw = null; // the Back up steps
    // What to back up: a tile per part, a real checkbox inside so keyboard and screen readers work as usual.
    const tiles = PARTS.map(([key, label]) => {
      const box = el("input", { type: "checkbox", className: "bk-cb", checked: !!opts[key] });
      boxes.set(key, box);
      box.onchange = () => {
        if (key === "apks" && box.checked) boxes.get("apps").checked = true;
        if (key === "apps" && !box.checked) boxes.get("apks").checked = false;
        lsSet(OPTS_KEY, Object.fromEntries([...boxes].map(([k, b]) => [k, b.checked])));
        paintCount();
        if (key === "photos") showEstimate();
      };
      return el("label", { className: "bk-tile" }, box,
        el("span", { className: "bk-ti" }, icon(PART_ICON[key])),
        el("span", { className: "bk-tt" }, el("b", { textContent: label }), el("span", { className: "sub", textContent: PART_NOTE[key] }), key === "photos" ? est : ""),
        el("span", { className: "bk-tick" }, icon("check")));
    });
    allBtn = el("button", { className: "btn sm", type: "button", textContent: "All" });
    paintCount();
    allBtn.onclick = () => {
      const on = ![...boxes.values()].every((b) => b.checked);
      for (const b of boxes.values()) b.checked = on;
      lsSet(OPTS_KEY, Object.fromEntries([...boxes].map(([k, b]) => [k, b.checked])));
      paintCount(); showEstimate();
    };

    // Lock with a password: asked each time; remembered (by the system's keychain) only when wanted,
    // which scheduled backups need.
    let locked = !!lsGet(LOCK_KEY, false);
    const pass1 = el("input", { type: "password", className: "bk-pass", placeholder: "Password (8 characters or more)", autocomplete: "new-password" });
    const pass2 = el("input", { type: "password", className: "bk-pass", placeholder: "The same again", autocomplete: "new-password" });
    const remember = el("input", { type: "checkbox", checked: await fsApi.secretHas().catch(() => false) });
    const passHintSlot = el("div");
    const passRow = el("div", { className: "bk-lock", hidden: !locked }, el("div", { className: "bk-pass2" }, pass1, pass2), passHintSlot,
      el("label", { className: "bk-part" }, remember, el("span", {}, el("b", { textContent: "Remember it on this computer" }),
        el("span", { className: "sub", textContent: "Kept encrypted by the system's keychain; needed for backups that run by themselves" }))),
      el("div", { className: "sub bk-warn", textContent: "Without the password the backup can't be opened, by anyone. Keep it somewhere safe: it can't be recovered." }));
    const lockSw = makeSwitch(locked, (v) => { locked = v; lsSet(LOCK_KEY, v); passRow.hidden = !v; if (v) setTimeout(() => pass1.focus(), 0); setTimeout(() => bw?.paint(), 0); return v; });
    const passOk = () => !locked || (pass1.value.length >= 8 && pass1.value === pass2.value);
    const passHint = el("div", { className: "sub bk-passhint" });
    pass1.oninput = pass2.oninput = () => {
      passHint.textContent = !pass1.value ? "" : pass1.value.length < 8 ? `${8 - pass1.value.length} more character${8 - pass1.value.length === 1 ? "" : "s"}` : pass2.value && pass1.value !== pass2.value ? "The two passwords aren't the same" : pass2.value ? "✓ The passwords match" : "";
      bw?.paint();
    };
    remember.onchange = () => { if (!remember.checked) fsApi.secretSet("").catch(() => {}); };
    const sched = el("select", {}, ...[["off", "Only when I click Back up"], ["day", "Every day"], ["week", "Every week"], ["month", "Every month"]].map(([v, t]) => el("option", { value: v, textContent: t })));
    sched.value = lsGet(SCHED_KEY, "off");
    sched.onchange = () => { lsSet(SCHED_KEY, sched.value); if (sched.value !== "off") toast("The next backup runs when this phone connects and the last one is older than that"); };

    // Where backups go: the folder as a chip, with change and open as icon buttons.
    const folderText = el("span", { className: "bk-path", textContent: folder ? folder.path + (folder.exists ? "" : "  (not found: choose it again)") : "No folder chosen yet" });
    const choose = iconBtn(folder ? "folder-open" : "folder-plus", folder ? "Change folder: where new backups are saved" : "Choose folder: where backups are saved", async () => { if (await fsApi.choose("backup")) renderCard(); });
    const openBtn = iconBtn("arrow-right", "Open the folder: show the backups on this computer", () => fsApi.reveal("backup", ""));
    openBtn.hidden = !folder?.exists;
    const start = el("button", { className: "btn primary bk-go", type: "button" }, icon("archive"), el("span", { textContent: "Back up now" }));
    // Back up or Restore: the steps below follow this switch.
    const modeBtn = (id, label, ic) => {
      const b = el("button", { type: "button", role: "tab", className: mode === id ? "on" : "" }, icon(ic), el("span", { textContent: label }));
      b.setAttribute("aria-selected", String(mode === id));
      b.onclick = () => { if (mode !== id && !job) { mode = id; renderCard(); } };
      return b;
    };
    const restore = modeBtn("restore", "Restore", "archive-restore");
    const modeSeg = el("div", { className: "seg bk-mode", role: "tablist" }, modeBtn("backup", "Back up", "archive"), restore);
    modeLock = (on) => { for (const b of modeSeg.children) b.disabled = on; };
    const status = el("div", { className: "bk-status" });
    const setBusy = (on) => {
      start.disabled = choose.disabled = lockSw.disabled = allBtn.disabled = on;
      for (const b of boxes.values()) b.disabled = on;
      modeLock(on); bw?.lock(on);
      card.classList.toggle("bk-busy", on);
    };
    start.onclick = async () => {
      if (job) return toast("A backup or restore is already running");
      if (autoJob) return toast("New photos are being copied right now. Try again when that has finished.");
      clearError();
      const chosen = Object.fromEntries([...boxes].map(([k, b]) => [k, b.checked]));
      if (!Object.values(chosen).some(Boolean)) return toast("Pick what to back up first");
      let password = "";
      if (locked) {
        password = pass1.value;
        if (password.length < 8) { pass1.focus(); return toast("The password needs 8 characters or more"); }
        if (password !== pass2.value) { pass2.focus(); return toast("The two passwords aren't the same"); }
      }
      try {
        if (locked && remember.checked) await fsApi.secretSet(password);
        let f = await fsApi.get("backup");
        if (!f?.exists) f = await fsApi.choose("backup");
        if (!f) return;
        folderText.textContent = f.path; openBtn.hidden = false;
        if (Object.entries(chosen).some(([k, v]) => v && k !== "apps" && k !== "apks")) await needCompanion();
      } catch (e) { return showError(e); }
      const task = (job = { cancelled: false, phone: h.getAdb(), opts: chosen, card: true, password });
      pass1.value = pass2.value = "";
      const labels = { contacts: "Contacts", messages: "Messages", calls: "Call log", calendar: "Calendar", apps: chosen.apks ? "Apps and installers" : "List of apps", photos: "Photos and videos" };
      const ui = progressList(["contacts", "messages", "calls", "calendar", "apps", "photos"].filter((k) => chosen[k] || (k === "apps" && chosen.apks)).map((k) => [k, labels[k]]));
      const stop = el("button", { className: "btn sm", type: "button", textContent: "Cancel" });
      stop.onclick = () => { task.cancelled = true; stop.disabled = true; stop.textContent = "Stopping…"; };
      status.replaceChildren(ui.box, el("div", { className: "toolbar", style: "margin:10px 0 0" }, stop));
      setBusy(true);
      try {
        const { root, results } = await runBackup(chosen, ui, task);
        const bad = Object.values(results).filter((r) => !r.ok || r.warn).length;
        const show = el("button", { className: "btn sm", type: "button", textContent: "Show the backup folder" });
        show.onclick = () => fsApi.reveal("backup", root).catch(showError);
        status.append(el("p", { className: "muted", textContent: task.cancelled ? `Cancelled. What was saved so far is in “${root}”.` : bad ? `Finished, but ${bad} part${bad === 1 ? "" : "s"} had problems (marked ! or ✕ above). The rest is in “${root}”.` : `Done. Saved in “${root}”.` }), show);
        stop.remove();
        toast(task.cancelled ? "Backup cancelled" : bad ? "Backup finished with problems" : "Backup finished");
      } catch (e) { showError(e); status.append(el("p", { className: "muted", textContent: `The backup stopped: ${errText(e)}` })); stop.remove(); }
      finally {
        job = null;
        if (start.isConnected) setBusy(false);
        if (!task.cancelled) { markBackedUp(); paintLast(); }
      }
    };

    // The top: this phone, when it was last backed up here, where backups go, and the two actions.
    const lastLine = el("span", { className: "bk-last" });
    const paintLast = () => {
      const t = lsGet(LAST_KEY, {})[serialOf()];
      const when = sched.value === "off" ? "" : ` · backs up by itself ${{ day: "every day", week: "every week", month: "every month" }[sched.value]}`;
      lastLine.textContent = (t ? `Last backup ${ago(t)}` : "Not backed up to this computer yet") + when;
    };
    sched.addEventListener("change", paintLast);
    paintLast();
    const phoneName = el("span", { textContent: "this phone" });
    phoneFacts().then((f) => { phoneName.textContent = f.model; }).catch(() => {});
    const info = iconBtn("info", `What isn't backed up: ${NOT_INCLUDED.replace(/^Not included:\s*/, "")}`, null, { cls: "fx-ib" });

    const autoNote = el("div", { className: "sub", id: "bkAutoNote", textContent: lastAuto });
    const autoOn = !!(h.autoPhotosOn?.() && photoFolder);

    passHintSlot.replaceWith(passHint);
    const head = (title, ...right) => el("div", { className: "bk-head" }, el("h2", { textContent: title }), ...right);

    // Back up, in three steps: what, where and how, then back up (with a summary of the choices).
    const summary = el("div", { className: "bk-sum" });
    const paintSummary = () => {
      const chosen = PARTS.filter(([k]) => boxes.get(k).checked);
      const f = folderText.textContent.trim();
      summary.replaceChildren(
        el("div", { className: "bk-sum-row" }, el("span", { className: "sub", textContent: "Saves" }), el("div", { className: "bk-chips" }, ...chosen.map(([k, label]) => el("span", { className: "bk-chip" }, icon(PART_ICON[k]), el("span", { textContent: label }))))),
        el("div", { className: "bk-sum-row" }, el("span", { className: "sub", textContent: "Into" }), el("b", { className: "bk-sum-path", textContent: /^No folder chosen/.test(f) ? "A folder you choose when it starts" : f })),
        el("div", { className: "bk-sum-row" }, el("span", { className: "sub", textContent: "Locked" }), el("b", { textContent: locked ? "Yes, with a password (AES-256)" : "No" })),
        el("div", { className: "bk-sum-row" }, el("span", { className: "sub", textContent: "By itself" }), el("b", { textContent: sched.options[sched.selectedIndex]?.textContent || "" })));
    };
    const bPanes = [
      el("div", { className: "bk-pane" },
        head("What to back up", chosenCount, el("span", { className: "pd-grow" }), allBtn, info),
        el("div", { className: "bk-tiles" }, ...tiles)),
      el("div", { className: "bk-pane" },
        head("Where, and how"),
        el("div", { className: "bk-folder" }, icon("folder"), folderText, group(choose, openBtn)),
        el("div", { className: "bk-opts" },
          el("div", { className: "bk-opt" }, el("span", { className: "bk-oi" }, icon("lock")),
            el("span", { className: "bk-ot" }, el("b", { textContent: "Lock with a password" }), el("span", { className: "sub", textContent: "Every file is encrypted (AES-256) before it is written" })), lockSw),
          passRow,
          el("div", { className: "bk-opt" }, el("span", { className: "bk-oi" }, icon("alarm-clock")),
            el("span", { className: "bk-ot" }, el("b", { textContent: "Back up by itself" }), el("span", { className: "sub", textContent: "When this phone connects and the last backup is older" })), sched))),
      el("div", { className: "bk-pane" },
        head("Back up"), summary, el("div", { className: "bk-acts" }, start), status),
    ];
    const r = mode === "restore" ? restorePanes() : null;
    rw = null;
    const wiz = mode === "restore"
      ? (rw = makeWizard({ el, icon, steps: [["Which backup", "Pick its folder"], ["What to put back", "Choose the parts"], ["Restore", "Put it on the phone"]],
        panes: r.panes, ready: r.ready, step: rsStep, onStep: (i) => { rsStep = i; if (i === 2) r.paintSummary(); } }))
      : (bw = makeWizard({ el, icon, steps: [["What", "Choose what to save"], ["Where and how", "Folder, password, schedule"], ["Back up", "Check and start"]],
        panes: bPanes, ready: (i) => (i === 0 ? [...boxes.values()].some((b) => b.checked) : i === 1 ? passOk() : false), step: bkStep,
        onStep: (i) => { bkStep = i; if (i === 2) paintSummary(); } }));
    if (mode === "restore" && rsStep === 2) r.paintSummary();
    if (mode === "backup" && bkStep === 2) paintSummary();

    card.replaceChildren(
      el("div", { className: "card bk-hero" },
        el("div", { className: "bk-hero-top" },
          el("div", { className: "bk-hero-text" },
            el("h2", {}, mode === "restore" ? "Restore to " : "Back up ", phoneName),
            lastLine),
          modeSeg)),
      el("div", { className: "card bk-wizard" }, wiz.node),
      el("div", { className: "card bk-mini bk-photo" },
        el("span", { className: "bk-mini-ic" }, icon("images")),
        el("div", { className: "bk-photo-t" },
          el("div", { className: "bk-photo-h" }, el("b", { textContent: "Automatic photo copy" }), el("span", { className: "bk-pill" + (autoOn ? " on" : ""), textContent: autoOn ? "On" : "Off" })),
          el("span", { className: "sub", textContent: photoFolder ? `New photos and videos go to ${photoFolder.path}, for example each time the phone connects.` : "Copies new photos and videos to this computer. Choose its folder in Settings › Phone link." }),
          autoNote),
        group(
          iconBtn("timer", "Automations: set when photos are copied", () => h.showAutomations?.()),
          iconBtn("sliders-horizontal", "Settings: change the photo folder", () => h.showSettings()))));
    if (boxes.get("photos").checked) showEstimate();
  }

  // ---------- automatic photo copy ----------
  function autoToast() {
    let box = $("bkAutoToast");
    if (!box) { box = el("div", { className: "bk-toast", id: "bkAutoToast", hidden: true }); document.body.append(box); }
    return box;
  }
  const setAutoNote = (text) => { lastAuto = text; const note = $("bkAutoNote"); if (note) note.textContent = text; };

  // `force`: asked for by an automation (./automations.js), so the old switch doesn't matter.
  async function autoPhotos({ manual = false, force = false } = {}) {
    if (!fsApi || autoJob || (!force && !lsGet(AUTO_KEY, false))) return;
    const phone = h.getAdb(); if (!phone) return;
    if (job) return; // a full backup is running; the next connection catches up
    const task = (autoJob = { cancelled: false, phone });
    const box = autoToast();
    const alive = () => !task.cancelled && h.getAdb() === phone;
    try {
      const folder = await fsApi.get("photos");
      if (!folder?.exists) { setAutoNote("Automatic photo copy is on, but its folder wasn't found. Choose the folder again."); return; }
      if (!(await h.companionAvailable())) { setAutoNote("Automatic photo copy is waiting for the Andromon Companion (open Photos once to install it)."); return; }
      const facts = await phoneFacts();
      const serial = /^[\w.:-]{1,64}$/.test(facts.serial) ? facts.serial : "";
      if (!serial) { setAutoNote("Automatic photo copy: this phone has no usable serial number."); return; }
      const items = await listMedia();
      if (!alive()) return;
      // One folder per phone. The record says what was copied; the folder says what is really there.
      const root = safeName(`${facts.model} (${serial.replace(/[^\w.-]/g, "_")})`);
      const record = (await fsApi.recordGet(serial)) || {};
      const known = record.items && typeof record.items === "object" ? record.items : {};
      const disk = new Map((await fsApi.list("photos", root, true)).map((f) => [f.rel.toLowerCase(), f.size]));
      const used = new Set(disk.keys());
      const next = {}, todo = [];
      for (const it of items) {
        const key = `${it.kind}:${it.id}`, rec = known[key];
        if (rec && rec.size === it.size && rec.date === it.date && typeof rec.rel === "string" && disk.get(rec.rel.toLowerCase()) === it.size) { next[key] = rec; continue; }
        // Not in the record (or the record is gone): a file with this album, name and size counts as copied.
        const plain = `${safeName(it.album || "No album", "No album")}/${safeName(it.name || `${it.kind}-${it.id}`)}`;
        if (disk.get(plain.toLowerCase()) === it.size) { next[key] = { size: it.size, date: it.date, rel: plain }; continue; }
        todo.push(it);
      }
      const save = () => fsApi.recordSet(serial, { v: 1, model: facts.model, folder: root, updatedAt: Date.now(), items: next }).catch((e) => console.warn("Photo record:", e));
      if (!todo.length) { await save(); setAutoNote(`Photos are up to date (${n(items.length)} on the phone, checked ${new Date().toLocaleTimeString([], { timeStyle: "short" })}).`); if (manual) toast("No new photos to copy"); return; }
      const total = todo.reduce((s, it) => s + (Number(it.size) || 0), 0);
      let done = 0, bytes = 0, failed = 0;
      const bar = createProgress({ el, fmtSize });
      const stop = el("button", { className: "btn sm", type: "button", textContent: "Stop" });
      stop.onclick = () => { task.cancelled = true; stop.disabled = true; };
      box.replaceChildren(bar.node, stop); box.hidden = false;
      const draw = () => bar.update(`Copying new photos… ${n(Math.min(done + 1, todo.length))} of ${n(todo.length)}`, bytes, total);
      draw();
      for (const it of todo) {
        if (!alive()) break;
        const rel = uniqueRel(used, safeName(it.album || "No album", "No album"), it.name || `${it.kind}-${it.id}`);
        try {
          await pullToFile(it.path, "photos", `${root}/${rel}`, { mtime: it.date, task, onBytes: (b) => { bytes += b; draw(); } });
          next[`${it.kind}:${it.id}`] = { size: it.size, date: it.date, rel };
        } catch (e) { if (!alive()) break; console.warn("Photo copy:", it.path, e); failed++; }
        done++; draw();
        if (done % 25 === 0) await save();
      }
      await save();
      const copied = done - failed;
      const summary = `${copied === 1 ? "1 new photo or video" : `${n(copied)} new photos and videos`} copied to “${folder.name}”${failed ? ` · ${n(failed)} failed (they'll be tried again next time)` : ""}${!alive() ? " · stopped early" : ""}`;
      setAutoNote(`${summary} · ${new Date().toLocaleTimeString([], { timeStyle: "short" })}`);
      const shut = el("button", { className: "btn sm", type: "button", textContent: "OK" });
      const showBtn = el("button", { className: "btn sm", type: "button", textContent: "Show" });
      showBtn.onclick = () => fsApi.reveal("photos", root).catch(showError);
      shut.onclick = () => { box.hidden = true; };
      box.replaceChildren(el("span", { textContent: summary }), showBtn, shut);
      setTimeout(() => { if (box.contains(shut)) box.hidden = true; }, 12000);
    } catch (e) {
      console.warn("Automatic photo copy:", e);
      setAutoNote(`Automatic photo copy didn't run: ${errText(e)}`);
      box.hidden = true;
    } finally { autoJob = null; }
  }

  // ---------- backups that run by themselves ----------
  const serialOf = () => String(h.getAdb()?.serial || "");
  function markBackedUp() { const last = lsGet(LAST_KEY, {}); last[serialOf()] = Date.now(); lsSet(LAST_KEY, last); }
  // `force`: asked for by an automation (./automations.js): back up now, whatever the schedule says.
  async function scheduledBackup({ force = false } = {}) {
    const every = EVERY[lsGet(SCHED_KEY, "off")];
    const phone = h.getAdb();
    if (!fsApi || (!every && !force) || !phone || job || autoJob) return;
    const last = lsGet(LAST_KEY, {})[serialOf()] || 0;
    if (!force && Date.now() - last < every) return;
    const folder = await fsApi.get("backup").catch(() => null);
    if (!folder?.exists) return toast("A scheduled backup is due, but its folder wasn't found. Choose it again on the Backup page.");
    let password = "";
    if (lsGet(LOCK_KEY, false)) {
      password = await fsApi.secretGet().catch(() => "");
      if (!password) return toast("A scheduled backup is due, but it's set to be locked and the password isn't remembered. Back up once from the Backup page with “Remember it” ticked.");
    }
    const opts = Object.fromEntries(Object.entries(partOpts()).map(([k, v]) => [k, !!v]));
    if (Object.entries(opts).some(([k, v]) => v && k !== "apps" && k !== "apks") && !(await h.companionAvailable())) return;
    const task = (job = { cancelled: false, phone, opts, password });
    const box = autoToast(), bar = createProgress({ el, fmtSize });
    const stop = el("button", { className: "btn sm", type: "button", textContent: "Stop" });
    stop.onclick = () => { task.cancelled = true; stop.disabled = true; };
    box.replaceChildren(bar.node, stop); box.hidden = false;
    const ui = { set: (key, kind, text, done, total) => { if (kind === "run") bar.update(`Scheduled backup · ${key}: ${text}`, done, total); }, box: null };
    try {
      const { root, results } = await runBackup(opts, ui, task);
      const bad = Object.values(results).filter((r) => !r.ok || r.warn).length;
      if (!task.cancelled) markBackedUp();
      const show = el("button", { className: "btn sm", type: "button", textContent: "Show" });
      show.onclick = () => fsApi.reveal("backup", root).catch(showError);
      const shut = el("button", { className: "btn sm", type: "button", textContent: "OK" });
      shut.onclick = () => { box.hidden = true; };
      box.replaceChildren(el("span", { textContent: task.cancelled ? "Scheduled backup stopped" : bad ? `Scheduled backup finished, ${bad} part${bad === 1 ? "" : "s"} with problems` : `Scheduled backup done: “${root}”` }), show, shut);
      setTimeout(() => { if (box.contains(shut)) box.hidden = true; }, 15000);
    } catch (e) { box.hidden = true; toast(`The scheduled backup stopped: ${errText(e)}`); }
    finally { job = null; renderCard(); }
  }

  const settingsBtn = () => { const b = el("button", { className: "btn sm", type: "button", textContent: "Change in Settings" }); b.onclick = () => h.showSettings(); return b; };
  const automationsBtn = () => { const b = el("button", { className: "btn sm", type: "button", textContent: "Automations" }); b.onclick = () => h.showAutomations?.(); return b; };
  return {
    // Settings › Phone link holds the folder; the Automations page decides when photos are copied.
    auto: {
      // The old "copy new photos when the phone connects" switch, moved into a rule (./automations.js).
      legacyOn: () => !!lsGet(AUTO_KEY, false),
      retire: () => lsSet(AUTO_KEY, false),
      // Copy now, for an automation. Resolves when the copy has finished (or wasn't possible).
      // Resolves with what the copy did, in words (also shown on the Backup page).
      run: async () => { lastAuto = ""; await autoPhotos({ force: true }); return lastAuto; },
      folder: () => fsApi.get("photos").catch(() => null),
      choose: () => fsApi.choose("photos"),
      get: async () => lsGet(AUTO_KEY, false) && !!(await fsApi.get("photos").catch(() => null)),
      async set(want) {
        if (want && !(await fsApi.get("photos"))?.exists && !(await fsApi.choose("photos"))) return false;
        lsSet(AUTO_KEY, !!want);
        if (want && h.getAdb()) autoPhotos({ manual: true });
        return !!want;
      },
    },
    renderCard: () => renderCard().catch((e) => console.warn("Backup card:", e)),
    // For testing (andromon.debug): show a backup's contents on the Restore steps without picking a folder.
    _debug: { useBackup: (m, picked, files, apps = [], apkDirs = 0) => { const found = new Set(files); found.apps = apps; mode = "restore"; useBackup(m, picked, found, apkDirs); } },
    // Back up now with the Backup page's choices, for an automation.
    backupNow: () => scheduledBackup({ force: true }),
    onConnected() {
      estimate = null; lastAuto = "";
      const phone = h.getAdb();
      // A moment after connecting, so the first screen isn't competing with it.
      setTimeout(() => { if (h.getAdb() === phone) autoPhotos(); }, 4000);
      // The scheduled backup waits a little longer, and for the photo copy to finish.
      setTimeout(async () => {
        for (let i = 0; i < 120 && autoJob && h.getAdb() === phone; i++) await new Promise((r) => setTimeout(r, 5000));
        if (h.getAdb() === phone) scheduledBackup().catch((e) => console.warn("Scheduled backup:", e));
      }, 20000);
    },
    onDisconnected() {
      if (job) job.cancelled = true;
      if (autoJob) autoJob.cancelled = true;
      const box = $("bkAutoToast"); if (box) box.hidden = true;
      const card = $("backupCard"); if (card) card.hidden = true;
      estimate = null;
    },
    openRestore,
  };
}
