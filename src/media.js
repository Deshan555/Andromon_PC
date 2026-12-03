// Photos & Music pages (moved out of ./app.js): the phone's gallery and music library, thumbnails,
// the photo viewer, copying to this computer, duplicates, and the music player dock.
import { $, armedClick, busy, el, emptyBox, fmtDate, fmtSize, nThings, shQuote, showError, spinner, toast } from "./core.js";
import { confirmDialog } from "./confirm.js";
import { countBytes, createProgress } from "./progress.js";
import { toggleDrawer as eqDrawer, onDrawer as onEqDrawer } from "./equalizer.js";
import { initMusicDock, videoPlayer } from "./player.js";
import { openPhotoEditor } from "./photoedit.js";
import { tipFor } from "./iconbtn.js";

/**
 * Sets up the Photos and Music pages and returns what the rest of the app uses. ctx gives the app's
 * state as functions, read when needed: adb(), companionInfo(), current() (the open page),
 * storageTab(); and its helpers: cc, sh, show, withCompanion, withSync.
 */
export function initMedia(ctx) {
  const { cc, sh, show, withCompanion, withSync } = ctx;
  // ---------- Photos & Music ----------
  // The companion supplies Android's media index (names, albums, artists, sizes, paths) and
  // thumbnails; file contents go straight over adb (sync read/write). Deleting goes through the
  // companion so galleries and music apps update; adding pushes the files, then asks the companion
  // to index them.
  const PHOTO_PAGE = 300;
  const media = {
    photos: { items: [], type: "all", album: "", sort: "new", q: "", sel: new Set(), dups: null, shown: 0, list: [] },
    music: { items: [], view: "songs", group: null, q: "", sel: new Set(), dups: null, allAudio: false, list: [], playing: null },
  };
  const mkey = (it) => `${it.kind}:${it.id}`;
  const fmtDuration = (ms) => {
    const s = Math.round(Number(ms) / 1000); if (!isFinite(s) || s <= 0) return "";
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
  };
  const safeFileName = (s) => String(s || "file").replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_").replace(/[. ]+$/, "").slice(0, 150) || "file";
  const parentDir = (p) => String(p || "").replace(/\/[^/]*$/, "");

  function needMedia(kinds) {
    const p = ctx.companionInfo()?.permissions || {};
    const missing = kinds.filter((k) => p[{ image: "MEDIA_IMAGES", video: "MEDIA_VIDEO", audio: "MEDIA_AUDIO" }[k]] === false);
    if (missing.length) throw new Error(`The companion doesn't have access to ${missing.includes("audio") ? "music" : "photos and videos"}. On the phone, open Settings › Apps › Andromon Companion › Permissions and allow “Photos and videos” / “Music and audio”, or remove the companion so Andromon reinstalls it with access.`);
  }

  // ---- thumbnails: requested in batches as tiles scroll into view, cached (LRU) as data URLs ----
  const thumbs = new Map();
  const thumbWant = new Map(); // key -> [img]
  let thumbTimer = null, thumbBusy = false;
  const thumbObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      thumbObserver.unobserve(e.target);
      const key = e.target.dataset.thumb, img = e.target.querySelector("img");
      if (!key || !img) continue;
      if (thumbs.has(key)) { img.src = thumbs.get(key); continue; }
      if (!thumbWant.has(key)) thumbWant.set(key, []);
      thumbWant.get(key).push(img);
    }
    if (thumbWant.size && !thumbTimer) thumbTimer = setTimeout(pumpThumbs, 30);
  }, { rootMargin: "400px" });

  async function pumpThumbs() {
    thumbTimer = null;
    if (thumbBusy || !ctx.adb()) return;
    thumbBusy = true;
    try {
      while (thumbWant.size && ctx.adb()) {
        const keys = [...thumbWant.keys()];
        const kind = keys[0].split(":")[0];
        const batch = keys.filter((k) => k.startsWith(kind + ":")).slice(0, 40);
        let got = {};
        try { got = await cc("media.thumbs", { kind, ids: batch.map((k) => Number(k.split(":")[1])), size: 256 }); } catch (e) { console.warn(e); }
        for (const k of batch) {
          const imgs = thumbWant.get(k) || []; thumbWant.delete(k);
          const b64 = got[k.split(":")[1]];
          const url = b64 ? `data:image/jpeg;base64,${b64}` : "";
          thumbs.set(k, url);
          if (thumbs.size > 1500) thumbs.delete(thumbs.keys().next().value);
          for (const img of imgs) if (url) img.src = url; else img.closest(".mtile, .mcard")?.classList.add("nothumb");
        }
      }
    } finally { thumbBusy = false; }
  }

  // ---- reading files from the phone ----
  async function pullBlob(it, onBytes) {
    return withSync(async (s) => {
      // Folded into the Blob every 16 MB: a Blob made from Blobs only refers to them, and the browser keeps
      // big ones on disk, so the page holds at most 16 MB of a large video at a time instead of all of it.
      const reader = s.read(it.path).getReader(); let parts = [], held = 0, n = 0, blob = new Blob([]);
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        parts.push(value.slice()); held += value.length; n += value.length; onBytes?.(n);
        if (held >= 16 * 1024 * 1024) { blob = new Blob([blob, ...parts]); parts = []; held = 0; }
      }
      return new Blob([blob, ...parts], { type: it.mime || "" });
    });
  }

  /** Copies items into a folder the person picks (album/artist subfolders when there are several). */
  async function exportMedia(items, progressEl, groupOf) {
    if (!items.length) return;
    if (!window.showDirectoryPicker) throw new Error("Copying to a folder needs the Andromon desktop app.");
    let dir;
    try { dir = await window.showDirectoryPicker({ id: "andromon-media", mode: "readwrite" }); }
    catch (e) { if (e.name === "AbortError") return; throw e; }
    const groups = new Set(items.map(groupOf).filter(Boolean));
    const total = items.reduce((s, it) => s + (it.size || 0), 0);
    let done = 0, count = 0, failed = 0;
    const bar = createProgress({ el, fmtSize });
    progressEl.replaceChildren(bar.node); progressEl.hidden = false;
    let copyingName = "";
    const show = () => bar.update(items.length > 1 ? `Copying ${copyingName} (${Math.min(count + 1, items.length)} of ${items.length})` : `Copying ${copyingName}`, done, total);
    try {
      await withSync(async (s) => {
        for (const it of items) {
          try {
            const target = groups.size > 1 && groupOf(it) ? await dir.getDirectoryHandle(safeFileName(groupOf(it)), { create: true }) : dir;
            let name = safeFileName(it.name);
            for (let i = 1; ; i++) {
              try { await target.getFileHandle(name); } catch { break; } // free name
              name = safeFileName(it.name).replace(/(\.[^.]*)?$/, ` (${i})$1`);
            }
            const w = await (await target.getFileHandle(name, { create: true })).createWritable();
            copyingName = it.name; show();
            const reader = s.read(it.path).getReader();
            try {
              for (;;) {
                const { done: end, value } = await reader.read(); if (end) break;
                await w.write(value.slice()); done += value.length;
                show();
              }
              await w.close();
            } catch (e) { await w.abort().catch(() => {}); throw e; }
          } catch (e) { console.warn(it.path, e); failed++; }
          count++; show();
        }
      });
    } finally { progressEl.hidden = true; progressEl.replaceChildren(); }
    toast(`Copied ${count - failed} file${count - failed === 1 ? "" : "s"} to “${dir.name}”${failed ? ` · ${failed} failed` : ""}`);
  }

  /** Pushes files from the computer into [dir] on the phone, then has Android index them. */
  async function addMediaFiles(files, dirFor, progressEl) {
    if (!files.length) return 0;
    const total = files.reduce((s, f) => s + f.size, 0);
    let done = 0, i = 0;
    const paths = [];
    const bar = createProgress({ el, fmtSize });
    bar.update(`Adding ${files.length} file${files.length === 1 ? "" : "s"} to the phone…`);
    progressEl.replaceChildren(bar.node); progressEl.hidden = false;
    try {
      const dirs = new Set(files.map(dirFor));
      for (const d of dirs) await sh(`mkdir -p ${shQuote(d)}`);
      await withSync(async (s) => {
        for (const f of files) {
          i++;
          const dir = dirFor(f);
          let name = safeFileName(f.name);
          for (let n = 1; ; n++) {
            try { await s.stat(`${dir}/${name}`); } catch { break; }
            name = safeFileName(f.name).replace(/(\.[^.]*)?$/, ` (${n})$1`);
          }
          const what = files.length > 1 ? `Adding ${f.name} (${i} of ${files.length})` : `Adding ${f.name}`;
          bar.update(what, done, total);
          await s.write({ filename: `${dir}/${name}`, file: countBytes(f.stream(), (b) => { done += b; bar.update(what, done, total); }), permission: 0o660, mtime: Math.floor(f.lastModified / 1000) });
          paths.push(`${dir}/${name}`);
        }
      });
      bar.update("Adding to the phone's library…");
      await cc("media.scan", { paths });
    } finally { progressEl.hidden = true; progressEl.replaceChildren(); }
    toast(`Added ${paths.length} file${paths.length === 1 ? "" : "s"} (${fmtSize(total)})`);
    return paths.length;
  }

  /** Deletes items through the companion; anything it can't remove is deleted over adb and re-indexed. */
  async function deleteMedia(items) {
    let deleted = 0; const leftover = [];
    for (const kind of ["image", "video", "audio"]) {
      const ids = items.filter((it) => it.kind === kind).map((it) => it.id);
      for (let i = 0; i < ids.length; i += 200) {
        const r = await cc("media.delete", { kind, ids: ids.slice(i, i + 200) });
        deleted += r.deleted;
        for (const f of r.failed || []) if (f.path) leftover.push(f.path);
      }
    }
    if (leftover.length) {
      for (const p of leftover) { const out = (await ctx.adb().rm(p)).trim(); if (!out) deleted++; }
      await cc("media.scan", { paths: leftover }).catch(() => {});
    }
    return deleted;
  }

  function selectionBar(bar, st, all, { onExport, onDelete, onChange }) {
    const chosen = all.filter((it) => st.sel.has(mkey(it)));
    bar.hidden = !chosen.length;
    if (!chosen.length) { bar.replaceChildren(); return; }
    const size = chosen.reduce((s, it) => s + (it.size || 0), 0);
    const clear = el("button", { className: "btn sm", textContent: "Clear", type: "button" });
    clear.onclick = () => { st.sel.clear(); onChange(); };
    const exp = el("button", { className: "btn sm primary", textContent: "Copy to computer…", type: "button" });
    exp.onclick = async () => { busy(exp, true, "Copying…"); try { await onExport(chosen); } catch (e) { showError(e); } finally { if (exp.isConnected) busy(exp, false); } };
    const del = el("button", { className: "btn sm danger", textContent: `Delete ${chosen.length}`, type: "button" });
    armedClick(del, async () => {
      busy(del, true, "Deleting…");
      try { await onDelete(chosen); } catch (e) { showError(e); } finally { if (del.isConnected) busy(del, false); }
    }, { title: `Delete ${nThings(chosen.length, "item")} from the phone?`, details: chosen.map((it) => it.name || it.title).filter(Boolean),
      body: "They are deleted from the phone's storage. Andromon can't bring them back.", confirm: `Delete ${chosen.length}` });
    bar.replaceChildren(el("b", { textContent: `${chosen.length} selected` }), el("span", { className: "muted small", textContent: fmtSize(size), style: "flex:1" }), clear, exp, del);
  }

  // ---------------- Photos ----------------
  async function loadPhotos(force = false) {
    await withCompanion($("phGate"), $("phMain"), async () => {
      needMedia(["image", "video"]);
      const st = media.photos;
      if (force || !st.loaded) {
        $("phSummary").textContent = "Reading the phone's gallery…";
        const [images, videos] = await Promise.all([cc("media.list", { kind: "image" }), cc("media.list", { kind: "video" })]);
        st.items = [...images.map((x) => ({ ...x, kind: "image" })), ...videos.map((x) => ({ ...x, kind: "video" }))];
        st.loaded = true;
        const keys = new Set(st.items.map(mkey));
        for (const k of [...st.sel]) if (!keys.has(k)) st.sel.delete(k);
        if (st.dups) st.dups = null;
        fillAlbums();
      }
      renderPhotos();
    });
  }

  function fillAlbums() {
    const st = media.photos, counts = new Map();
    for (const it of st.items) counts.set(it.album || "(no album)", (counts.get(it.album || "(no album)") || 0) + 1);
    const opts = [el("option", { value: "", textContent: `All albums (${st.items.length})` })];
    for (const [name, n] of [...counts].sort((a, b) => b[1] - a[1])) opts.push(el("option", { value: name, textContent: `${name} (${n})` }));
    $("phAlbum").replaceChildren(...opts);
    if (![...counts.keys()].includes(st.album)) st.album = "";
    $("phAlbum").value = st.album;
    // No photos or videos (yet): no album or sort menu to choose from.
    $("phAlbum").hidden = $("phSort").hidden = !st.items.length;
  }

  function photoList() {
    const st = media.photos, q = st.q.toLowerCase();
    let list = st.items.filter((it) => (st.type === "all" || it.kind === st.type) &&
      (!st.album || (it.album || "(no album)") === st.album) && (!q || String(it.name).toLowerCase().includes(q)));
    list.sort(st.sort === "big" ? (a, b) => b.size - a.size : st.sort === "old" ? (a, b) => a.date - b.date : (a, b) => b.date - a.date);
    return list;
  }

  function photoTile(it, list, keep) {
    const st = media.photos, key = mkey(it);
    const img = el("img", { alt: "", decoding: "async", draggable: false });
    const chk = el("span", { className: "mchk", textContent: st.sel.has(key) ? "✓" : "" });
    const t = el("div", { className: "mtile" + (st.sel.has(key) ? " sel" : ""), title: `${it.name}\n${fmtSize(it.size)} · ${fmtDate(it.date, true)}${it.album ? ` · ${it.album}` : ""}` }, img, chk);
    if (it.kind === "video") t.append(el("span", { className: "mbadge", textContent: `▶ ${fmtDuration(it.duration)}` }));
    else if (st.sort === "big") t.append(el("span", { className: "mbadge", textContent: fmtSize(it.size) }));
    if (keep) t.append(el("span", { className: "mbadge mkeep", textContent: "Keep" }));
    t.dataset.thumb = key;
    const toggle = () => {
      if (st.sel.has(key)) st.sel.delete(key); else st.sel.add(key);
      t.classList.toggle("sel", st.sel.has(key)); chk.textContent = st.sel.has(key) ? "✓" : "";
      renderPhotoSelection();
    };
    t.onclick = (e) => {
      if (e.target === chk || e.metaKey || e.ctrlKey || e.shiftKey || st.sel.size) toggle();
      else openViewer(list, list.indexOf(it));
    };
    if (thumbs.get(key)) img.src = thumbs.get(key); else thumbObserver.observe(t);
    return t;
  }

  function renderPhotos() {
    const st = media.photos;
    for (const b of $("phType").children) b.classList.toggle("on", b.dataset.t === st.type);
    const images = st.items.filter((it) => it.kind === "image"), videos = st.items.filter((it) => it.kind === "video");
    $("phSummary").textContent = `${images.length.toLocaleString()} photos · ${videos.length.toLocaleString()} videos · ${fmtSize(st.items.reduce((s, it) => s + it.size, 0))}`;
    const grid = $("phGrid");
    if (st.dups) return renderPhotoDups();
    $("phDupHead").hidden = true;
    st.list = photoList();
    st.shown = 0;
    grid.replaceChildren();
    if (!st.list.length) { grid.append(el("div", { className: "card" }, emptyBox(st.items.length ? "Nothing matches." : "No photos or videos on the phone."))); renderPhotoSelection(); return; }
    const g = el("div", { className: "mgrid" }); grid.append(g);
    const more = () => {
      const next = st.list.slice(st.shown, st.shown + PHOTO_PAGE);
      g.append(...next.map((it) => photoTile(it, st.list)));
      st.shown += next.length;
      if (st.shown < st.list.length) { const s = el("div", { style: "height:1px" }); grid.append(s); sentinel.observe(s); }
    };
    const sentinel = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { sentinel.unobserve(e.target); e.target.remove(); more(); } }, { rootMargin: "800px" });
    more();
    renderPhotoSelection();
  }

  function renderPhotoSelection() {
    const st = media.photos;
    selectionBar($("phSelBar"), st, st.items, {
      onChange: renderPhotos,
      onExport: (items) => exportMedia(items, $("phProgress"), (it) => it.album),
      onDelete: async (items) => {
        const n = await deleteMedia(items);
        toast(`Deleted ${n} of ${items.length}`);
        st.sel.clear();
        await loadPhotos(true);
      },
    });
  }

  function renderPhotoDups() {
    const st = media.photos, byKey = new Map(st.items.map((it) => [mkey(it), it]));
    // Exact copies keep the oldest; look-alikes keep the biggest file, usually the best picture of the set.
    const similar = !!st.dups.similar;
    const groups = st.dups.map((g) => g.keys.map((k) => byKey.get(k)).filter(Boolean)).filter((g) => g.length > 1)
      .map((g) => (similar ? [...g].sort((a, b) => b.size - a.size) : g));
    const extra = groups.flatMap((g) => g.slice(1));
    const selectExtras = el("button", { className: "btn sm primary", textContent: similar ? "Select all but the biggest of each" : "Select all extra copies", type: "button" });
    selectExtras.onclick = () => { for (const it of extra) st.sel.add(mkey(it)); renderPhotoDups(); };
    const close = el("button", { className: "btn sm", textContent: "Back to gallery", type: "button" });
    close.onclick = () => { st.dups = null; renderPhotos(); };
    $("phDupHead").hidden = false;
    $("phDupHead").replaceChildren(el("div", { className: "toolbar", style: "margin:0" },
      el("span", { style: "flex:1", textContent: similar
        ? (groups.length ? `${groups.length} sets of photos that look alike · ${extra.length} could go · ${fmtSize(extra.reduce((s, it) => s + it.size, 0))}. Look before deleting: the biggest of each set is marked to keep.` : "No photos that look alike were found.")
        : groups.length
        ? `${groups.length} sets of duplicates · ${extra.length} extra copies · ${fmtSize(extra.reduce((s, it) => s + it.size, 0))} can be freed. The oldest copy in each set is kept.`
        : "No duplicate photos or videos found." }),
      groups.length ? selectExtras : "", close));
    $("phGrid").replaceChildren(...groups.map((g) => el("div", { className: "mgroup card" },
      el("div", { className: "sub", textContent: `${g.length} ${similar ? "look alike" : `copies · ${fmtSize(g[0].size)} each`} · ${g.map((it) => it.album || "?").filter((v, i, a) => a.indexOf(v) === i).join(", ")}` }),
      el("div", { className: "mgrid" }, ...g.map((it, i) => photoTile(it, g, i === 0))))));
    renderPhotoSelection();
  }

  async function findDuplicates(kinds, progressEl) {
    progressEl.hidden = false;
    progressEl.textContent = "Comparing files on the phone… (this reads files that have the same size, so it can take a minute)";
    try {
      const out = [];
      for (const kind of kinds) for (const g of await cc("media.duplicates", { kind })) out.push({ size: g.size, keys: g.ids.map((id) => `${kind}:${id}`) });
      return out.sort((a, b) => b.size * b.keys.length - a.size * a.keys.length);
    } finally { progressEl.hidden = true; }
  }

  // ---- full-screen viewer (photos and videos) ----
  let viewer = null;
  function openViewer(list, index) {
    closeViewer();
    viewer = { list, index, url: null, token: 0 };
    document.addEventListener("keydown", viewerKeys);
    showViewerItem();
  }
  function closeViewer() {
    if (!viewer) return;
    if (viewer.url) URL.revokeObjectURL(viewer.url);
    viewer = null;
    document.removeEventListener("keydown", viewerKeys);
    $("viewer").hidden = true; $("viewer").replaceChildren();
  }
  function viewerKeys(e) {
    if (!viewer) return;
    if (e.key === "Escape") closeViewer();
    else if (e.key === "ArrowLeft" && viewer.index > 0) { viewer.index--; showViewerItem(); }
    else if (e.key === "ArrowRight" && viewer.index < viewer.list.length - 1) { viewer.index++; showViewerItem(); }
  }
  async function showViewerItem() {
    const v = viewer, it = v.list[v.index], token = ++v.token;
    if (v.url) { URL.revokeObjectURL(v.url); v.url = null; }
    const btn = (label, fn, cls = "btn sm") => { const b = el("button", { className: cls, textContent: label, type: "button" }); b.onclick = fn; return b; };
    const prev = btn("‹ Prev", () => { v.index--; showViewerItem(); }); prev.disabled = v.index === 0;
    const next = btn("Next ›", () => { v.index++; showViewerItem(); }); next.disabled = v.index >= v.list.length - 1;
    const save = btn("Copy to computer…", () => exportMedia([it], $("phProgress"), () => "").catch(showError));
    // Edit (pictures): rotate, crop, adjust (./photoedit.js); saved as a copy beside it, or over it.
    const edit = el("button", { className: "btn sm primary", type: "button", textContent: "Edit" });
    edit.hidden = it.kind !== "image";
    edit.disabled = true;
    edit.onclick = () => editPhoto(v, it).catch(showError);
    const del = el("button", { className: "btn sm danger", textContent: "Delete", type: "button" });
    armedClick(del, async () => {
      try {
        await deleteMedia([it]);
        media.photos.items = media.photos.items.filter((x) => x !== it);
        fillAlbums();
        v.list.splice(v.index, 1);
        toast(`Deleted ${it.name}`);
        if (!v.list.length) { closeViewer(); renderPhotos(); return; }
        v.index = Math.min(v.index, v.list.length - 1);
        showViewerItem(); renderPhotos();
      } catch (e) { showError(e); }
    }, { title: `Delete “${it.name}” from the phone?`, body: "It is deleted from the phone's storage. Andromon can't bring it back.", confirm: "Delete" });
    const info = [fmtSize(it.size), fmtDate(it.date, true), it.width && it.height ? `${it.width}×${it.height}` : "", it.album, `${v.index + 1} of ${v.list.length}`].filter(Boolean).join(" · ");
    const body = el("div", { className: "vbody" }, el("div", { className: "muted", textContent: "Loading…" }));
    $("viewer").replaceChildren(
      el("header", {}, el("div", { className: "vtitle" }, el("b", { textContent: it.name }), el("div", { className: "small", style: "opacity:.75", textContent: info })),
        prev, next, edit, save, del, btn("Close", closeViewer)),
      body);
    $("viewer").hidden = false;
    try {
      // Big files show a progress bar while they come over from the phone.
      let bar = null;
      const blob = await pullBlob(it, (n) => {
        if (v.token !== token || it.size <= 2e6) return;
        if (!bar) { bar = createProgress({ el, fmtSize }); body.replaceChildren(bar.node); }
        bar.update(`Loading ${it.kind === "video" ? "video" : "photo"} from the phone…`, n, it.size);
      });
      if (viewer !== v || v.token !== token) return;
      v.url = URL.createObjectURL(blob); v.blob = blob;
      edit.disabled = false;
      const m = it.kind === "video" ? videoPlayer({ src: v.url, title: it.name }).node : el("img", { src: v.url, alt: it.name });
      body.replaceChildren(m);
    } catch (e) { if (viewer === v) body.replaceChildren(el("div", { textContent: `Couldn't open: ${e.message}` })); }
  }
  $("viewer").addEventListener("click", (e) => { if (e.target.classList.contains("vbody")) closeViewer(); });

  /** Opens the editor on the photo shown in the viewer, and saves what comes back to the phone. */
  async function editPhoto(v, it) {
    if (!v.blob) return;
    document.removeEventListener("keydown", viewerKeys); // the editor has its own keys while it is open
    try {
      await openPhotoEditor({
        el, blob: v.blob, name: it.name, showError, confirmDialog,
        onSave: async (blob, mode) => {
          const dir = parentDir(it.path);
          const ext = blob.type === "image/png" ? ".png" : blob.type === "image/webp" ? ".webp" : /\.jpe?g$/i.test(it.name) ? it.name.match(/\.jpe?g$/i)[0] : ".jpg";
          if (mode === "copy") {
            const file = new File([blob], it.name.replace(/\.[^.]+$/, "") + " (edited)" + ext, { type: blob.type, lastModified: Date.now() });
            await addMediaFiles([file], () => dir, $("phProgress"));
            await loadPhotos(true);
            toast(`Saved ${file.name} next to the original`);
          } else {
            await withSync((s) => s.write({ filename: it.path, file: blob.stream(), permission: 0o660, mtime: Math.floor(Date.now() / 1000) }));
            await cc("media.scan", { paths: [it.path] }).catch(() => sh(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shQuote("file://" + it.path)}`));
            thumbs.delete(mkey(it)); it.size = blob.size;
            toast(`Replaced ${it.name}`);
            if (viewer === v) showViewerItem();
            renderPhotos();
          }
        },
      });
    } finally { if (viewer === v) document.addEventListener("keydown", viewerKeys); }
  }

  // photos toolbar
  $("phType").addEventListener("click", (e) => { const b = e.target.closest("button[data-t]"); if (!b) return; media.photos.type = b.dataset.t; media.photos.dups = null; renderPhotos(); });
  $("phAlbum").addEventListener("change", () => { media.photos.album = $("phAlbum").value; media.photos.dups = null; renderPhotos(); });
  $("phSort").addEventListener("change", () => { media.photos.sort = $("phSort").value; renderPhotos(); });
  $("phSearch").addEventListener("input", () => { media.photos.q = $("phSearch").value.trim(); clearTimeout(media.photos.qt); media.photos.qt = setTimeout(renderPhotos, 200); });
  $("phReload").addEventListener("click", () => loadPhotos(true).catch(showError));
  $("phAdd").addEventListener("click", () => $("phAddInput").click());
  $("phAddInput").addEventListener("change", async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    if (!files.length) return;
    const st = media.photos;
    // Into the album being viewed, otherwise Pictures/Andromon or Movies/Andromon.
    const albumDir = st.album ? parentDir(st.items.find((it) => (it.album || "(no album)") === st.album)?.path) : "";
    const root = (st.items.find((it) => /^\/storage\/emulated\/\d+\//.test(it.path))?.path.match(/^\/storage\/emulated\/\d+/) || ["/storage/emulated/0"])[0];
    const dirFor = (f) => albumDir || `${root}/${f.type.startsWith("video/") ? "Movies" : "Pictures"}/Andromon`;
    try { await addMediaFiles(files, dirFor, $("phProgress")); await loadPhotos(true); } catch (err) { showError(err); }
  });
  // Photos that look alike (bursts, retakes, edits): the companion compares small versions of every
  // photo on the phone (a picture fingerprint), so nothing big is copied over.
  $("phSimilar").addEventListener("click", async () => {
    const b = $("phSimilar"), p = $("phProgress"); busy(b, true, "Comparing…");
    p.hidden = false; p.textContent = "Comparing every photo on the phone with the others… The first time can take a few minutes with many photos.";
    try {
      const groups = await cc("media.similar", { kind: "image" });
      const dups = groups.map((g) => ({ size: Number(g.totalSize) || 0, keys: (g.ids || []).map((id) => `image:${id}`) })).filter((g) => g.keys.length > 1);
      dups.similar = true;
      media.photos.dups = dups; renderPhotos();
    } catch (e) { showError(/Unknown method/i.test(e?.message) ? new Error("Finding similar photos needs a newer Andromon Companion. Open Messages, Contacts or Photos to update it.") : e); }
    finally { p.hidden = true; busy(b, false); }
  });
  $("phDups").addEventListener("click", async () => {
    const b = $("phDups"); busy(b, true, "Searching…");
    try { media.photos.dups = await findDuplicates(["image", "video"], $("phProgress")); renderPhotos(); }
    catch (e) { showError(e); } finally { busy(b, false); }
  });

  // ---------------- Music ----------------
  async function loadMusic(force = false) {
    await withCompanion($("muGate"), $("muMain"), async () => {
      needMedia(["audio"]);
      const st = media.music;
      if (force || !st.loaded) {
        $("muSummary").textContent = "Reading the phone's music…";
        st.items = (await cc("media.list", { kind: "audio", allAudio: st.allAudio })).map((x) => ({ ...x, kind: "audio" }));
        st.loaded = true; st.dups = null;
        const keys = new Set(st.items.map(mkey));
        for (const k of [...st.sel]) if (!keys.has(k)) st.sel.delete(k);
      }
      renderMusic();
    });
  }

  const songTitle = (it) => it.title || String(it.name || "").replace(/\.[^.]+$/, "");
  const groupKey = (it, view) => view === "artist" ? (it.artist || "Unknown artist") : view === "album" ? (it.album || "Unknown album") : parentDir(it.path).split("/").pop() || "/";

  function songList() {
    const st = media.music, q = st.q.toLowerCase();
    let list = st.items;
    if (st.group) list = list.filter((it) => groupKey(it, st.group.view) === st.group.name);
    if (q) list = list.filter((it) => [songTitle(it), it.artist, it.album, it.name].some((v) => String(v || "").toLowerCase().includes(q)));
    if (st.group?.view === "album") list = [...list].sort((a, b) => (a.track || 0) - (b.track || 0) || songTitle(a).localeCompare(songTitle(b)));
    else list = [...list].sort((a, b) => songTitle(a).localeCompare(songTitle(b)));
    return list;
  }

  function renderMusic() {
    const st = media.music;
    for (const b of $("muView").children) b.classList.toggle("on", b.dataset.v === st.view);
    const dur = st.items.reduce((s, it) => s + (Number(it.duration) || 0), 0);
    $("muSummary").textContent = `${st.items.length.toLocaleString()} songs · ${fmtSize(st.items.reduce((s, it) => s + it.size, 0))} · ${dur >= 3.6e6 ? `${(dur / 3.6e6).toFixed(1)} hours` : `${Math.round(dur / 6e4)} min`}`;
    const body = $("muBody");
    if (st.dups) return renderMusicDups();
    if (st.view !== "songs" && !st.group) {
      // Artists / albums / folders as cards
      const q = st.q.toLowerCase(), groups = new Map();
      for (const it of st.items) {
        const k = groupKey(it, st.view);
        if (!groups.has(k)) groups.set(k, { name: k, items: [] });
        groups.get(k).items.push(it);
      }
      const list = [...groups.values()].filter((g) => !q || g.name.toLowerCase().includes(q) || g.items.some((it) => songTitle(it).toLowerCase().includes(q)))
        .sort((a, b) => a.name.localeCompare(b.name));
      body.replaceChildren(list.length ? el("div", { className: "mcards" }, ...list.map((g) => {
        const art = g.items.find((it) => it.albumId) || g.items[0];
        const img = el("img", { alt: "", decoding: "async" });
        const c = el("button", { className: "mcard", type: "button" }, img,
          el("b", { textContent: g.name }),
          el("span", { className: "muted small", textContent: `${g.items.length} song${g.items.length === 1 ? "" : "s"} · ${fmtSize(g.items.reduce((s, it) => s + it.size, 0))}` }));
        c.dataset.thumb = mkey(art);
        if (thumbs.get(c.dataset.thumb)) img.src = thumbs.get(c.dataset.thumb); else thumbObserver.observe(c);
        c.onclick = () => { st.group = { view: st.view, name: g.name }; renderMusic(); };
        return c;
      })) : emptyBox(st.items.length ? "Nothing matches." : "No music on the phone."));
      renderMusicSelection();
      return;
    }
    st.list = songList();
    const head = [];
    if (st.group) {
      const back = el("button", { className: "btn sm", textContent: `‹ All ${st.group.view === "artist" ? "artists" : st.group.view === "album" ? "albums" : "folders"}`, type: "button" });
      back.onclick = () => { st.group = null; renderMusic(); };
      const playAll = el("button", { className: "btn sm primary", textContent: "▶ Play all", type: "button" });
      playAll.onclick = () => playSong(st.list, 0);
      const selAll = el("button", { className: "btn sm", textContent: "Select all", type: "button" });
      selAll.onclick = () => { for (const it of st.list) st.sel.add(mkey(it)); renderMusic(); };
      head.push(el("div", { className: "toolbar" }, back, el("h2", { style: "margin:0;flex:1", textContent: st.group.name }), playAll, selAll));
    }
    body.replaceChildren(...head, songTable(st.list));
    renderMusicSelection();
  }

  function songTable(list, keepFirstOf) {
    const st = media.music;
    const all = el("input", { type: "checkbox", title: "Select all" });
    all.checked = list.length > 0 && list.every((it) => st.sel.has(mkey(it)));
    all.onchange = () => { for (const it of list) all.checked ? st.sel.add(mkey(it)) : st.sel.delete(mkey(it)); renderMusic(); };
    const rows = list.map((it, i) => {
      const key = mkey(it);
      const cb = el("input", { type: "checkbox", checked: st.sel.has(key) });
      cb.onchange = () => { cb.checked ? st.sel.add(key) : st.sel.delete(key); renderMusicSelection(); };
      const play = el("button", { className: "btn sm", textContent: "▶", type: "button", title: "Play" });
      play.onclick = () => playSong(list, i);
      const tr = el("tr", { className: st.playing && mkey(st.playing) === key ? "playing" : "" },
        el("td", {}, cb), el("td", {}, play),
        el("td", {}, songTitle(it), keepFirstOf?.has(key) ? el("span", { className: "badge neutral", textContent: "Keep" }) : ""),
        el("td", { className: "muted", textContent: it.artist || "" }),
        el("td", { className: "muted hide-sm", textContent: it.album || "" }),
        el("td", { className: "num", textContent: fmtDuration(it.duration) }),
        el("td", { className: "num hide-sm", textContent: fmtSize(it.size) }));
      tr.title = it.path || "";
      return tr;
    });
    return el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, all), el("th"), el("th", { textContent: "Title" }), el("th", { textContent: "Artist" }),
        el("th", { className: "hide-sm", textContent: "Album" }), el("th", { className: "num", textContent: "Time" }), el("th", { className: "num hide-sm", textContent: "Size" }))),
      el("tbody", {}, ...(rows.length ? rows : [el("tr", {}, el("td", { colSpan: 7, className: "empty", textContent: media.music.items.length ? "Nothing matches." : "No music on the phone." }))])));
  }

  function renderMusicSelection() {
    const st = media.music;
    selectionBar($("muSelBar"), st, st.items, {
      onChange: renderMusic,
      onExport: (items) => exportMedia(items, $("muProgress"), (it) => it.artist || it.album),
      onDelete: async (items) => {
        musicDock?.remove(new Set(items.map(mkey)));
        const n = await deleteMedia(items);
        toast(`Deleted ${n} of ${items.length}`);
        st.sel.clear();
        await loadMusic(true);
      },
    });
  }

  function renderMusicDups() {
    const st = media.music, byKey = new Map(st.items.map((it) => [mkey(it), it]));
    const groups = st.dups.map((g) => g.keys.map((k) => byKey.get(k)).filter(Boolean)).filter((g) => g.length > 1);
    const extra = groups.flatMap((g) => g.slice(1));
    const keep = new Set(groups.map((g) => mkey(g[0])));
    const selectExtras = el("button", { className: "btn sm primary", textContent: "Select all extra copies", type: "button" });
    selectExtras.onclick = () => { for (const it of extra) st.sel.add(mkey(it)); renderMusic(); };
    const close = el("button", { className: "btn sm", textContent: "Back to music", type: "button" });
    close.onclick = () => { st.dups = null; renderMusic(); };
    st.list = groups.flat();
    $("muBody").replaceChildren(
      el("div", { className: "toolbar" }, el("span", { style: "flex:1", textContent: groups.length
        ? `${groups.length} songs have copies · ${extra.length} extra copies · ${fmtSize(extra.reduce((s, it) => s + it.size, 0))} can be freed. The oldest copy is kept.`
        : "No duplicate songs found." }), groups.length ? selectExtras : "", close),
      groups.length ? songTable(st.list, keep) : "");
    renderMusicSelection();
  }

  // ---- player: the music dock at the bottom of the window (./player.js); songs come over USB one at a time ----
  const songCache = new Map(); // key -> blob URL (the last few songs, and the next one)
  const songBytes = new Map(); // key -> size, so the cache can be held under SONG_CACHE_BYTES
  const SONG_CACHE_BYTES = 150 * 1024 * 1024;
  let musicDock = null;
  async function songSource(it, onBytes) {
    const key = mkey(it);
    let url = songCache.get(key);
    if (url) { songCache.delete(key); songCache.set(key, url); return url; } // most recently used last
    const blob = await pullBlob(it, onBytes);
    url = songCache.get(key) || URL.createObjectURL(blob); // fetched twice at once: keep the first
    songCache.set(key, url); songBytes.set(key, blob.size);
    // At most 6 songs and 150 MB (a few lossless albums' worth of tracks), but always the newest two:
    // the one playing and the next one.
    const total = () => [...songBytes.values()].reduce((a, b) => a + b, 0);
    while (songCache.size > 2 && (songCache.size > 6 || total() > SONG_CACHE_BYTES)) {
      const [k, u] = songCache.entries().next().value; URL.revokeObjectURL(u); songCache.delete(k); songBytes.delete(k);
    }
    return url;
  }
  function playSong(list, index) {
    musicDock ??= initMusicDock({ fmtSize, toast });
    musicDock.play(list, index, {
      key: mkey,
      source: songSource,
      meta: (it) => ({ title: songTitle(it), artist: it.artist || "", album: it.album || "", duration: Number(it.duration) / 1000 || 0 }),
      art: (it, img) => {
        const key = mkey(it); img.dataset.thumb = key;
        if (thumbs.get(key)) img.src = thumbs.get(key); else { thumbWant.set(key, [img]); pumpThumbs(); }
      },
      onChange: (it) => { media.music.playing = it; if (ctx.current() === "music") renderMusic(); },
      onOpen: () => show("music"),
    });
  }
  function stopSong() { musicDock?.stop(); }

  // music toolbar
  $("muView").addEventListener("click", (e) => { const b = e.target.closest("button[data-v]"); if (!b) return; media.music.view = b.dataset.v; media.music.group = null; media.music.dups = null; renderMusic(); });
  $("muSearch").addEventListener("input", () => { media.music.q = $("muSearch").value.trim(); clearTimeout(media.music.qt); media.music.qt = setTimeout(renderMusic, 200); });
  $("muAll").addEventListener("change", () => { media.music.allAudio = $("muAll").checked; paintMusicToggle(); loadMusic(true).catch(showError); });
  // The Music page's actions are icons; each one's name is its popover and what screen readers say.
  for (const b of document.querySelectorAll("[data-panel=music] [data-tip]")) tipFor(b, b.dataset.tipSub ? `${b.dataset.tip}: ${b.dataset.tipSub}` : b.dataset.tip);
  function paintMusicToggle() {
    const on = $("muAll").checked;
    $("muAllBtn").classList.toggle("on", on); $("muAllBtn").setAttribute("aria-pressed", String(on));
  }
  $("muAllBtn").addEventListener("click", () => { $("muAll").checked = !$("muAll").checked; $("muAll").dispatchEvent(new Event("change")); });
  $("muReload").addEventListener("click", () => loadMusic(true).catch(showError));
  $("muAdd").addEventListener("click", () => $("muAddInput").click());
  $("muAddInput").addEventListener("change", async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    if (!files.length) return;
    const root = (media.music.items.find((it) => /^\/storage\/emulated\/\d+\//.test(it.path))?.path.match(/^\/storage\/emulated\/\d+/) || ["/storage/emulated/0"])[0];
    try { await addMediaFiles(files, () => `${root}/Music/Andromon`, $("muProgress")); await loadMusic(true); } catch (err) { showError(err); }
  });
  // The equalizer (./equalizer.js) opens in a drawer on the right, the same one as the player's EQ button.
  $("muEq").addEventListener("click", () => eqDrawer(undefined, $("muEq")));
  onEqDrawer((on) => { $("muEq").setAttribute("aria-expanded", String(on)); $("muEq").classList.toggle("on", on); });
  $("muDups").addEventListener("click", async () => {
    const b = $("muDups"), ic = b.firstElementChild;
    b.disabled = true; b.setAttribute("aria-busy", "true"); b.replaceChildren(spinner()); // an icon button: the spinner takes the icon's place
    try { media.music.dups = await findDuplicates(["audio"], $("muProgress")); renderMusic(); }
    catch (e) { showError(e); } finally { b.replaceChildren(ic); b.disabled = false; b.removeAttribute("aria-busy"); }
  });

  function resetMedia() {
    closeViewer(); stopSong();
    ctx.storageTab()?.reset();
    for (const st of [media.photos, media.music]) { st.items = []; st.loaded = false; st.sel.clear(); st.dups = null; }
    fillAlbums(); // no photos now: the album and sort menus go away until the next phone's gallery is read
    thumbs.clear(); thumbWant.clear();
    for (const u of songCache.values()) URL.revokeObjectURL(u);
    songCache.clear(); songBytes.clear();
  }
  return { closeViewer, loadMusic, loadPhotos, resetMedia, thumbObserver };
}
