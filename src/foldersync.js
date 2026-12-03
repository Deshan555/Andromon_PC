// Andromon — Folder sync: keeps a folder on this computer and a folder on the phone the same.
// Each pair goes one way (computer → phone, or phone → computer) or both ways.
//
// How a sync decides (per file, by its path inside the two folders):
//  - one way: a file that is new or different (size, or time by more than 2 s) on the source side
//    is copied over. With "Remove what was removed", a file only on the target side is removed.
//  - both ways: the newer copy wins. A file that was there at the last sync and is now gone from
//    one side was removed there, so it is removed on the other side too; a file never seen before
//    is copied. What was there at the last sync is kept per pair and per phone.
// On this computer a replaced or removed file goes to the Trash (main process, backupfs.js), so
// nothing is lost to a wrong choice of direction. On the phone it is gone. As a guard, a sync that
// would remove more than half of a side's files (an unmounted card, a folder moved away) stops
// and says so instead.

import { createProgress } from "./progress.js";
import { icon } from "./fileicons.js";
import { iconButtons } from "./iconbtn.js";

const PAIRS_KEY = "andromon.syncPairs";
const SKIP = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini|\.ddpart|\.thumbnails)(\/|$)|\.ddpart$/i;
const BAD_ON_PC = /[\u0000-\u001f<>:"|?*\\]|[. ]$/; // names Windows (and so this folder's checks) can't take
const MODES = [["toPhone", "Computer → phone", "arrow-right"], ["toComputer", "Phone → computer", "arrow-left"], ["both", "Both ways", "arrow-left-right"]];
const MODE_SUB = { toPhone: "This computer's folder is copied to the phone", toComputer: "The phone's folder is copied to this computer", both: "Changes on either side are copied; the newer copy wins" };
const CHUNK = 4 * 1024 * 1024;

export function initFolderSync(ctx) {
  const { $, el, sh, shQuote, withSync, getSerial, fmtSize, toast, showError, armedClick, makeSwitch, fmtDate } = ctx;
  const bfs = globalThis.andromon?.backupFs;
  const root = $("syncRoot");
  const { iconBtn, group } = iconButtons({ el, onError: showError });
  const running = new Map(); // pair id -> { cancelled }
  const bars = new Map();    // pair id -> its progress bar while it runs

  const loadPairs = () => { try { const v = JSON.parse(localStorage.getItem(PAIRS_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
  const savePairs = (pairs) => { try { localStorage.setItem(PAIRS_KEY, JSON.stringify(pairs)); } catch {} };
  const kindOf = (p) => `sync:${p.id}`;
  // What was in both folders after the last sync, per phone: kept in this computer's app data.
  const snapKey = (p) => `sync-${p.id}-${getSerial()}`.replace(/[^\w.:-]/g, "_").slice(0, 64);
  const loadSnap = async (p) => (await bfs.recordGet(snapKey(p)).catch(() => null))?.files || null;
  const saveSnap = (p, files) => bfs.recordSet(snapKey(p), { files, at: Date.now() });

  // ---------- listing both sides ----------
  async function listPhone(dir) {
    const ok = (await sh(`[ -d ${shQuote(dir)} ] && echo yes || echo no`)).trim() === "yes";
    if (!ok) throw new Error(`The phone has no folder ${dir}`);
    const out = await sh(`cd ${shQuote(dir)} && find . -type f -exec stat -c '%s|%Y|%n' {} + 2>/dev/null`);
    const files = new Map();
    for (const l of out.split("\n")) {
      const a = l.indexOf("|"), b = l.indexOf("|", a + 1); if (a < 0 || b < 0) continue;
      const rel = l.slice(b + 1).replace(/^\.\//, "");
      if (!rel || SKIP.test(rel)) continue;
      files.set(rel, { size: Number(l.slice(0, a)), mtime: Number(l.slice(a + 1, b)) });
    }
    return files;
  }
  async function listComputer(p) {
    const files = new Map();
    for (const f of await bfs.list(kindOf(p), "", true)) if (!SKIP.test(f.rel)) files.set(f.rel, { size: f.size, mtime: Math.floor(f.mtime / 1000) });
    return files;
  }
  const same = (a, b) => a && b && a.size === b.size && Math.abs(a.mtime - b.mtime) <= 2;
  const changedSince = (now, then) => !then || now.size !== then.size || Math.abs(now.mtime - then.mtime) > 2;

  // ---------- deciding ----------
  function plan(p, phone, pc, snap) {
    const toPhone = [], toPc = [], rmPhone = [], rmPc = [], skipped = [];
    const all = new Set([...phone.keys(), ...pc.keys()]);
    for (const rel of all) {
      const P = phone.get(rel), C = pc.get(rel), S = snap?.[rel];
      if (P && C && same(P, C)) continue;
      if (p.mode === "toPhone") {
        if (C) toPhone.push(rel); else if (p.mirror) rmPhone.push(rel);
      } else if (p.mode === "toComputer") {
        if (P) (BAD_ON_PC.test(rel.split("/").pop()) ? skipped : toPc).push(rel); else if (p.mirror) rmPc.push(rel);
      } else {
        if (P && C) {
          // Both changed since the last sync, or no record: the newer one wins (the other is kept in the Trash when it's here).
          const phoneNewer = P.mtime > C.mtime || (P.mtime === C.mtime && changedSince(P, S) && !changedSince(C, S));
          if (phoneNewer) (BAD_ON_PC.test(rel.split("/").pop()) ? skipped : toPc).push(rel); else toPhone.push(rel);
        } else if (C) { if (S && !changedSince(C, S)) rmPc.push(rel); else toPhone.push(rel); }
        else if (P) { if (S && !changedSince(P, S)) rmPhone.push(rel); else (BAD_ON_PC.test(rel.split("/").pop()) ? skipped : toPc).push(rel); }
      }
    }
    return { toPhone, toPc, rmPhone, rmPc, skipped };
  }

  // ---------- copying ----------
  function computerStream(p, rel, size) {
    let at = 0;
    return new ReadableStream({
      async pull(ctl) {
        if (at >= size) { ctl.close(); return; }
        const chunk = await bfs.read(kindOf(p), rel, at, Math.min(CHUNK, size - at));
        if (!chunk.byteLength) { ctl.close(); return; }
        at += chunk.byteLength; ctl.enqueue(new Uint8Array(chunk));
      },
    });
  }
  async function copyToPhone(p, rel, f, onBytes, job) {
    const to = `${p.phoneDir}/${rel}`;
    await sh(`mkdir -p ${shQuote(to.slice(0, to.lastIndexOf("/")))}`);
    const src = computerStream(p, rel, f.size).pipeThrough(new TransformStream({ transform(c, ctl) { if (job.cancelled) throw new Error("cancelled"); onBytes(c.byteLength); ctl.enqueue(c); } }));
    await withSync((s) => s.write({ filename: to, file: src, permission: 0o660, mtime: f.mtime }));
  }
  async function copyToComputer(p, rel, f, onBytes, job) {
    const id = await bfs.open(kindOf(p), rel, { replace: true });
    try {
      await withSync(async (s) => {
        const reader = s.read(`${p.phoneDir}/${rel}`).getReader();
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          if (job.cancelled) { reader.cancel().catch(() => {}); throw new Error("cancelled"); }
          await bfs.write(id, value); onBytes(value.byteLength);
        }
      });
      await bfs.close(id, { mtime: f.mtime * 1000 });
    } catch (e) { await bfs.abort(id).catch(() => {}); throw e; }
  }

  // One sync of a pair. `auto`: started by the phone connecting (no questions, a stop on doubt).
  async function run(p, { auto = false } = {}) {
    if (running.has(p.id)) return null;
    const job = { cancelled: false }, bar = createProgress({ el, fmtSize });
    running.set(p.id, job); bars.set(p.id, bar); draw();
    const result = { copied: 0, removed: 0, bytes: 0, skipped: 0, error: null };
    try {
      bar.update("Listing both folders…");
      const [phone, pc, snap] = await Promise.all([listPhone(p.phoneDir), listComputer(p), loadSnap(p)]);
      const todo = plan(p, phone, pc, snap);
      // The guard: removing most of a side is far more likely a mistake than a wish.
      for (const [rm, side, n] of [[todo.rmPhone, "the phone", phone.size], [todo.rmPc, "this computer", pc.size]]) {
        if (rm.length > 5 && rm.length > n / 2) throw new Error(`This sync would remove ${rm.length} of the ${n} files on ${side}, so it stopped. If that's right, remove them there yourself, or change the direction.`);
      }
      result.skipped = todo.skipped.length;
      const total = todo.toPhone.reduce((n, r) => n + pc.get(r).size, 0) + todo.toPc.reduce((n, r) => n + phone.get(r).size, 0);
      let done = 0, n = 0; const count = todo.toPhone.length + todo.toPc.length;
      bar.reset();
      const step = (rel) => bar.update(`Copying ${rel.split("/").pop()} (${++n} of ${count})`, done, total);
      for (const rel of todo.toPhone) {
        if (job.cancelled) throw new Error("cancelled");
        step(rel); await copyToPhone(p, rel, pc.get(rel), (b) => { done += b; bar.update(`Copying ${rel.split("/").pop()} (${n} of ${count})`, done, total); }, job);
        phone.set(rel, { ...pc.get(rel) }); result.copied++;
      }
      for (const rel of todo.toPc) {
        if (job.cancelled) throw new Error("cancelled");
        step(rel); await copyToComputer(p, rel, phone.get(rel), (b) => { done += b; bar.update(`Copying ${rel.split("/").pop()} (${n} of ${count})`, done, total); }, job);
        pc.set(rel, { ...phone.get(rel) }); result.copied++;
      }
      result.bytes = total;
      if (todo.rmPhone.length) {
        bar.update(`Removing ${todo.rmPhone.length} file${todo.rmPhone.length === 1 ? "" : "s"} on the phone…`);
        for (let i = 0; i < todo.rmPhone.length; i += 50) await sh(`cd ${shQuote(p.phoneDir)} && rm -f -- ${todo.rmPhone.slice(i, i + 50).map(shQuote).join(" ")}`);
        for (const rel of todo.rmPhone) phone.delete(rel);
        result.removed += todo.rmPhone.length;
      }
      for (const rel of todo.rmPc) { bar.update(`Moving ${rel.split("/").pop()} to the Trash…`); await bfs.trash(kindOf(p), rel); pc.delete(rel); result.removed++; }
      // What both sides hold now is what the next sync compares against.
      const files = {};
      for (const [rel, f] of phone) { const c = pc.get(rel); if (c && same(f, c)) files[rel] = { size: f.size, mtime: f.mtime }; }
      await saveSnap(p, files);
    } catch (e) {
      result.error = job.cancelled ? "Stopped" : e.message || String(e);
      if (!auto && !job.cancelled) showError(e);
    } finally {
      running.delete(p.id); bars.delete(p.id);
      update(p.id, { last: { at: Date.now(), ...result } });
      draw();
    }
    return result;
  }

  // ---------- the page ----------
  const summary = (l) => !l ? "Not synced yet" : l.error ? `${l.error === "Stopped" ? "Stopped" : "Didn't finish: " + l.error} · ${fmtDate(l.at, true)}`
    : `${fmtDate(l.at, true)} · ${l.copied ? `${l.copied} copied (${fmtSize(l.bytes)})` : "nothing to copy"}${l.removed ? ` · ${l.removed} removed` : ""}${l.skipped ? ` · ${l.skipped} skipped (names this computer can't use)` : ""}`;
  function update(id, patch) { savePairs(loadPairs().map((p) => (p.id === id ? { ...p, ...patch } : p))); }

  // An icon button that is on or off (aria-pressed), with what it does in its popover.
  const toggle = (name, title, on, set) => {
    const b = iconBtn(name, `${title}: ${on ? "on" : "off"}`, async () => { await set(!on); draw(); });
    b.classList.toggle("on", !!on); b.setAttribute("aria-pressed", String(!!on));
    return b;
  };

  async function draw() {
    if (!bfs) { root.replaceChildren(el("div", { className: "card" }, el("h2", { textContent: "Folder sync" }), el("p", { className: "muted", textContent: "Folder sync needs the Andromon desktop app (it writes to a folder on this computer)." }))); return; }
    const pairs = loadPairs();
    const cards = await Promise.all(pairs.map(async (p) => {
      const where = await bfs.get(kindOf(p)).catch(() => null);
      const job = running.get(p.id);
      // This computer's end: the folder's name, its path below, and a button to choose it.
      const pcEnd = el("div", { className: "fs-end" },
        el("span", { className: "fs-end-ic" }, icon("monitor")),
        el("div", { className: "fs-end-t" },
          el("span", { className: "fs-end-k", textContent: "This computer" }),
          el("b", { textContent: where ? where.name : "No folder chosen", title: where?.path || "" }),
          where && !where.exists ? el("span", { className: "fs-gone", textContent: "This folder is gone. Choose it again." }) : el("span", { className: "sub fs-sub", textContent: where?.path || "Choose the folder to sync" })),
        group(iconBtn(where ? "folder-open" : "folder-plus", where ? "Change the folder on this computer" : "Choose the folder on this computer", async () => { await bfs.choose(kindOf(p)); draw(); })));
      // The phone's end: its folder path, typed in.
      const phoneIn = el("input", { type: "text", value: p.phoneDir, className: "fs-path", ariaLabel: "Folder on the phone", spellcheck: false });
      phoneIn.onchange = () => { const v = phoneIn.value.trim().replace(/\/+$/, ""); if (v.startsWith("/")) update(p.id, { phoneDir: v }); else { phoneIn.value = p.phoneDir; toast("A phone folder starts with /, like /sdcard/Documents"); } };
      const phoneEnd = el("div", { className: "fs-end" },
        el("span", { className: "fs-end-ic" }, icon("smartphone")),
        el("div", { className: "fs-end-t" }, el("span", { className: "fs-end-k", textContent: "Phone" }), phoneIn));
      // Which way: three arrows in one pill.
      const dir = group(...MODES.map(([v, t, ic]) => {
        const b = iconBtn(ic, `${t}: ${MODE_SUB[v]}`, () => { if (p.mode !== v) { update(p.id, { mode: v }); draw(); } });
        b.classList.toggle("on", p.mode === v); b.setAttribute("aria-pressed", String(p.mode === v));
        b.disabled = !!job;
        return b;
      }));
      const status = job && bars.get(p.id) ? bars.get(p.id).node
        : el("div", { className: "fs-status" + (p.last?.error ? " bad" : p.last ? " ok" : "") }, icon(p.last?.error ? "triangle-alert" : p.last ? "check" : "circle"), el("span", { textContent: summary(p.last) }));
      const go = el("button", { className: "btn sm primary fs-go", type: "button" }, icon(job ? "square" : "refresh-cw"), el("span", { textContent: job ? "Stop" : "Sync now" }));
      go.onclick = () => {
        if (running.get(p.id)) { running.get(p.id).cancelled = true; go.disabled = true; return; }
        if (!where?.exists) return toast("Choose the folder on this computer first");
        run(loadPairs().find((x) => x.id === p.id));
      };
      const remove = iconBtn("trash-2", "Remove this pair: stop syncing these folders. No files are deleted", null);
      remove.classList.add("danger"); remove.disabled = !!job;
      armedClick(remove, async () => { savePairs(loadPairs().filter((x) => x.id !== p.id)); await bfs.forget(kindOf(p)).catch(() => {}); draw(); },
        { title: "Remove this folder pair?", body: "Andromon stops syncing these two folders. No files are deleted, on this computer or on the phone.", confirm: "Remove pair" });
      const opts = group(
        toggle("zap", "Sync when the phone connects", !!p.auto, (on) => update(p.id, { auto: on })),
        p.mode !== "both" ? toggle("eraser", p.mode === "toPhone" ? "Remove what was removed: files that aren't on this computer are removed from the phone folder" : "Remove what was removed: files that aren't on the phone go to this computer's Trash", !!p.mirror, (on) => update(p.id, { mirror: on })) : null,
        remove);
      return el("div", { className: "card fs-pair" + (job ? " busy" : "") },
        el("div", { className: "fs-bridge" }, pcEnd, el("div", { className: "fs-dir" }, dir, el("span", { className: "fs-dir-t", textContent: MODES.find(([v]) => v === p.mode)?.[1] || "" })), phoneEnd),
        el("div", { className: "fs-foot" }, status, el("span", { className: "pd-grow" }), opts, go));
    }));
    const add = el("button", { className: "btn primary", type: "button" }, icon("plus"), el("span", { textContent: "Add a folder pair" }));
    add.onclick = async () => {
      const id = Math.random().toString(36).slice(2, 10);
      const picked = await bfs.choose(`sync:${id}`).catch((e) => { showError(e); return null; });
      if (!picked) return;
      savePairs([...loadPairs(), { id, phoneDir: `/sdcard/${picked.name}`, mode: "toPhone", mirror: false, auto: false }]);
      toast(`Now set the phone folder; it is /sdcard/${picked.name} for a start`);
      draw();
    };
    const n = pairs.length;
    root.replaceChildren(
      el("div", { className: "fs-top" },
        el("div", { className: "fs-top-t" },
          el("span", { className: "fs-count", textContent: n ? `${n} folder pair${n === 1 ? "" : "s"}` : "No folder pairs yet" }),
          iconBtn("info", "How it works: one way, or both ways (the newer copy wins). Files replaced or removed on this computer go to its Trash; on the phone they are gone. A sync that would remove more than half of a folder stops and asks you to check", null, { cls: "fx-ib" })),
        add),
      ...(n ? cards : [el("div", { className: "card" }, el("div", { className: "empty", textContent: "Keep a folder on this computer and one on the phone the same. Add a folder pair to start." }))]));
  }

  return {
    load: draw,
    // When a phone connects, the pairs set to sync by themselves run one after another.
    async onConnected() {
      if (!bfs) return;
      for (const p of loadPairs().filter((x) => x.auto)) {
        const where = await bfs.get(kindOf(p)).catch(() => null);
        if (!where?.exists) continue;
        const r = await run(p, { auto: true });
        if (r?.error) toast(`Folder sync (${where.name}) didn't finish: ${r.error}`);
        else if (r?.copied || r?.removed) toast(`Folder sync (${where.name}): ${r.copied} copied${r.removed ? `, ${r.removed} removed` : ""}`);
      }
    },
    onDisconnected() { for (const j of running.values()) j.cancelled = true; },
    // For an automation (./automations.js): sync every pair now, one after another. Resolves with a summary.
    async syncAll() {
      if (!bfs) throw new Error("Folder sync needs the Andromon desktop app.");
      const pairs = loadPairs();
      if (!pairs.length) return "No folder pairs are set up yet (Folder sync page).";
      const done = [];
      for (const p of pairs) {
        const where = await bfs.get(kindOf(p)).catch(() => null);
        if (!where?.exists) { done.push(`a pair's folder wasn't found`); continue; }
        const r = await run(p, { auto: true });
        done.push(r?.error ? `${where.name}: ${r.error}` : `${where.name}: ${r?.copied || 0} copied${r?.removed ? `, ${r.removed} removed` : ""}`);
      }
      return done.join(" · ");
    },
  };
}
