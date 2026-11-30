// Files page: browse the phone's storage, preview a file in a side panel, and download, upload, copy,
// move, rename, delete, compress (zip) and extract. Everything goes over ADB: listing and transfers
// through the sync service, the rest (mkdir, cp, mv, rm, du, find, unzip, tar) as shell commands.
//
// Layout: Places on the left (common folders, memory cards, how full the phone is), the folder in the
// middle as a list or a grid of thumbnails, and the preview on the right. Two toolbars: back, forward,
// up and the path; then search (this folder, or everything below it), view, hidden files, folder
// sizes, new folder and Upload. A right-click menu and keyboard shortcuts do the same as the buttons:
//   ↑ ↓ ← → move · Enter open · Space select · ⌘/Ctrl+A select all · ⌘/Ctrl+C / X / V copy, cut, paste
//   F2 rename · Delete (⌘⌫) delete · Backspace or Alt+↑ up · Alt+← / Alt+→ back / forward · Esc clear
// Files and folders dropped from this computer are uploaded into the open folder, or into the folder
// row they're dropped on. Copy and move happen on the phone itself (cp / mv), never through here.
// Thumbnails come from the phone's media index through the companion (media.thumbs, the same as the
// Photos page); without it, small pictures are read and shrunk here. Icons: ./fileicons.js.
import { videoPlayer, audioPlayer } from "./player.js";
import { Zip, ZipDeflate, ZipPassThrough, unzipSync, strFromU8 } from "fflate";
import { fileIcon, fileKind, icon, extOf, KIND_NAMES } from "./fileicons.js";
import { createProgress, countBytes } from "./progress.js";
import { confirmDialog } from "./confirm.js";
import { iconButtons, tipFor } from "./iconbtn.js";

const TEXT_PREVIEW = 256 * 1024;      // how much of a text file is read for its preview
const MEDIA_LIMIT = 400 * 1024 ** 2;  // pictures, sound and video above this aren't pulled for a preview
const ZIP_LIMIT = 300 * 1024 ** 2;    // archives above this aren't opened on this computer
// Already compressed: stored in a zip as they are, which is much faster and no bigger.
const STORED = new Set("jpg jpeg png gif webp heic avif mp4 m4v mkv webm mov 3gp mp3 m4a aac ogg opus flac zip rar 7z gz tgz bz2 xz zst apk apks jar aab obb docx xlsx pptx epub".split(" "));
const TEXT_KINDS = new Set(["text", "code", "data", "script"]);

const THUMB_READ_LIMIT = 8 * 1024 ** 2; // without the companion, pictures up to this size are read for a thumbnail
const SEARCH_MAX = 500;                 // results shown when searching subfolders
const VIEW_KEY = "andromon.files.view", HIDDEN_KEY = "andromon.files.hidden";
const isMac = /Mac/.test(globalThis.navigator?.platform || "");
const MOD = isMac ? "⌘" : "Ctrl+";

export function initFiles(ctx) {
  const { $, el, toast, showError, clearError, busy, sh, shQuote, withSync, fmtSize, fmtDate, download, saveStream, getAdb, LinuxFileType } = ctx;
  const root = $("filesRoot");
  const join = (dir, name) => (dir.endsWith("/") ? dir : dir + "/") + name;
  const parent = (p) => p.replace(/\/[^/]+\/?$/, "") || "/";
  const q = shQuote;
  const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  // ---------- state ----------
  // An entry: { name, path, type: "dir" | "file" | "link", size, mtime, rel? } (rel: its folder, in search results).
  let cwd = "/sdcard";
  let listing = [];          // the open folder
  let results = null;        // search results from subfolders, or null
  let filter = "", deep = false, searching = false, capped = false;
  let sort = { key: "name", dir: 1 };
  let view = lsGet(VIEW_KEY, "list") === "grid" ? "grid" : "list";
  let showHidden = lsGet(HIDDEN_KEY, "0") === "1";
  const sel = new Set();     // paths ticked
  let anchor = null;         // the last path clicked, for Shift+click ranges
  let open = null;           // the entry shown in the side panel
  let clip = null;           // { mode: "copy" | "cut", items: [entry], from }
  const back = [], fwd = []; // folders visited
  const dirSizes = new Map(); // folder path -> bytes, after Folder sizes
  let token = 0, blobUrl = null, job = null, searchTimer = 0, searchGen = 0;

  // ---------- small pieces ----------
  const shared = iconButtons({ el, onError: showError });
  const iconBtn = (name, title, onClick, cls = "") => shared.iconBtn(name, title, onClick, { cls: "fx-ib" + (cls ? " " + cls : "") });
  const groupBtn = (name, title, onClick, cls = "") => shared.iconBtn(name, title, onClick, { cls: "fx-gb" + (cls ? " " + cls : "") });
  const group = shared.group;
  const textBtn = (name, label, onClick, cls = "") => {
    const b = el("button", { className: "btn sm fx-tb" + (cls ? " " + cls : ""), type: "button" }, icon(name), el("span", { textContent: label }));
    b.onclick = () => Promise.resolve(onClick(b)).catch(showError);
    return b;
  };
  /** Deleting asks first, in the confirmation dialog (./confirm.js). */
  async function askDelete(items) {
    const dirs = items.filter((e) => e.type === "dir").length;
    return confirmDialog({
      title: items.length === 1 ? `Delete “${items[0].name}” from the phone?` : `Delete ${items.length} items from the phone?`,
      details: items.length > 1 ? items.map((e) => e.name) : [],
      body: (dirs ? (items.length === 1 ? "The folder is deleted with everything in it. " : "Folders are deleted with everything in them. ") : "") + `Andromon can't bring ${items.length === 1 ? "it" : "them"} back.`,
      confirm: items.length === 1 ? "Delete" : `Delete ${items.length}`, danger: true,
    });
  }
  const deleteBtn = (items, cls = "fx-gb danger", after = null) => shared.iconBtn("trash-2", "Delete", async () => {
    if (await askDelete(items)) { await remove(items); after?.(); }
  }, { cls });
  const rawType = (e) => (e.type === LinuxFileType.Directory ? "dir" : e.type === LinuxFileType.Link ? "link" : "file");
  const entryOf = (dir, e) => ({ name: e.name, path: join(dir, e.name), type: rawType(e), size: Number(e.size) || 0, mtime: Number(e.mtime) || 0 });
  const when = (e) => { const d = Number(e.mtime) * 1000; return d > 0 ? fmtDate(d, true) : ""; };
  const sizeText = (e) => (e.type === "file" ? fmtSize(e.size) : dirSizes.has(e.path) ? fmtSize(dirSizes.get(e.path)) : "");
  const isHidden = (name) => name.startsWith(".");
  /** Runs a shell command on the phone; throws with its output when it fails. */
  async function run(cmd) {
    const out = await sh(`${cmd} 2>&1; echo "__exit:$?"`);
    const m = /__exit:(\d+)\s*$/.exec(out), text = out.replace(/__exit:\d+\s*$/, "").trim();
    if (!m || m[1] !== "0") throw new Error(text || "The phone refused.");
    return text;
  }
  async function readBytes(path, limit = Infinity, onBytes = null, job = null) {
    return withSync(async (s) => {
      const reader = s.read(path).getReader(); const parts = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        if (job?.cancelled) { reader.cancel().catch(() => {}); throw new Error("cancelled"); }
        parts.push(value.slice()); got += value.length; onBytes?.(got);
        if (got >= limit) { reader.cancel().catch(() => {}); break; }
      }
      const all = new Uint8Array(Math.min(got, limit)); let at = 0;
      for (const p of parts) { const take = Math.min(p.length, all.length - at); all.set(p.subarray(0, take), at); at += take; if (at >= all.length) break; }
      return all;
    });
  }

  /** Copies a phone file straight into `out` (from saveStream), a piece at a time, so it never sits whole in memory. */
  async function pullToFile(path, out, onBytes, job) {
    const w = out.writable.getWriter();
    try {
      await withSync(async (s) => {
        const reader = s.read(path).getReader(); let got = 0;
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          if (job?.cancelled) { reader.cancel().catch(() => {}); throw new Error("cancelled"); }
          await w.write(value.slice()); got += value.length; onBytes?.(got);
        }
      });
      await w.close();
    } catch (e) { await w.abort().catch(() => {}); throw e; }
  }

  // ---------- page skeleton ----------
  // Places: common folders, memory cards, and how full the phone's storage is.
  const PLACES = [
    ["/sdcard", "Phone storage", "smartphone"], ["/sdcard/Download", "Download", "download"], ["/sdcard/DCIM/Camera", "Camera", "camera"],
    ["/sdcard/Pictures", "Pictures", "image"], ["/sdcard/Movies", "Movies", "film"], ["/sdcard/Music", "Music", "music"], ["/sdcard/Documents", "Documents", "file-text"],
  ];
  let cards = []; // memory cards and USB drives: /storage/XXXX-XXXX
  const placesList = el("div", { className: "fx-places-list" });
  const meter = el("div", { className: "fx-meter", hidden: true });
  const places = el("div", { className: "card fx-places", role: "navigation" }, el("div", { className: "fx-places-h", textContent: "Places" }), placesList, meter);
  places.setAttribute("aria-label", "Places");
  function renderPlaces() {
    const all = [...PLACES, ...cards.map((p, i) => [p, cards.length > 1 ? `Memory card ${i + 1}` : "Memory card", "sd-card"]), ["/", "Whole phone", "hard-drive"]];
    // The place the open folder is in: the longest path that contains it.
    const here = all.map(([p]) => p).filter((p) => cwd === p || cwd.startsWith(p === "/" ? "/" : p + "/")).sort((a, b) => b.length - a.length)[0];
    placesList.replaceChildren(...all.map(([p, label, ic]) => {
      const b = el("button", { type: "button", className: "fx-place" + (p === here ? " on" : "") }, icon(ic), el("span", { textContent: label }));
      b.title = p === "/" ? "/ : the phone's whole file system. Most of it is read-only" : p;
      b.onclick = () => go(p).catch(showError);
      addDropTarget(b, () => p);
      return b;
    }));
  }
  async function loadPlaces() {
    const [st, df] = await Promise.all([sh("ls -1 /storage 2>/dev/null").catch(() => ""), sh("df -k /sdcard 2>/dev/null | tail -n 1").catch(() => "")]);
    cards = st.split(/\s+/).filter((n) => /^[0-9A-F]{4}-[0-9A-F]{4}$/i.test(n)).map((n) => `/storage/${n}`);
    renderPlaces();
    const f = df.trim().split(/\s+/);
    const total = Number(f[1]) * 1024, used = Number(f[2]) * 1024, free = Number(f[3]) * 1024;
    meter.hidden = !(total > 0);
    if (total > 0) {
      const bar = el("div", { className: "bar" }, el("i")); bar.firstChild.style.width = Math.min(100, Math.round((used / total) * 100)) + "%";
      meter.replaceChildren(el("div", { className: "fx-meter-k" }, icon("hard-drive"), el("span", { textContent: "Phone storage" })), bar,
        el("div", { className: "fx-meter-v", textContent: `${fmtSize(free)} free of ${fmtSize(total)}` }));
    }
  }

  const crumbs = el("div", { className: "fx-crumbs" });
  const backBtn = groupBtn("arrow-left", `Back: Alt+←, or the mouse's back button`, () => goBack());
  const fwdBtn = groupBtn("arrow-right", "Forward: Alt+→", () => goForward());
  const upBtn = groupBtn("arrow-up", "Up one folder: Backspace", () => { if (cwd !== "/") return go(parent(cwd)); });
  const nav = group(backBtn, fwdBtn, upBtn);

  // Search: this folder, or (Subfolders on) everything below it.
  const search = el("input", { type: "search", placeholder: "Search this folder…", className: "fx-search-in" });
  search.setAttribute("aria-label", "Search");
  const deepBtn = el("button", { type: "button", className: "fx-deep", textContent: "Subfolders" });
  tipFor(deepBtn, "Subfolders: also look in every folder below this one");
  deepBtn.setAttribute("aria-pressed", "false");
  const searchBox = el("label", { className: "fx-search" }, icon("search"), search, deepBtn);
  search.oninput = () => { filter = search.value.trim().toLowerCase(); onSearch(); };
  search.onkeydown = (e) => {
    if (e.key === "Escape" && search.value) { e.stopPropagation(); search.value = ""; filter = ""; onSearch(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); focusItem(0); }
  };
  deepBtn.onclick = () => { deep = !deep; deepBtn.classList.toggle("on", deep); deepBtn.setAttribute("aria-pressed", String(deep)); search.placeholder = deep ? "Search everything below…" : "Search this folder…"; onSearch(); search.focus(); };

  const listBtn = groupBtn("list", "List", () => setView("list"));
  const gridBtn = groupBtn("layout-grid", "Grid: with thumbnails of photos and videos", () => setView("grid"));
  const hiddenBtn = iconBtn("eye-off", "Show hidden files", () => { showHidden = !showHidden; lsSet(HIDDEN_KEY, showHidden ? "1" : "0"); paintTools(); if (results) runSearch(); else renderList(); });
  const sizesBtn = iconBtn("ruler", "Folder sizes: work out how much each folder here holds (can take a while)", () => measure(shown().filter((e) => e.type === "dir")));
  const newBtn = iconBtn("folder-plus", "New folder", () => showNewFolder());
  const reloadBtn = iconBtn("refresh-cw", "Reload this folder", () => load(cwd));
  const upload = el("input", { type: "file", multiple: true, hidden: true });
  const uploadBtn = textBtn("upload", "Upload", () => upload.click(), "primary");
  tipFor(uploadBtn, "Upload files from this computer: or drop them on the list");
  function paintTools() {
    backBtn.disabled = !back.length; fwdBtn.disabled = !fwd.length; upBtn.disabled = cwd === "/";
    listBtn.classList.toggle("on", view === "list"); gridBtn.classList.toggle("on", view === "grid");
    listBtn.setAttribute("aria-pressed", String(view === "list")); gridBtn.setAttribute("aria-pressed", String(view === "grid"));
    hiddenBtn.replaceChildren(icon(showHidden ? "eye" : "eye-off"));
    tipFor(hiddenBtn, showHidden ? "Hide hidden files: names starting with a dot" : "Show hidden files: names starting with a dot");
    hiddenBtn.classList.toggle("on", showHidden);
  }
  function setView(v) { view = v; lsSet(VIEW_KEY, v); paintTools(); renderList(); }

  const newBox = el("div", { className: "fx-new", hidden: true });
  const clipBar = el("div", { className: "fx-clip", hidden: true });
  const selBar = el("div", { className: "fx-selbar", hidden: true });
  const status = el("div", { className: "fx-status", hidden: true });
  const info = el("div", { className: "fx-info", hidden: true });
  const head = el("div", { className: "fx-head" });
  const list = el("div", { className: "fx-list" });
  list.setAttribute("role", "listbox"); list.setAttribute("aria-multiselectable", "true"); list.setAttribute("aria-label", "Files");
  const side = el("div", { className: "card fx-side", role: "complementary", hidden: true });
  side.setAttribute("aria-label", "Preview");
  const dropHint = el("div", { className: "fx-drophint" }, icon("upload"), el("span"));
  const bar1 = el("div", { className: "fx-bar" }, nav, crumbs);
  const bar2 = el("div", { className: "fx-bar" }, searchBox,
    el("div", { className: "fx-tools" }, group(listBtn, gridBtn), hiddenBtn, sizesBtn, newBtn, reloadBtn, uploadBtn, upload));
  // The toolbars, the bars under them and the column headings stay in place while the list scrolls.
  const top = el("div", { className: "fx-top" }, bar1, bar2, newBox, clipBar, selBar, status, info, head);
  const main = el("div", { className: "card fx-main", tabIndex: -1 }, top, list, dropHint);
  const wrap = el("div", { className: "fx" }, places, main, side);
  root.replaceChildren(wrap);

    /** One long job at a time, with its progress under the toolbar and a Cancel button. */
  async function work(title, fn) {
    if (job) { toast("Wait for the running job to finish"); return false; }
    const mine = job = { cancelled: false };
    const bar = createProgress({ el, fmtSize });
    bar.update(title);
    const cancel = el("button", { className: "btn sm", type: "button", textContent: "Cancel" });
    cancel.onclick = () => { mine.cancelled = true; cancel.disabled = true; bar.update("Stopping…"); };
    status.replaceChildren(bar.node, cancel); status.hidden = false;
    // say(text) for a step without a known size; say(text, done, total[, "items"]) moves the bar.
    try { clearError(); await fn((t, done, total, unit) => { if (!mine.cancelled) bar.update(t, done, total, unit); }, mine); return true; }
    catch (e) { if (mine.cancelled) toast("Cancelled"); else showError(e); return false; }
    finally { job = null; status.hidden = true; }
  }
  const stopIf = (j) => { if (j.cancelled) throw new Error("cancelled"); };

  // ---------- going places ----------
  async function load(path) {
    if (!getAdb()) return;
    clearError();
    const got = await withSync((s) => s.readdir(path));
    if (path !== cwd) { sel.clear(); anchor = null; }
    cwd = path;
    listing = got.filter((e) => e.name !== "." && e.name !== "..").map((e) => entryOf(path, e));
    for (const e of [...sel]) if (!listing.some((x) => x.path === e)) sel.delete(e);
    if (open && parent(open.path) !== cwd && !results) closeSide();
    renderCrumbs(); renderPlaces(); paintTools();
    if (filter && deep) runSearch(); else { results = null; renderList(); }
  }
  /** Opens a folder, remembering where we were for Back. */
  async function go(path) {
    if (path === cwd && !results) return load(path);
    const was = cwd;
    if (filter) { filter = ""; search.value = ""; results = null; }
    await load(path);
    back.push(was); fwd.length = 0; paintTools();
  }
  async function goBack() { if (!back.length) return; const to = back.pop(); fwd.push(cwd); await load(to).catch((e) => { back.push(to); fwd.pop(); throw e; }); paintTools(); }
  async function goForward() { if (!fwd.length) return; const to = fwd.pop(); back.push(cwd); await load(to).catch((e) => { fwd.push(to); back.pop(); throw e; }); paintTools(); }

  function renderCrumbs() {
    const parts = cwd.split("/").filter(Boolean);
    const mk = (label, target, last) => {
      const b = el("button", { type: "button", textContent: label, className: last ? "on" : "" });
      b.onclick = () => go(target).catch(showError);
      if (!last) addDropTarget(b, () => target);
      return b;
    };
    crumbs.replaceChildren(mk("Phone", "/", !parts.length), ...parts.flatMap((p, i) => [el("i", { textContent: "›" }), mk(p, "/" + parts.slice(0, i + 1).join("/"), i === parts.length - 1)]));
  }

  // ---------- search ----------
  function onSearch() {
    clearTimeout(searchTimer);
    if (deep && filter.length >= 2) { searching = true; renderInfo(); searchTimer = setTimeout(() => runSearch().catch(showError), 400); return; }
    searching = false; searchGen++;
    results = null; renderList();
  }
  /** Finds names containing the words, in this folder and below it, on the phone (find + stat). */
  async function runSearch() {
    if (!deep || filter.length < 2) return;
    const mine = ++searchGen;
    searching = true; renderInfo();
    const pat = "*" + filter.replace(/[\\*?[\]]/g, "\\$&") + "*";
    // The trailing "/" makes find go into a folder that is a link (/sdcard is one).
    const out = await sh(`find ${q(cwd === "/" ? "/" : cwd + "/")} -mindepth 1 ${showHidden ? "" : "-not -path '*/.*'"} -iname ${q(pat)} 2>/dev/null | head -n ${SEARCH_MAX + 1} | while IFS= read -r f; do stat -c '%F|%s|%Y|%n' "$f" 2>/dev/null; done`).catch(() => "");
    if (mine !== searchGen) return;
    const rows = out.split("\n").map((l) => /^([^|]+)\|(\d+)\|(\d+)\|(.+)$/.exec(l.trimEnd())).filter(Boolean);
    capped = rows.length > SEARCH_MAX;
    results = rows.slice(0, SEARCH_MAX).map(([, kind, size, mtime, path]) => ({
      name: path.slice(path.lastIndexOf("/") + 1), path, size: Number(size), mtime: Number(mtime),
      type: /directory/.test(kind) ? "dir" : /link/.test(kind) ? "link" : "file",
      rel: parent(path) === cwd ? "" : parent(path).slice(cwd === "/" ? 1 : cwd.length + 1).replace(/^\/+/, ""),
    }));
    searching = false;
    renderList();
  }

  // ---------- the list and the grid ----------
  const shown = () => {
    const src = results || listing;
    const rows = src.filter((e) => (showHidden || !isHidden(e.name)) && (results || !filter || e.name.toLowerCase().includes(filter)));
    const val = { name: (e) => e.name.toLowerCase(), size: (e) => (e.type === "dir" ? dirSizes.get(e.path) ?? -1 : e.size), date: (e) => e.mtime }[sort.key];
    return rows.sort((a, b) => {
      const da = a.type === "dir", db = b.type === "dir";
      if (da !== db) return da ? -1 : 1; // folders first, always
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * sort.dir;
    });
  };
  function renderInfo() {
    const n = shown().length;
    const text = searching ? "Searching…" : results ? `${capped ? `First ${SEARCH_MAX} matches` : `${n} match${n === 1 ? "" : "es"}`} for “${filter}” in ${cwd === "/" ? "the whole phone" : cwd.split("/").pop()} and its subfolders`
      : filter ? `${n} of ${listing.filter((e) => showHidden || !isHidden(e.name)).length} items match “${filter}”` : "";
    info.hidden = !text;
    info.replaceChildren(searching ? el("span", { className: "spin" }) : icon("search"), el("span", { textContent: text }));
  }
  function renderList() {
    const rows = shown();
    const hadFocus = list.contains(document.activeElement) ? document.activeElement.dataset.path : null;
    const all = el("input", { type: "checkbox", title: "Select all" });
    all.checked = rows.length > 0 && rows.every((e) => sel.has(e.path));
    all.indeterminate = !all.checked && rows.some((e) => sel.has(e.path));
    all.onchange = () => { for (const e of rows) all.checked ? sel.add(e.path) : sel.delete(e.path); renderList(); };
    const col = (key, label, cls) => {
      const b = el("button", { type: "button", className: "fx-col " + cls, textContent: label + (sort.key === key ? (sort.dir > 0 ? " ↑" : " ↓") : "") });
      b.onclick = () => { sort = { key, dir: sort.key === key ? -sort.dir : 1 }; renderList(); };
      return b;
    };
    if (view === "list") head.replaceChildren(all, el("span", {}), col("name", "Name", ""), col("size", "Size", "num hide-sm"), col("date", "Modified", "hide-sm"), el("span", {}));
    else head.replaceChildren(all, el("span", { className: "fx-gsort" }, "Sort by ", col("name", "Name", ""), col("size", "Size", ""), col("date", "Date", "")));
    head.classList.toggle("grid", view === "grid");
    list.className = "fx-list " + view;
    thumbIO.disconnect();
    const empty = filter ? (results ? "Nothing below this folder matches." : "Nothing in this folder matches.") : listing.length ? "Only hidden files here. Click the eye to show them." : "Empty folder (or no permission to list it).";
    list.replaceChildren(...(rows.length ? rows.map(view === "grid" ? tile : row) : [el("div", { className: "empty", textContent: searching ? "" : empty })]));
    if (searching && !rows.length) list.replaceChildren();
    if (hadFocus) list.querySelector(`[data-path="${CSS.escape(hadFocus)}"]`)?.focus();
    renderSelBar(); renderClip(); renderInfo();
  }
  /** What a click on an item does: Ctrl/⌘ toggles it, Shift selects a range, else it opens. */
  function itemClick(ev, e, rows) {
    if (ev.metaKey || ev.ctrlKey) { toggle(e.path); anchor = e.path; return; }
    if (ev.shiftKey && anchor) { selectRange(anchor, e.path, rows); return; }
    anchor = e.path;
    openEntry(e).catch(showError);
  }
  const toggle = (path, on = !sel.has(path)) => { on ? sel.add(path) : sel.delete(path); renderList(); };
  function selectRange(a, b, rows = shown()) {
    const i = rows.findIndex((e) => e.path === a), j = rows.findIndex((e) => e.path === b);
    if (i < 0 || j < 0) return;
    for (const e of rows.slice(Math.min(i, j), Math.max(i, j) + 1)) sel.add(e.path);
    renderList();
  }
  const openEntry = (e) => (e.type === "dir" ? go(e.path) : showSide({ ...e, kind: fileKind(e.name) }));
  function wire(node, e) {
    node.dataset.path = e.path;
    node.tabIndex = 0;
    node.setAttribute("role", "option"); node.setAttribute("aria-selected", String(sel.has(e.path)));
    node.onclick = (ev) => itemClick(ev, e, shown());
    node.oncontextmenu = (ev) => { ev.preventDefault(); if (!sel.has(e.path)) { sel.clear(); sel.add(e.path); renderList(); } menuFor(ev.clientX, ev.clientY, picked()); };
    if (e.type === "dir") addDropTarget(node, () => e.path);
  }
  function tick(e) {
    const box = el("input", { type: "checkbox", checked: sel.has(e.path), title: "Select", className: "fx-tick" });
    box.setAttribute("aria-label", `Select ${e.name}`);
    box.onclick = (ev) => { ev.stopPropagation(); if (ev.shiftKey && anchor) { ev.preventDefault(); selectRange(anchor, e.path); } else { anchor = e.path; toggle(e.path, box.checked); } };
    return box;
  }
  function nameCell(e) {
    const n = el("span", { className: "fx-name" }, el("span", { className: "fx-n", textContent: e.name }));
    n.title = e.path;
    if (e.rel !== undefined) n.append(el("span", { className: "fx-rel", textContent: e.rel ? `in ${e.rel}` : "in this folder" }));
    return n;
  }
  function row(e) {
    const acts = el("span", { className: "fx-acts" });
    if (e.type === "file") acts.append(iconBtn("download", `Download ${e.name}`, (b) => pull([e], b)));
    else if (e.type === "dir") acts.append(iconBtn("arrow-right", `Open ${e.name}`, () => go(e.path)));
    const r = el("div", { className: "fx-row" + (sel.has(e.path) ? " sel" : "") + (open?.path === e.path ? " open" : "") + (cutting(e) ? " cut" : "") + (isHidden(e.name) ? " hidden-file" : "") },
      tick(e), fileIcon(e.name, e.type),
      nameCell(e),
      el("span", { className: "num hide-sm muted", textContent: sizeText(e) }),
      el("span", { className: "hide-sm muted", textContent: when(e) }),
      acts);
    wire(r, e);
    return r;
  }
  function tile(e) {
    const kind = e.type === "file" ? fileKind(e.name) : "";
    const thumb = el("div", { className: "fx-thumb" }, fileIcon(e.name, e.type));
    const t = el("div", { className: "fx-tile" + (sel.has(e.path) ? " sel" : "") + (open?.path === e.path ? " open" : "") + (cutting(e) ? " cut" : "") + (isHidden(e.name) ? " hidden-file" : "") },
      tick(e), thumb, nameCell(e),
      el("span", { className: "fx-tmeta", textContent: e.type === "dir" ? (dirSizes.has(e.path) ? `Folder · ${fmtSize(dirSizes.get(e.path))}` : "Folder") : [fmtSize(e.size), when(e)].filter(Boolean).join(" · ") }));
    wire(t, e);
    if ((kind === "image" || kind === "video") && e.size > 0) { thumb.dataset.kind = kind; wantThumb(thumb, e, kind); }
    return t;
  }

  // ---------- thumbnails ----------
  const thumbs = new Map();   // path + mtime -> data URL, or "" when there is none
  const dirIds = new Map();   // folder -> Promise<Map(name -> media id)>
  const queue = new Map();    // key -> { e, kind, imgs: [thumb box] }
  let pumping = false, companionOff = false;
  const thumbKey = (e) => `${e.path}|${e.mtime}`;
  const thumbIO = new IntersectionObserver((seen) => {
    for (const s of seen) {
      if (!s.isIntersecting) continue;
      thumbIO.unobserve(s.target);
      const w = s.target._want; if (!w) continue;
      const k = thumbKey(w.e);
      if (!queue.has(k)) queue.set(k, { e: w.e, kind: w.kind, boxes: [] });
      queue.get(k).boxes.push(s.target);
    }
    pump();
  }, { rootMargin: "300px" });
  function paintThumb(box, url) {
    if (!url) return box.classList.add("none");
    box.replaceChildren(el("img", { src: url, alt: "", loading: "lazy" }));
    box.classList.add("has");
  }
  function wantThumb(box, e, kind) {
    const k = thumbKey(e);
    if (thumbs.has(k)) return paintThumb(box, thumbs.get(k));
    box._want = { e, kind };
    thumbIO.observe(box);
  }
  // The phone's /sdcard is /storage/emulated/0 in its media index.
  const indexPath = (p) => p.replace(/^\/sdcard(?=\/|$)/, "/storage/emulated/0");
  function idsIn(dir) {
    if (!dirIds.has(dir)) dirIds.set(dir, (async () => {
      const d = indexPath(dir).replace(/'/g, "''");
      const out = await sh(`content query --uri content://media/external/file --projection _id:_data:media_type --where ${q(`_data LIKE '${d}/%' AND _data NOT LIKE '${d}/%/%' AND media_type IN (1,3)`)}`).catch(() => "");
      const ids = new Map();
      for (const l of out.split("\n")) { const m = /_id=(\d+), _data=(.*), media_type=\d+\s*$/.exec(l); if (m) ids.set(m[2].slice(m[2].lastIndexOf("/") + 1), Number(m[1])); }
      return ids;
    })());
    return dirIds.get(dir);
  }
  /** A small picture made here from the file itself (no companion): pictures up to 8 MB only. */
  async function shrink(e) {
    if (e.size > THUMB_READ_LIMIT) return "";
    const bmp = await createImageBitmap(new Blob([await readBytes(e.path)]), { resizeWidth: 256, resizeQuality: "medium" });
    const c = el("canvas", { width: bmp.width, height: bmp.height });
    c.getContext("2d").drawImage(bmp, 0, 0);
    bmp.close?.();
    return c.toDataURL("image/jpeg", 0.8);
  }
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.size && getAdb()) {
        const first = queue.values().next().value;
        const dir = parent(first.e.path), kind = first.kind;
        // Up to 40 of the same kind in the same folder go to the companion in one call.
        const batch = [...queue].filter(([, w]) => w.kind === kind && parent(w.e.path) === dir).slice(0, 40);
        for (const [k] of batch) queue.delete(k);
        const ids = companionOff ? new Map() : await idsIn(dir);
        let got = {};
        const withId = batch.filter(([, w]) => ids.has(w.e.name));
        if (withId.length && ctx.cc) {
          try { got = await ctx.cc("media.thumbs", { kind, ids: withId.map(([, w]) => ids.get(w.e.name)), size: 256 }); }
          catch { companionOff = true; }
        }
        for (const [k, w] of batch) {
          const b64 = ids.has(w.e.name) ? got[String(ids.get(w.e.name))] : null;
          let url = b64 ? `data:image/jpeg;base64,${b64}` : "";
          if (!url && kind === "image") url = await shrink(w.e).catch(() => "");
          thumbs.set(k, url);
          if (thumbs.size > 2000) thumbs.delete(thumbs.keys().next().value);
          for (const box of w.boxes) if (box.isConnected) paintThumb(box, url);
        }
      }
    } finally { pumping = false; }
  }

  // ---------- selection, clipboard and the bars under the toolbar ----------
  const picked = () => (results || listing).filter((e) => sel.has(e.path));
  const cutting = (e) => clip?.mode === "cut" && clip.items.some((x) => x.path === e.path);
  function renderSelBar() {
    const items = picked();
    selBar.hidden = !items.length;
    if (!items.length) return;
    const files = items.filter((e) => e.type === "file");
    selBar.replaceChildren(
      el("b", { textContent: `${items.length} selected` }),
      group(
        groupBtn("download", files.length === items.length ? "Download" : "Download the files: folders can be compressed first", () => { if (!files.length) return toast("Folders can't be downloaded directly: compress them first"); return pull(files); }),
        groupBtn("copy", `Copy: ${MOD}C, then paste in another folder`, () => setClip("copy", items)),
        groupBtn("scissors", `Cut: ${MOD}X, then paste in another folder to move`, () => setClip("cut", items)),
        groupBtn("archive", "Compress into a zip", () => compress(items)),
        deleteBtn(items),
        groupBtn("x", "Clear the selection: Esc", () => { sel.clear(); renderList(); })));
  }
  function setClip(mode, items) {
    const dirs = new Set(items.map((e) => parent(e.path)));
    clip = { mode, items: items.map((e) => ({ ...e })), from: dirs.size === 1 ? [...dirs][0] : cwd };
    toast(`${mode === "copy" ? "Copied" : "Cut"} ${items.length === 1 ? `“${items[0].name}”` : `${items.length} items`}. Open a folder and paste`);
    sel.clear(); renderList();
  }
  function renderClip() {
    clipBar.hidden = !clip;
    if (!clip) return;
    const n = clip.items.length, what = n === 1 ? `“${clip.items[0].name}”` : `${n} items`;
    const paste = textBtn("clipboard-paste", clip.mode === "copy" ? "Paste here" : "Move here", () => pasteHere(), "primary");
    tipFor(paste, `${clip.mode === "copy" ? "Paste" : "Move"} into ${cwd.split("/").pop() || "Phone"}: ${MOD}V`);
    clipBar.replaceChildren(icon(clip.mode === "copy" ? "copy" : "scissors"),
      el("span", { textContent: `${what} ${clip.mode === "copy" ? "copied" : "cut"} from ${clip.from.split("/").pop() || "Phone"}` }),
      paste, iconBtn("x", "Forget: nothing is copied or moved", () => { clip = null; renderList(); }));
  }
  /** Copies or moves the clipboard into the open folder, on the phone (cp -r / mv). */
  async function pasteHere() {
    if (!clip) return;
    const { mode, items } = clip, to = cwd;
    const into = (e) => to === e.path || to.startsWith(e.path + "/");
    if (items.some((e) => e.type === "dir" && into(e))) return toast("A folder can't go inside itself");
    if (mode === "cut" && items.every((e) => parent(e.path) === to)) return toast("They're already in this folder");
    const taken = new Set(listing.map((e) => e.name));
    const target = (name) => {
      if (!taken.has(name)) { taken.add(name); return name; }
      const m = /^(.*?)(\.[^.]+)?$/.exec(name), stem = m[1] || name, ext = m[2] || "";
      for (let i = 2; ; i++) { const n = `${stem} (${i})${ext}`; if (!taken.has(n)) { taken.add(n); return n; } }
    };
    const done = await work(`${mode === "copy" ? "Copying" : "Moving"} ${items.length === 1 ? items[0].name : `${items.length} items`}…`, async (say, j) => {
      let n = 0;
      for (const e of items) {
        stopIf(j);
        if (mode === "cut" && parent(e.path) === to) { n++; continue; }
        say(`${mode === "copy" ? "Copying" : "Moving"} ${e.name}`, n, items.length, "items");
        const dest = join(to, target(e.name));
        await run(mode === "copy" ? `cp -r -- ${q(e.path)} ${q(dest)}` : `mv -- ${q(e.path)} ${q(dest)}`);
        n++;
      }
      toast(`${mode === "copy" ? "Copied" : "Moved"} ${items.length === 1 ? items[0].name : `${items.length} items`} into ${to.split("/").pop() || "Phone"}`);
    });
    if (done && mode === "cut") clip = null;
    dirSizes.clear();
    await load(cwd);
  }

  // ---------- actions ----------
  /** Downloads files from the phone to this computer: [{ path, name, size }]. */
  async function pull(list, btn) {
    if (btn) btn.disabled = true;
    try {
      await work(list.length === 1 ? `Downloading ${list[0].name}…` : `Downloading ${list.length} files…`, async (say, j) => {
        const total = list.reduce((t, f) => t + (Number(f.size) || 0), 0);
        let before = 0, n = 0;
        const saved = [];
        for (const f of list) {
          stopIf(j);
          const what = list.length > 1 ? `Downloading ${f.name} (${++n} of ${list.length})` : `Downloading ${f.name}`;
          const out = await saveStream(f.name);
          if (out === null) { before += Number(f.size) || 0; continue; } // the save window was cancelled: skip this one
          say(what, before, total);
          if (out) {
            let got = 0;
            await pullToFile(f.path, out, (g) => { got = g; say(what, before + g, total); }, j);
            before += Number(f.size) || got;
            saved.push(out.name);
          } else {
            const bytes = await readBytes(f.path, Infinity, (got) => say(what, before + got, total), j);
            before += Number(f.size) || bytes.length;
            download(new Blob([bytes]), f.name);
          }
        }
        if (saved.length) toast(saved.length === 1 ? `Saved ${saved[0]}` : `Saved ${saved.length} files`);
      });
    } finally { if (btn) btn.disabled = false; }
  }
  async function remove(items) {
    await run(`rm -rf -- ${items.map((e) => q(e.path)).join(" ")}`);
    toast(items.length === 1 ? `Deleted ${items[0].name}` : `Deleted ${items.length} items`);
    if (open && items.some((e) => e.path === open.path)) closeSide();
    for (const e of items) sel.delete(e.path);
    if (clip) { clip.items = clip.items.filter((x) => !items.some((e) => e.path === x.path)); if (!clip.items.length) clip = null; }
    if (results) results = results.filter((x) => !items.some((e) => e.path === x.path));
    await load(cwd);
  }
  /** The bar under the toolbar for one short question: a new folder's name, or a new name. */
  function ask({ iconOf, value = "", placeholder, label, go: act, selectStem = false }) {
    const input = el("input", { type: "text", value, placeholder });
    input.setAttribute("aria-label", placeholder);
    const done = () => { newBox.hidden = true; newBox.replaceChildren(); main.focus(); };
    const ok = async () => { if (await act(input.value)) done(); };
    input.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") ok().catch(showError); else if (e.key === "Escape") done(); };
    newBox.replaceChildren(iconOf, input, textBtn("check", label, ok, "primary"), textBtn("x", "Cancel", done));
    newBox.hidden = false; input.focus();
    if (selectStem) input.setSelectionRange(0, value.replace(/\.[^.]+$/, "").length || value.length); else input.select();
  }
  function showNewFolder() {
    ask({ iconOf: fileIcon("", "dir"), placeholder: "Folder name", label: "Create", go: async (v) => {
      const name = v.trim();
      if (!name || /[/\0]/.test(name) || name === "." || name === "..") { toast("Type a folder name without “/”"); return false; }
      await run(`mkdir -- ${q(join(cwd, name))}`);
      toast(`Created ${name}`); await load(cwd); return true;
    } });
  }
  const showRename = (entry) => ask({ iconOf: fileIcon(entry.name, entry.type), value: entry.name, placeholder: "New name", label: "Rename", selectStem: entry.type !== "dir", go: (v) => rename(entry, v) });
  async function rename(entry, to) {
    const name = to.trim();
    if (!name || name === entry.name) return true;
    if (/[/\0]/.test(name)) { toast("A name can't contain “/”"); return false; }
    const dir = parent(entry.path);
    if (dir === cwd && listing.some((e) => e.name === name)) { toast("Something with that name is already here"); return false; }
    const ok = await confirmDialog({ title: `Rename “${entry.name}”?`, details: [`${entry.name}  →  ${name}`], confirm: "Rename",
      body: "Apps that look for it by its old name may not find it any more." });
    if (!ok) return false;
    await run(`mv -- ${q(entry.path)} ${q(join(dir, name))}`);
    if (!deep && filter === entry.name.toLowerCase()) { filter = name.toLowerCase(); search.value = name; } // still picked out (Search everything)
    toast(`Renamed to ${name}`);
    if (open?.path === entry.path) closeSide();
    sel.delete(entry.path);
    await load(cwd);
    return true;
  }
  /** Works out how much each folder holds (du), one at a time so it can be stopped. */
  async function measure(dirs) {
    if (!dirs.length) return toast("There are no folders here");
    await work(dirs.length === 1 ? `Measuring ${dirs[0].name}…` : `Measuring ${dirs.length} folders…`, async (say, j) => {
      let n = 0;
      for (const d of dirs) {
        stopIf(j);
        say(`Measuring ${d.name}`, n++, dirs.length, "items");
        const out = await sh(`du -sk -- ${q(d.path)} 2>/dev/null | tail -n 1`).catch(() => "");
        const kb = Number(out.trim().split(/\s+/)[0]);
        if (kb >= 0 && out.trim()) dirSizes.set(d.path, kb * 1024);
        renderList();
      }
    });
    renderList();
  }

  // A name that isn't taken in this folder: "Photos.zip", then "Photos (2).zip".
  const freeName = (stem, ext) => { let n = stem + ext; for (let i = 2; listing.some((e) => e.name === n); i++) n = `${stem} (${i})${ext}`; return n; };

  /** Zips files and folders into this folder. The data passes through this computer: read, zipped, written back. */
  async function compress(items) {
    const name = freeName(items.length === 1 ? items[0].name.replace(/\.[^.]+$/, "") || items[0].name : cwd.split("/").filter(Boolean).pop() || "Archive", ".zip");
    const dest = join(cwd, name);
    const ok = await work(`Compressing into ${name}…`, async (say, j) => {
      const files = [];
      const walk = async (path, rel, type, size, mtime) => {
        stopIf(j);
        if (type === "dir") {
          for (const c of await withSync((s) => s.readdir(path))) if (c.name !== "." && c.name !== "..") await walk(join(path, c.name), `${rel}/${c.name}`, rawType(c), Number(c.size) || 0, Number(c.mtime) || 0);
        } else if (type === "file") files.push({ path, rel, size, mtime });
      };
      say("Listing what to compress…");
      for (const e of items) await walk(e.path, e.name, e.type, e.size, e.mtime);
      if (!files.length) throw new Error("There are no files in what you selected.");
      const total = files.reduce((n, f) => n + f.size, 0); let done = 0, failed = null, ctl;
      const out = new ReadableStream({ start(c) { ctl = c; } }, new ByteLengthQueuingStrategy({ highWaterMark: 8 << 20 }));
      const zip = new Zip((err, chunk, final) => { if (err) { failed = err; ctl.error(err); return; } ctl.enqueue(chunk); if (final) ctl.close(); });
      const writing = withSync((s) => s.write({ filename: dest, file: out, permission: 0o660 }));
      writing.catch(() => {});
      try {
        for (const f of files) {
          const part = STORED.has(extOf(f.rel)) ? new ZipPassThrough(f.rel) : new ZipDeflate(f.rel, { level: 6 });
          if (f.mtime) part.mtime = new Date(f.mtime * 1000);
          zip.add(part);
          await withSync(async (s) => {
            const reader = s.read(f.path).getReader();
            for (;;) {
              const { done: end, value } = await reader.read(); if (end) break;
              if (j.cancelled || failed) { reader.cancel().catch(() => {}); throw failed || new Error("cancelled"); }
              part.push(value.slice(), false); done += value.length;
              say(`Compressing ${f.rel.split("/").pop()}`, done, total);
              while (ctl.desiredSize <= 0 && !j.cancelled) await new Promise((r) => setTimeout(r, 20)); // the phone is still writing
            }
          });
          part.push(new Uint8Array(0), true);
        }
        zip.end();
        await writing;
      } catch (e) {
        try { ctl.error(e); } catch {}
        await writing.catch(() => {});
        await sh(`rm -f -- ${q(dest)}`).catch(() => {}); // no half-written archive is left behind
        throw e;
      }
      toast(`Created ${name}`);
    });
    sel.clear();
    await load(cwd);
    return ok;
  }

  const ARCHIVE = /\.(zip|jar|tar|tgz|tar\.gz|tar\.bz2|tar\.xz|gz)$/i;
  const canExtract = (name) => ARCHIVE.test(name);
  /** Unpacks an archive into a new folder beside it, on the phone itself (unzip / tar); zip falls back to this computer. */
  async function extract(entry) {
    const lower = entry.name.toLowerCase(), dir = parent(entry.path);
    const stem = entry.name.replace(/\.(tar\.(gz|bz2|xz)|tgz|zip|jar|tar|gz)$/i, "") || "Extracted";
    const folder = dir === cwd ? freeName(stem, "") : `${stem} (extracted)`, dest = join(dir, folder), src = q(entry.path), d = q(dest);
    await work(`Extracting ${entry.name}…`, async (say, j) => {
      if (/\.(zip|jar)$/.test(lower)) {
        try { await run(`mkdir -p -- ${d} && unzip -o -q ${src} -d ${d}`); }
        catch (e) {
          if (!/not found|inaccessible|applet/i.test(e.message)) { await sh(`rmdir -- ${d}`).catch(() => {}); throw e; }
          // No unzip on this phone: unpack on this computer and send the files back.
          if (Number(entry.size) > ZIP_LIMIT) throw new Error(`This phone has no unzip tool, and the archive is too large (${fmtSize(entry.size)}) to unpack on this computer.`);
          say("Reading the archive…");
          const files = unzipSync(await readBytes(entry.path));
          const names = Object.keys(files).filter((n) => !n.endsWith("/") && !n.split("/").includes(".."));
          let n = 0;
          for (const name of names) {
            stopIf(j); say(`Extracting ${name.split("/").pop()}`, ++n, names.length, "items");
            const to = join(dest, name);
            await run(`mkdir -p -- ${q(parent(to))}`);
            await withSync((s) => s.write({ filename: to, file: new Blob([files[name]]).stream(), permission: 0o660 }));
          }
        }
      } else if (/\.gz$/.test(lower) && !/\.tar\.gz$/.test(lower)) {
        await run(`mkdir -p -- ${d} && gzip -dc ${src} > ${q(join(dest, entry.name.replace(/\.gz$/i, "")))}`);
      } else {
        const flag = /\.(tar\.gz|tgz)$/.test(lower) ? "z" : /\.tar\.bz2$/.test(lower) ? "j" : /\.tar\.xz$/.test(lower) ? "J" : "";
        await run(`mkdir -p -- ${d} && tar -x${flag}f ${src} -C ${d}`);
      }
      toast(`Extracted into ${folder}`);
    });
    await load(cwd);
  }

  // ---------- uploading: the Upload button, and files or folders dropped from this computer ----------
  /** Sends [{ file, rel }] into `dir` on the phone; rel may hold sub-folders ("Trip/IMG_1.jpg"). */
  async function uploadFiles(items, dir) {
    if (!items.length) return;
    const n = items.length, label = n === 1 ? items[0].file.name : `${n} files`;
    await work(`Uploading ${label}…`, async (say, j) => {
      const total = items.reduce((t, x) => t + x.file.size, 0);
      let i = 0, sent = 0;
      const made = new Set();
      for (const { file: f, rel } of items) {
        stopIf(j);
        const what = n > 1 ? `Uploading ${f.name} (${++i} of ${n})` : `Uploading ${f.name}`;
        say(what, sent, total);
        const to = join(dir, rel);
        const folder = parent(to);
        if (folder !== dir && !made.has(folder)) { await run(`mkdir -p -- ${q(folder)}`); made.add(folder); }
        const file = countBytes(f.stream(), (b) => { sent += b; say(what, sent, total); }, () => stopIf(j));
        try { await withSync((s) => s.write({ filename: to, file, permission: 0o660, mtime: Math.floor(f.lastModified / 1000) })); }
        catch (e) { if (j.cancelled) await sh(`rm -f -- ${q(to)}`).catch(() => {}); throw e; } // no half-uploaded file is left
      }
      toast(`Uploaded ${label}${dir !== cwd ? ` into ${dir.split("/").pop()}` : ""}`);
    });
    await load(cwd);
  }
  upload.onchange = async () => {
    const files = [...upload.files]; upload.value = "";
    await uploadFiles(files.map((file) => ({ file, rel: file.name })), cwd).catch(showError);
  };
  /** What was dropped, folders included (read through the entries API). */
  async function dropped(dt) {
    const out = [];
    const walk = async (entry, prefix) => {
      if (entry.isFile) { const file = await new Promise((res, rej) => entry.file(res, rej)); out.push({ file, rel: prefix + file.name }); return; }
      if (!entry.isDirectory) return;
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c, `${prefix}${entry.name}/`);
      }
    };
    const entries = [...dt.items].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.length) for (const e of entries) await walk(e, "");
    else for (const file of dt.files) out.push({ file, rel: file.name });
    return out;
  }
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  let dropDepth = 0;
  function addDropTarget(node, dirOf) {
    node.addEventListener("dragover", (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); node.classList.add("drop-on"); setDropHint(dirOf()); });
    node.addEventListener("dragleave", () => node.classList.remove("drop-on"));
    node.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.stopPropagation(); node.classList.remove("drop-on"); endDrag();
      dropped(e.dataTransfer).then((items) => uploadFiles(items, dirOf())).catch(showError);
    });
  }
  const setDropHint = (dir) => { dropHint.lastChild.textContent = `Drop to upload into ${dir === "/" ? "Phone" : dir.split("/").pop()}`; };
  const endDrag = () => { dropDepth = 0; main.classList.remove("dropping"); };
  main.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; dropDepth++; main.classList.add("dropping"); setDropHint(cwd); });
  main.addEventListener("dragleave", () => { if (--dropDepth <= 0) endDrag(); });
  main.addEventListener("dragover", (e) => { if (!hasFiles(e)) return; e.preventDefault(); setDropHint(cwd); });
  main.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); endDrag();
    dropped(e.dataTransfer).then((items) => uploadFiles(items, cwd)).catch(showError);
  });

  // ---------- the right-click menu ----------
  let menu = null;
  function closeMenu() { menu?.remove(); menu = null; }
  function showMenu(x, y, items) {
    closeMenu();
    menu = el("div", { className: "fx-menu", role: "menu" });
    for (const it of items) {
      if (it === "-") { menu.append(el("div", { className: "fx-msep", role: "separator" })); continue; }
      if (!it) continue;
      const b = el("button", { type: "button", role: "menuitem", className: it.danger ? "danger" : "" }, icon(it.icon), el("span", { textContent: it.label }), el("kbd", { textContent: it.keys || "" }));
      b.disabled = !!it.disabled;
      b.onclick = () => { closeMenu(); Promise.resolve(it.run()).catch(showError); };
      menu.append(b);
    }
    document.body.append(menu);
    const z = document.documentElement.currentCSSZoom || 1;
    const w = menu.offsetWidth * z, h = menu.offsetHeight * z;
    menu.style.left = Math.max(6, Math.min(x, innerWidth * z - w - 6)) / z + "px";
    menu.style.top = Math.max(6, Math.min(y, innerHeight * z - h - 6)) / z + "px";
    menu.querySelector("button:not(:disabled)")?.focus();
    menu.addEventListener("keydown", (e) => {
      const bs = [...menu.querySelectorAll("button:not(:disabled)")], i = bs.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length]?.focus(); }
      else if (e.key === "Escape") { e.preventDefault(); closeMenu(); main.focus(); }
    });
  }
  addEventListener("pointerdown", (e) => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
  addEventListener("blur", closeMenu);
  addEventListener("scroll", closeMenu, true);
  function menuFor(x, y, items) {
    const one = items.length === 1 ? items[0] : null, files = items.filter((e) => e.type === "file");
    showMenu(x, y, [
      one && { icon: one.type === "dir" ? "folder-open" : "eye", label: one.type === "dir" ? "Open" : "Preview", keys: "Enter", run: () => openEntry(one) },
      one?.rel ? { icon: "folder", label: "Show in its folder", run: () => go(parent(one.path)) } : null,
      files.length && { icon: "download", label: files.length === 1 ? "Download" : `Download ${files.length} files`, run: () => pull(files) },
      "-",
      { icon: "copy", label: "Copy", keys: `${MOD}C`, run: () => setClip("copy", items) },
      { icon: "scissors", label: "Cut", keys: `${MOD}X`, run: () => setClip("cut", items) },
      one?.type === "dir" && clip ? { icon: "clipboard-paste", label: `${clip.mode === "copy" ? "Paste" : "Move"} into this folder`, run: async () => { await go(one.path); await pasteHere(); } } : null,
      "-",
      one && { icon: "pencil", label: "Rename", keys: "F2", run: () => showRename(one) },
      { icon: "archive", label: "Compress into a zip", run: () => compress(items) },
      one?.type === "file" && canExtract(one.name) ? { icon: "archive-restore", label: "Extract here", run: () => extract(one) } : null,
      items.some((e) => e.type === "dir") ? { icon: "ruler", label: items.length === 1 ? "Folder size" : "Folder sizes", run: () => measure(items.filter((e) => e.type === "dir")) } : null,
      "-",
      { icon: "trash-2", label: items.length === 1 ? "Delete" : `Delete ${items.length} items`, keys: isMac ? "⌘⌫" : "Delete", danger: true, run: async () => { if (await askDelete(items)) await remove(items); } },
    ]);
  }
  function menuForFolder(x, y) {
    showMenu(x, y, [
      clip && { icon: "clipboard-paste", label: clip.mode === "copy" ? "Paste here" : "Move here", keys: `${MOD}V`, run: () => pasteHere() },
      clip && "-",
      { icon: "folder-plus", label: "New folder", run: () => showNewFolder() },
      { icon: "upload", label: "Upload files…", run: () => upload.click() },
      "-",
      { icon: "check", label: "Select all", keys: `${MOD}A`, run: () => { for (const e of shown()) sel.add(e.path); renderList(); } },
      { icon: view === "grid" ? "list" : "layout-grid", label: view === "grid" ? "Show as a list" : "Show as a grid", run: () => setView(view === "grid" ? "list" : "grid") },
      { icon: showHidden ? "eye-off" : "eye", label: showHidden ? "Hide hidden files" : "Show hidden files", run: () => hiddenBtn.click() },
      { icon: "ruler", label: "Folder sizes", run: () => measure(shown().filter((e) => e.type === "dir")) },
      { icon: "refresh-cw", label: "Reload", run: () => load(cwd) },
    ]);
  }
  list.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-path]")) return; e.preventDefault(); menuForFolder(e.clientX, e.clientY); });

  // ---------- keyboard ----------
  const items = () => [...list.querySelectorAll("[data-path]")];
  function focusItem(i) { const all = items(); if (!all.length) return; all[Math.max(0, Math.min(i, all.length - 1))].focus(); }
  const byPath = (p) => (results || listing).find((e) => e.path === p);
  main.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, select, .fx-side") || e.isComposing) return;
    const mod = e.metaKey || e.ctrlKey, cur = document.activeElement?.closest?.("[data-path]");
    const all = items(), i = cur ? all.indexOf(cur) : -1, entry = cur ? byPath(cur.dataset.path) : null;
    // In the grid, ↑ and ↓ jump a whole row: the number of tiles that share the first one's top.
    const perRow = view === "grid" && all.length ? all.filter((t) => t.offsetTop === all[0].offsetTop).length : 1;
    const step = { ArrowDown: perRow, ArrowUp: -perRow, ArrowRight: view === "grid" ? 1 : 0, ArrowLeft: view === "grid" ? -1 : 0 }[e.key];
    if (step && !e.altKey) { e.preventDefault(); focusItem(i < 0 ? 0 : i + step); if (e.shiftKey && cur) { const to = document.activeElement?.dataset.path; if (to) selectRange(anchor || cur.dataset.path, to); focusItem(items().findIndex((x) => x.dataset.path === to)); } return; }
    if (e.key === "Home" || e.key === "End") { e.preventDefault(); focusItem(e.key === "Home" ? 0 : all.length - 1); return; }
    if (e.key === "Enter" && entry) { e.preventDefault(); openEntry(entry).catch(showError); return; }
    if (e.key === " " && entry) { e.preventDefault(); anchor = entry.path; toggle(entry.path); list.querySelector(`[data-path="${CSS.escape(entry.path)}"]`)?.focus(); return; }
    if (e.key === "F2" && entry) { e.preventDefault(); showRename(entry); return; }
    if ((e.key === "Backspace" && !mod) || (e.altKey && e.key === "ArrowUp")) { e.preventDefault(); if (cwd !== "/") go(parent(cwd)).catch(showError); return; }
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); (e.key === "ArrowLeft" ? goBack() : goForward()).catch(showError); return; }
    if (e.key === "Delete" || (mod && e.key === "Backspace")) {
      const its = picked().length ? picked() : entry ? [entry] : [];
      if (its.length) { e.preventDefault(); askDelete(its).then((ok) => ok && remove(its)).catch(showError); }
      return;
    }
    if (mod && e.key.toLowerCase() === "a") { e.preventDefault(); for (const x of shown()) sel.add(x.path); renderList(); return; }
    if (mod && (e.key.toLowerCase() === "c" || e.key.toLowerCase() === "x")) {
      const its = picked().length ? picked() : entry ? [entry] : [];
      if (its.length && !window.getSelection()?.toString()) { e.preventDefault(); setClip(e.key.toLowerCase() === "c" ? "copy" : "cut", its); }
      return;
    }
    if (mod && e.key.toLowerCase() === "v" && clip) { e.preventDefault(); pasteHere().catch(showError); return; }
    if (mod && e.key.toLowerCase() === "f") { e.preventDefault(); search.focus(); search.select(); return; }
    if (e.key === "Escape") { if (sel.size) { sel.clear(); renderList(); } else if (open) closeSide(); else if (clip) { clip = null; renderList(); } }
  });
  // The mouse's back and forward buttons.
  wrap.addEventListener("mouseup", (e) => { if (e.button === 3) { e.preventDefault(); goBack().catch(showError); } else if (e.button === 4) { e.preventDefault(); goForward().catch(showError); } });

  // ---------- side panel: preview and details ----------
  function closeSide() {
    token++; open = null;
    if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
    side.hidden = true; side.replaceChildren(); wrap.classList.remove("with-side");
    for (const r of list.querySelectorAll(".open")) r.classList.remove("open");
  }
  async function showSide(entry) {
    closeSide();
    open = entry; const mine = ++token;
    wrap.classList.add("with-side"); side.hidden = false;
    renderList();
    const body = el("div", { className: "fx-prev" }, el("div", { className: "fx-wait" }, el("span", { className: "spin" }), " Loading the preview…"));
    const nameInput = el("input", { type: "text", value: entry.name, className: "fx-rename", hidden: true });
    nameInput.setAttribute("aria-label", "New name");
    const title = el("b", { className: "fx-title", textContent: entry.name, title: entry.name });
    nameInput.onkeydown = (e) => { if (e.key === "Enter") rename(entry, nameInput.value).catch(showError); else if (e.key === "Escape") { nameInput.hidden = true; title.hidden = false; } };
    const kindName = KIND_NAMES[entry.kind] || "File", ext = extOf(entry.name);
    const meta = el("dl", { className: "fx-meta" },
      ...[["Type", ext ? `${kindName} (.${ext})` : kindName], ["Size", `${fmtSize(entry.size)} (${Number(entry.size).toLocaleString()} bytes)`], ["Modified", when(entry)], ["Folder", parent(entry.path)]]
        .flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v, title: v })]));
    const acts = el("div", { className: "fx-actions" }, group(
      groupBtn("download", "Download", (b) => pull([entry], b)),
      groupBtn("copy", `Copy: ${MOD}C, then paste in another folder`, () => setClip("copy", [entry])),
      groupBtn("scissors", `Cut: ${MOD}X, then paste in another folder to move`, () => setClip("cut", [entry])),
      canExtract(entry.name) ? groupBtn("archive-restore", "Extract here", () => extract(entry)) : null,
      groupBtn("archive", "Compress into a zip", () => compress([entry])),
      groupBtn("pencil", "Rename: F2", () => { title.hidden = true; nameInput.hidden = false; nameInput.focus(); nameInput.setSelectionRange(0, entry.name.replace(/\.[^.]+$/, "").length); }),
      deleteBtn([entry])));
    side.replaceChildren(
      el("div", { className: "fx-sidehead" }, fileIcon(entry.name), el("div", { className: "fx-sidename" }, title, nameInput), iconBtn("x", "Close the preview: Esc", closeSide)),
      body, meta, acts);
    try {
      const view = await preview(entry, () => mine === token);
      if (mine === token) body.replaceChildren(view);
    } catch (e) {
      if (mine === token) body.replaceChildren(note(`Couldn't open this file: ${e?.message || e}`));
    }
  }
  const note = (text) => el("div", { className: "fx-none" }, icon("eye"), el("div", { textContent: text }));
  const hexDump = (bytes) => {
    const lines = [];
    for (let i = 0; i < bytes.length; i += 16) {
      const part = bytes.subarray(i, i + 16);
      lines.push(i.toString(16).padStart(6, "0") + "  " + [...part].map((b) => b.toString(16).padStart(2, "0")).join(" ").padEnd(48) + " " + [...part].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : "·")).join(""));
    }
    return lines.join("\n");
  };
  const looksBinary = (bytes) => { let odd = 0; const n = Math.min(bytes.length, 4096); for (let i = 0; i < n; i++) if (bytes[i] === 0 || (bytes[i] < 9)) odd++; return n > 0 && odd / n > 0.02; };
  const MIME = { svg: "image/svg+xml", mp4: "video/mp4", m4v: "video/mp4", mov: "video/mp4", webm: "video/webm", mkv: "video/webm", "3gp": "video/3gpp", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", flac: "audio/flac" };

  /** Builds the preview for one file. `live()` says whether the panel still shows this file. */
  async function preview(entry, live) {
    const size = Number(entry.size) || 0, ext = extOf(entry.name), kind = entry.kind;
    if (!size) return note("This file is empty.");
    const media = (tag) => new Promise((resolve) => {
      (async () => {
        if (size > MEDIA_LIMIT) return resolve(note(`Too large to preview (${fmtSize(size)}). Download it to open it.`));
        const blob = new Blob([await readBytes(entry.path)], { type: MIME[ext] || "" });
        if (!live()) return resolve(el("div"));
        blobUrl = URL.createObjectURL(blob);
        // Videos and sounds get the app's player (./player.js); pictures are a plain <img>.
        const p = tag === "video" ? videoPlayer({ src: blobUrl, title: entry.name, autoplay: false, compact: true })
          : tag === "audio" ? audioPlayer({ src: blobUrl, title: entry.name }) : null;
        const m = p ? p.video || p.audio : el(tag, { src: blobUrl, className: "fx-media" });
        m.onerror = () => resolve(note(tag === "img" ? "This picture format can't be shown here. Download it to open it." : "This format can't be played here. Download it to open it."));
        if (tag === "img") { m.alt = entry.name; m.onload = () => resolve(m); } else { m.onloadedmetadata = () => resolve(p.node); }
      })().catch((e) => resolve(note(`Couldn't open this file: ${e?.message || e}`)));
    });
    if (kind === "image") return media("img");
    if (kind === "video") return media("video");
    if (kind === "audio") return media("audio");

    const zipLike = kind === "apk" || ["zip", "jar", "docx", "xlsx", "pptx", "odt", "ods", "odp", "epub"].includes(ext);
    if (zipLike) {
      if (size > ZIP_LIMIT) return note(`Too large to look inside (${fmtSize(size)}).`);
      const data = await readBytes(entry.path);
      if (ext === "docx" || ext === "odt") { // the text of the document, without its layout
        const inner = ext === "docx" ? "word/document.xml" : "content.xml";
        const got = unzipSync(data, { filter: (f) => f.name === inner })[inner];
        if (got) {
          const text = strFromU8(got).replace(/<\/(w:p|text:p|text:h)>/g, "\n").replace(/<(w:tab|text:tab)[^>]*>/g, "\t").replace(/<[^>]+>/g, "")
            .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
          return el("div", {}, el("div", { className: "fx-hint", textContent: "Text only; pictures and layout aren't shown." }), el("pre", { className: "fx-text fx-wraptext", textContent: text.slice(0, 200000) || "(no text)" }));
        }
      }
      const inside = [];
      unzipSync(data, { filter: (f) => { inside.push({ name: f.name, size: f.originalSize }); return false; } });
      const files = inside.filter((f) => !f.name.endsWith("/"));
      return el("div", {},
        el("div", { className: "fx-hint", textContent: `${files.length.toLocaleString()} file${files.length === 1 ? "" : "s"} inside · ${fmtSize(files.reduce((n, f) => n + f.size, 0))} unpacked` }),
        el("div", { className: "fx-zip" }, ...files.slice(0, 500).map((f) => el("div", { className: "fx-zrow" }, fileIcon(f.name), el("span", { textContent: f.name, title: f.name }), el("span", { className: "muted", textContent: fmtSize(f.size) }))),
          files.length > 500 ? el("div", { className: "muted small", textContent: `…and ${(files.length - 500).toLocaleString()} more` }) : ""));
    }
    if (kind === "archive") return note("Extract this archive to see what is inside.");
    if (kind === "pdf" || kind === "sheet" && ext !== "csv" && ext !== "tsv" || kind === "slides" || kind === "doc")
      return note("This kind of document can't be shown here. Download it to open it on this computer.");

    const bytes = await readBytes(entry.path, TEXT_PREVIEW);
    const cut = size > bytes.length ? el("div", { className: "fx-hint", textContent: `Showing the first ${fmtSize(bytes.length)} of ${fmtSize(size)}.` }) : "";
    if (!TEXT_KINDS.has(kind) && ext !== "csv" && ext !== "tsv" && looksBinary(bytes)) {
      return el("div", {}, el("div", { className: "fx-hint", textContent: "No preview for this type. These are its first bytes." }), el("pre", { className: "fx-text fx-hex", textContent: hexDump(bytes.subarray(0, 512)) }));
    }
    let text = new TextDecoder("utf-8").decode(bytes);
    if ((ext === "csv" || ext === "tsv") && text.trim()) {
      const sep = ext === "tsv" ? "\t" : (text.split("\n")[0].split(";").length > text.split("\n")[0].split(",").length ? ";" : ",");
      const rows = text.split(/\r?\n/).filter(Boolean).slice(0, 200).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, "")));
      return el("div", {}, cut, el("div", { className: "fx-tablewrap" }, el("table", { className: "fx-table" }, ...rows.map((r, i) => el("tr", {}, ...r.map((c) => el(i ? "td" : "th", { textContent: c })))))));
    }
    if (ext === "json" && size <= bytes.length) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch {} }
    return el("div", {}, cut, el("pre", { className: "fx-text", textContent: text }));
  }

  paintTools();
  return {
    load: async () => { companionOff = false; dirIds.clear(); await load(cwd); loadPlaces().catch(() => {}); },
    reset() {
      closeSide(); closeMenu(); cwd = "/sdcard"; listing = []; results = null; sel.clear(); clip = null; back.length = 0; fwd.length = 0;
      dirSizes.clear(); thumbs.clear(); dirIds.clear(); queue.clear(); filter = ""; search.value = ""; list.replaceChildren(); cards = []; meter.hidden = true;
    },
    // Search everything (./search.js): open a file's folder with the file picked out by the filter.
    // The next load() (show("files")) reads that folder.
    reveal(path) {
      const at = path.lastIndexOf("/"), name = path.slice(at + 1);
      const dir = at > 0 ? path.slice(0, at) : "/";
      if (dir !== cwd) { back.push(cwd); fwd.length = 0; }
      cwd = dir; filter = name.toLowerCase(); search.value = name; results = null;
      if (deep) deepBtn.click();
    },
  };
}
