// Wallpapers & tones page.
// Wallpaper: the home and lock screen pictures, shown side by side. Save either to this computer
// (export), or set a picture from this computer (import) for home, lock or both. Android only lets an
// app on the phone read or set the wallpaper, so this goes through the companion (Wallpaper.kt,
// companion version 38 and newer).
// Tones: every ringtone, notification and alarm sound Android knows, with the ones in use marked.
// Play one here, save it to this computer, make it the phone's ringtone, notification or alarm sound,
// add sound files from this computer, or delete one that was added. This is all adb: the tone list is
// Android's media index (`content query`), the defaults are system settings, and added tones are
// copied into the phone's Ringtones, Notifications or Alarms folder and indexed there.
// Anything that replaces or deletes asks first (./confirm.js).
// Wallpaper and Tones are two tabs (the one used last is remembered). Row actions (play, save, use,
// delete) are icon buttons with their name in the tooltip, like Files; the tone filter hides behind
// a search icon until clicked.

import { confirmDialog } from "./confirm.js";
import { icon } from "./fileicons.js";
import { iconButtons, pageTabs } from "./iconbtn.js";

const KINDS = {
  ringtone: { label: "Ringtones", one: "ringtone", flag: "is_ringtone", folder: "Ringtones", setting: "ringtone", use: "Use as ringtone", icon: "phone-call" },
  notification: { label: "Notification sounds", one: "notification sound", flag: "is_notification", folder: "Notifications", setting: "notification_sound", use: "Use for notifications", icon: "bell" },
  alarm: { label: "Alarm sounds", one: "alarm sound", flag: "is_alarm", folder: "Alarms", setting: "alarm_alert", use: "Use as alarm", icon: "alarm-clock" },
};
const WALL_MAX = 15 * 1024 * 1024; // bigger pictures are made smaller before they go to the phone
const WALL_COMPANION = 38;
const AUDIO = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|amr|mid|midi)$/i;
const TAB_KEY = "andromon.wpTab";
const ROW = /^Row: \d+ _id=(\d+), is_ringtone=(\w+), is_notification=(\w+), is_alarm=(\w+), title=(.*), _data=(.*)$/;

export function initWallpapers(ctx) {
  const { $, el, cc, sh, shQuote, withSync, toast, showError, busy, fmtSize, download, getAdb } = ctx;
  const root = $("wpRoot");
  const btn = (text, cls = "") => el("button", { className: "btn sm" + (cls ? " " + cls : ""), type: "button", textContent: text });
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  const shared = iconButtons({ el, onError: showError });
  const iconBtn = (name, title, onClick, cls) => shared.iconBtn(name, title, onClick, cls ? { cls } : {});
  const group = shared.group;

  // Reading a whole file from the phone (a tone, to play or save).
  const readBytes = (path) => withSync(async (s) => {
    const reader = s.read(path).getReader(); const parts = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value.slice()); got += value.length; }
    const all = new Uint8Array(got); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
    return all;
  });
  const b64ToBlob = (b64, type) => { const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type }); };
  const blobToB64 = async (blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer()); let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const pickFiles = (accept, multiple) => new Promise((resolve) => {
    const input = el("input", { type: "file", accept, multiple });
    input.onchange = () => resolve([...input.files]);
    input.click();
  });

  // ================= wallpaper =================
  const wall = { info: null, home: null, lock: null, error: "", outdated: false, urls: [] };
  const wallBox = el("div", { className: "card" });
  const extOf = (mime) => ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[mime] || "png");

  // Reading is harmless to repeat. A call that can't reach the companion (it may still be starting,
  // or the link to the phone hiccupped) is tried again a moment later, up to three times in all.
  const UNREACHABLE = /isn't running|closed the connection|didn't start/i;
  const retry = async (fn) => {
    for (let i = 0; ; i++) {
      try { return await fn(); }
      catch (e) { if (i >= 2 || !UNREACHABLE.test(e?.message || "")) throw e; await new Promise((r) => setTimeout(r, 700 * (i + 1))); }
    }
  };
  const say = (e) => (UNREACHABLE.test(e?.message || "") ? "Couldn't reach the Andromon Companion app on the phone. Click Reload to try again; if it keeps happening, open the app on the phone once." : String(e?.message || e));

  async function loadWallpaper() {
    for (const u of wall.urls) URL.revokeObjectURL(u);
    Object.assign(wall, { info: null, home: null, lock: null, error: "", outdated: false, urls: [] });
    drawWallpaper(true);
    try {
      // A companion that is installed but not running (it stops by itself after 15 minutes without
      // use, and needs a moment after being installed) is started, like the other companion pages do.
      // Install or Update is offered only when it is really missing or too old.
      let st = await ctx.companionState();
      for (let i = 0; i < 2 && st.state === "stopped"; i++) {
        try { await ctx.ensureCompanion(); } catch (e) { if (!UNREACHABLE.test(e?.message || "")) throw e; } // e.g. the PC link was stopped on the phone
        st = await ctx.companionState();
      }
      if (st.state === "missing" || st.state === "outdated" || (st.state === "ready" && (st.info?.version || 0) < WALL_COMPANION)) {
        wall.outdated = st.state === "missing" ? "missing" : "outdated"; return drawWallpaper();
      }
      // Still "stopped" here usually means only the check didn't get through: the calls below start
      // the companion themselves and are tried again, so go on.
      wall.info = await retry(() => cc("wallpaper.info"));
      for (const which of ["home", "lock"]) {
        try {
          const r = await retry(() => cc("wallpaper.get", { which }));
          if (r.data) { const blob = b64ToBlob(r.data, r.mime); const url = URL.createObjectURL(blob); wall.urls.push(url); wall[which] = { ...r, blob, url }; delete wall[which].data; }
          else wall[which] = r;
        } catch (e) { wall.error = say(e); }
      }
    } catch (e) { wall.error = /Unknown method/.test(e?.message) ? "" : say(e); if (/Unknown method/.test(e?.message)) wall.outdated = "outdated"; }
    drawWallpaper();
  }

  // A picture the phone can take: JPEG, PNG or WebP under 15 MB. Anything else (or bigger) is drawn
  // into a JPEG at most 4096 pixels on its longest side first.
  async function prepare(file) {
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= WALL_MAX) return { blob: file, note: "" };
    const img = await createImageBitmap(file).catch(() => { throw new Error(`“${file.name}” isn't a picture this computer can read. Use a JPEG, PNG or WebP.`); });
    const scale = Math.min(1, 4096 / Math.max(img.width, img.height));
    const c = el("canvas", { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
    return { blob, note: `Made into a ${c.width}×${c.height} JPEG first (${fmtSize(blob.size)}).` };
  }
  const WHERE = { home: "the home screen", lock: "the lock screen", both: "the home and lock screens" };
  async function setWallpaper(file, which) {
    if (!file) return;
    if (!/^image\//.test(file.type)) return toast("Choose a picture (JPEG, PNG or WebP)");
    const dims = await createImageBitmap(file).then((b) => `${b.width}×${b.height}`).catch(() => "");
    const ok = await confirmDialog({
      title: `Use this picture for ${WHERE[which]}?`, confirm: "Set wallpaper",
      details: [`${file.name} · ${fmtSize(file.size)}${dims ? ` · ${dims}` : ""}`],
      body: `It replaces the wallpaper on ${WHERE[which]}. Save the current one to this computer first if you want to keep it.`,
    });
    if (!ok) return;
    const { blob, note } = await prepare(file);
    toast("Setting the wallpaper…");
    await cc("wallpaper.set", { data: await blobToB64(blob), which });
    toast(`Wallpaper set on ${WHERE[which]}${note ? `. ${note}` : ""}`);
    await new Promise((r) => setTimeout(r, 800));
    await loadWallpaper();
  }
  const saveWallpaper = (which) => {
    const w = wall[which];
    if (!w?.blob) return;
    download(w.blob, `${which === "home" ? "Home screen" : "Lock screen"} wallpaper.${extOf(w.mime)}`);
  };
  // Dropping a picture on a tile sets that screen; on the rest of the card, both.
  const dropTarget = (node, which) => {
    node.addEventListener("dragover", (e) => { if ([...e.dataTransfer.items].some((i) => i.kind === "file")) { e.preventDefault(); e.stopPropagation(); node.classList.add("over"); } });
    node.addEventListener("dragleave", () => node.classList.remove("over"));
    node.addEventListener("drop", (e) => {
      e.preventDefault(); e.stopPropagation(); node.classList.remove("over");
      const f = [...e.dataTransfer.files].find((x) => /^image\//.test(x.type));
      if (!f) return toast("Drop a picture (JPEG, PNG or WebP)");
      setWallpaper(f, which).catch(showError);
    });
  };

  function tile(which) {
    const w = wall[which], title = which === "home" ? "Home screen" : "Lock screen";
    const change = iconBtn("upload", wall.info?.canSet ? `Change: choose a picture on this computer for the ${title.toLowerCase()}` : "This phone doesn't let apps change the wallpaper",
      async () => { const [f] = await pickFiles("image/*", false); await setWallpaper(f, which); });
    change.disabled = !wall.info?.canSet;
    const save = iconBtn("download", `Save the ${title.toLowerCase()} wallpaper to this computer`, () => saveWallpaper(which));
    save.disabled = !w?.blob;
    const note = !w ? "" : w.live ? `A live wallpaper${w.liveName || wall.info?.liveName ? ` (${w.liveName || wall.info.liveName})` : ""}: it moves, so there's no picture to show or save` : w.sameAsHome ? "Same as the home screen" : w.builtIn ? "The phone's built-in wallpaper" : "";
    const frame = el("div", { className: "wp-frame" + (w?.url ? "" : " empty") },
      w?.url ? el("img", { src: w.url, alt: `${title} wallpaper` }) : el("span", { className: "muted", textContent: w?.live ? "Live wallpaper" : "No picture" }));
    const t = el("div", { className: "wp-tile" }, frame,
      el("div", { className: "wp-cap" }, el("b", { textContent: title }), note ? el("span", { className: "sub", textContent: note }) : ""),
      group(save, change));
    if (wall.info?.canSet) dropTarget(t, which);
    return t;
  }

  function drawWallpaper(loading = false) {
    const head = el("div", { className: "au-head" }, el("h2", { textContent: "Wallpaper" }));
    if (loading) return wallBox.replaceChildren(head, el("div", { className: "empty" }, ctx.spinner(), " Reading the wallpaper…"));
    if (wall.outdated) {
      const go = btn(wall.outdated === "missing" ? "Install the companion app" : "Update the companion app", "primary");
      go.onclick = async () => { busy(go, true, "Installing…"); try { await ctx.ensureCompanion(); await loadWallpaper(); } catch (e) { showError(e); busy(go, false); } };
      return wallBox.replaceChildren(head, el("p", { className: "muted", textContent: "Android only lets an app on the phone see or change the wallpaper. The Andromon Companion app does it, from version 2.0.0 (38)." }), el("div", { className: "toolbar", style: "margin:0" }, go));
    }
    const both = btn("Set one picture for both…", "primary"); both.disabled = !wall.info?.canSet;
    both.onclick = async () => { const [f] = await pickFiles("image/*", false); setWallpaper(f, "both").catch(showError); };
    const saveAll = iconBtn("download", "Save both wallpapers to this computer", () => {
      saveWallpaper("home"); if (wall.lock?.blob && !wall.lock.sameAsHome) setTimeout(() => saveWallpaper("lock"), 300);
    });
    saveAll.disabled = !wall.home?.blob && !wall.lock?.blob;
    const reload = iconBtn("refresh-cw", "Reload the wallpapers from the phone", () => loadWallpaper());
    head.append(el("div", { className: "wp-acts" }, group(saveAll, reload), both));
    wallBox.replaceChildren(head,
      wall.error ? el("div", { className: "notice", textContent: wall.error }) : "",
      el("div", { className: "wp-tiles" }, tile("home"), tile("lock")),
      el("p", { className: "muted small", style: "margin:12px 0 0", textContent: wall.info?.canSet ? "Drop a picture on a screen to use it there, or anywhere else on this card for both." : "This phone doesn't let apps change the wallpaper (a work profile or a setting may block it)." }));
    if (wall.info?.canSet) dropTarget(wallBox, "both");
  }

  // ================= tones =================
  const tones = { list: [], defaults: {}, tab: "ringtone", q: "", searching: false, error: "", playing: null };
  const toneBox = el("div", { className: "card" });
  const player = new Audio();
  player.onended = () => { tones.playing = null; drawTones(); };

  async function loadTones() {
    tones.error = "";
    drawTones(true);
    const where = `--where "is_ringtone=1 OR is_notification=1 OR is_alarm=1"`;
    const [internal, external, ...defs] = await Promise.all([
      sh(`content query --uri content://media/internal/audio/media --projection _id:is_ringtone:is_notification:is_alarm:title:_data ${where}`).catch(() => ""),
      sh(`content query --uri content://media/external/audio/media --projection _id:is_ringtone:is_notification:is_alarm:title:_data ${where}`).catch(() => ""),
      ...Object.values(KINDS).map((k) => sh(`settings get system ${k.setting}`).catch(() => "")),
    ]);
    const parse = (out, volume) => out.split("\n").map((l) => l.trim().match(ROW)).filter(Boolean).map((m) => ({
      id: m[1], volume, kinds: { ringtone: m[2] === "1", notification: m[3] === "1", alarm: m[4] === "1" },
      title: m[5] === "NULL" ? m[6].split("/").pop() : m[5], path: m[6], added: volume === "external",
    }));
    tones.list = [...parse(external, "external"), ...parse(internal, "internal")].sort((a, b) => a.title.localeCompare(b.title));
    tones.defaults = {};
    Object.keys(KINDS).forEach((k, i) => {
      const uri = defs[i].trim(), m = uri.match(/content:\/\/media\/(internal|external[\w]*)\/audio\/media\/(\d+)/);
      tones.defaults[k] = { uri, key: m ? `${m[1].startsWith("external") ? "external" : "internal"}:${m[2]}` : "", title: decodeURIComponent(uri.match(/[?&]title=([^&]*)/)?.[1] || "").replace(/\+/g, " ") };
    });
    if (!tones.list.length) tones.error = "The phone didn't list any tones.";
    drawTones();
  }
  const keyOf = (t) => `${t.volume}:${t.id}`;
  const uriOf = (t) => `content://media/${t.volume}/audio/media/${t.id}`;
  const defaultTitle = (k) => tones.list.find((t) => keyOf(t) === tones.defaults[k]?.key)?.title || tones.defaults[k]?.title || (tones.defaults[k]?.uri && tones.defaults[k].uri !== "null" ? "A sound Andromon can't name" : "None (silent)");

  async function play(t) {
    if (tones.playing === keyOf(t)) { player.pause(); tones.playing = null; return drawTones(); }
    const bytes = await readBytes(t.path);
    if (player.src) URL.revokeObjectURL(player.src);
    player.src = URL.createObjectURL(new Blob([bytes]));
    tones.playing = keyOf(t); drawTones();
    await player.play().catch(() => { tones.playing = null; drawTones(); toast("This computer can't play that sound, but you can still save it"); });
  }
  async function saveTone(t) {
    const bytes = await readBytes(t.path);
    download(new Blob([bytes]), t.path.split("/").pop());
  }
  async function useAs(t, kind) {
    const k = KINDS[kind];
    const ok = await confirmDialog({ title: `Make “${t.title}” the phone's ${k.one}?`, confirm: k.use, danger: false,
      details: [`Now: ${defaultTitle(kind)}`, `New: ${t.title}`], body: `It replaces the current ${k.one}. You can change it back here or in the phone's Sound settings.` });
    if (!ok) return;
    await sh(`settings put system ${k.setting} ${shQuote(uriOf(t))}`);
    const now = (await sh(`settings get system ${k.setting}`)).trim();
    if (now !== uriOf(t)) throw new Error(`The phone didn't take the new ${k.one}.`);
    toast(`“${t.title}” is now the ${k.one}`);
    await loadTones();
  }
  async function deleteTone(t) {
    const inUse = Object.entries(KINDS).filter(([k]) => tones.defaults[k]?.key === keyOf(t)).map(([, v]) => v.one);
    const ok = await confirmDialog({ title: `Delete “${t.title}” from the phone?`, confirm: "Delete", danger: true, details: [t.path.replace("/storage/emulated/0", "Phone")],
      body: "The sound file is deleted from the phone. Andromon can't bring it back." + (inUse.length ? ` It is the phone's ${inUse.join(" and ")} now; the phone goes back to its own default.` : "") });
    if (!ok) return;
    await sh(`rm -f ${shQuote(t.path)}`);
    await sh(`content delete --uri ${shQuote(uriOf(t))}`).catch(() => {});
    toast(`Deleted “${t.title}”`);
    await loadTones();
  }

  // ---- adding tones from this computer ----
  let adding = null; // { files, kind, makeDefault } while the person chooses where they go
  async function addTones() {
    const { files, kind, makeDefault } = adding, k = KINDS[kind];
    if (makeDefault && !(await confirmDialog({ title: `Add ${plural(files.length, "tone")} and make “${files[0].name}” the ${k.one}?`, confirm: "Add and use", danger: false,
      details: files.map((f) => f.name), body: `They are copied into the phone's ${k.folder} folder. The first one replaces the current ${k.one} (${defaultTitle(kind)}).` }))) return;
    const dir = `/sdcard/${k.folder}`;
    await sh(`mkdir -p ${shQuote(dir)}`);
    const taken = new Set((await sh(`ls ${shQuote(dir)} 2>/dev/null`).catch(() => "")).split("\n").map((s) => s.trim().toLowerCase()));
    const paths = [];
    for (const f of files) {
      let name = f.name.replace(/[\\/:*?"<>|\0]/g, "_");
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = f.name.replace(/(\.[^.]+)?$/, ` (${i})$1`);
      taken.add(name.toLowerCase());
      const path = `${dir}/${name}`;
      await withSync((s) => s.write({ filename: path, file: f.stream(), permission: 0o660, mtime: Math.floor(f.lastModified / 1000) }));
      paths.push(path);
    }
    // Android indexes new files by itself, eventually; ask it now. The companion does it best; the
    // media scanner broadcast works on phones without it.
    try { await cc("media.scan", { paths }); }
    catch { for (const p of paths) await sh(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shQuote("file://" + p)}`).catch(() => {}); }
    let first = null;
    for (let i = 0; i < 10 && !first; i++) {
      const out = await sh(`content query --uri content://media/external/audio/media --projection _id:_data --where ${shQuote(`_data LIKE '%/${k.folder}/${paths[0].split("/").pop().replace(/'/g, "''")}'`)}`).catch(() => "");
      first = out.match(/_id=(\d+)/)?.[1] || null;
      if (!first) await new Promise((r) => setTimeout(r, 500));
    }
    if (makeDefault) {
      if (!first) toast(`Added, but the phone hasn't listed “${files[0].name}” yet. Make it the ${k.one} from the list in a moment.`);
      else await sh(`settings put system ${k.setting} ${shQuote(`content://media/external/audio/media/${first}`)}`);
    }
    adding = null;
    toast(`Added ${plural(files.length, k.one)}${makeDefault && first ? `; “${files[0].name}” is now the ${k.one}` : ""}`);
    tones.tab = kind;
    await loadTones();
  }
  function addPanel() {
    const kind = el("select", {}, ...Object.entries(KINDS).map(([v, k]) => el("option", { value: v, textContent: k.label })));
    kind.value = adding.kind; kind.onchange = () => { adding.kind = kind.value; };
    kind.setAttribute("aria-label", "Add them as");
    const def = el("input", { type: "checkbox", checked: adding.makeDefault }); def.onchange = () => { adding.makeDefault = def.checked; };
    const go = btn(`Add ${plural(adding.files.length, "tone")}`, "primary");
    go.onclick = async () => { busy(go, true, "Adding…"); try { await addTones(); } catch (e) { showError(e); if (go.isConnected) busy(go, false); } };
    const cancel = btn("Cancel"); cancel.onclick = () => { adding = null; drawTones(); };
    return el("div", { className: "wp-add" },
      el("div", {}, el("b", { textContent: `${plural(adding.files.length, "sound file")} from this computer` }),
        el("div", { className: "sub", textContent: adding.files.map((f) => `${f.name} (${fmtSize(f.size)})`).join(", ") })),
      el("div", { className: "wp-add-row" }, el("span", { textContent: "Add as" }), kind,
        el("label", { className: "au-check" }, def, adding.files.length > 1 ? " make the first one the default" : " make it the default")),
      el("div", { className: "set-seg" }, go, cancel));
  }
  const startAdding = (files) => {
    const ok = files.filter((f) => AUDIO.test(f.name) || /^audio\//.test(f.type));
    if (!ok.length) return toast("Choose sound files (MP3, M4A, OGG, WAV, FLAC…)");
    if (ok.length < files.length) toast(`${files.length - ok.length} file${files.length - ok.length === 1 ? " isn't a sound" : "s aren't sounds"} and won't be added`);
    adding = { files: ok, kind: tones.tab, makeDefault: false };
    drawTones();
  };

  function drawTones(loading = false) {
    const add = btn("Add tones…", "primary");
    add.onclick = async () => { const files = await pickFiles("audio/*,.mp3,.m4a,.ogg,.wav,.flac,.amr,.opus", true); if (files.length) startAdding(files); };
    const reload = iconBtn("refresh-cw", "Reload the tones from the phone", () => loadTones());
    const head = el("div", { className: "au-head" }, el("h2", { textContent: "Tones" }), el("div", { className: "wp-acts" }, group(reload), add));
    if (loading) return toneBox.replaceChildren(head, el("div", { className: "empty" }, ctx.spinner(), " Reading the phone's tones…"));
    // What the phone uses now.
    const current = el("div", { className: "wp-now" }, ...Object.entries(KINDS).map(([k, v]) => {
      const t = tones.list.find((x) => keyOf(x) === tones.defaults[k]?.key);
      const on = t && tones.playing === keyOf(t);
      const p = iconBtn(on ? "square" : "play", on ? "Stop" : `Play the ${v.one}`, () => play(t), "fx-ib");
      p.disabled = !t;
      return el("div", { className: "stat" }, el("div", { className: "k", textContent: v.one.charAt(0).toUpperCase() + v.one.slice(1) }),
        el("div", { className: "wp-now-v" }, el("span", { className: "v", textContent: defaultTitle(k) }), p));
    }));
    // The list, one kind at a time.
    const seg = el("div", { className: "seg" }, ...Object.entries(KINDS).map(([k, v]) => {
      const n = tones.list.filter((t) => t.kinds[k]).length;
      const b = el("button", { type: "button", className: tones.tab === k ? "on" : "", textContent: `${v.label} (${n})` });
      b.setAttribute("aria-pressed", String(tones.tab === k));
      b.onclick = () => { tones.tab = k; drawTones(); };
      return b;
    }));
    // Search: an icon until clicked, then a field; it folds back when left empty.
    const search = el("input", { type: "text", placeholder: "Filter by name…", value: tones.q });
    search.setAttribute("aria-label", "Filter tones by name");
    search.oninput = () => { tones.q = search.value; drawList(); };
    const searchBox = el("div", { className: "wp-search" });
    const setSearch = (open) => {
      tones.searching = open;
      const shown = open || !!tones.q;
      searchBox.classList.toggle("open", shown);
      searchBox.replaceChildren(...(shown ? [icon("search"), search, closeSearch] : [openSearch]));
    };
    const openSearch = iconBtn("search", "Search tones", () => { setSearch(true); search.focus(); }, "fx-ib");
    const closeSearch = iconBtn("x", "Close search", () => { tones.q = ""; search.value = ""; setSearch(false); drawList(); openSearch.focus(); }, "fx-ib wp-search-x");
    search.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSearch.click(); });
    search.addEventListener("blur", () => setTimeout(() => {
      if (!tones.q && search.isConnected && !searchBox.contains(document.activeElement)) setSearch(false);
    }, 150));
    setSearch(tones.searching);
    const listBox = el("div");
    const drawList = () => {
      const q = tones.q.trim().toLowerCase();
      const rows = tones.list.filter((t) => t.kinds[tones.tab] && (!q || t.title.toLowerCase().includes(q)));
      listBox.replaceChildren(!rows.length ? el("div", { className: "empty", textContent: q ? `No ${KINDS[tones.tab].label.toLowerCase()} match “${tones.q.trim()}”.` : `No ${KINDS[tones.tab].label.toLowerCase()} on this phone.` })
        : el("table", {}, el("tbody", {}, ...rows.map((t) => {
          const inUse = tones.defaults[tones.tab]?.key === keyOf(t);
          const on = tones.playing === keyOf(t), k = KINDS[tones.tab];
          const p = iconBtn(on ? "square" : "play", on ? "Stop" : "Play", () => play(t));
          const s = iconBtn("download", "Save to this computer", () => saveTone(t));
          const use = iconBtn(k.icon, inUse ? `Already the ${k.one}` : k.use, () => useAs(t, tones.tab));
          use.disabled = inUse;
          const del = t.added ? iconBtn("trash-2", "Delete from the phone", () => deleteTone(t), "fx-gb danger") : null;
          return el("tr", { className: inUse ? "playing" : "" },
            el("td", {}, el("b", { textContent: t.title }), " ", inUse ? el("span", { className: "badge neutral", textContent: "In use" }) : "", t.added ? el("span", { className: "badge neutral", textContent: "Added" }) : "",
              el("div", { className: "sub", textContent: t.added ? t.path.replace("/storage/emulated/0", "Phone") : "Came with the phone" })),
            el("td", { className: "act" }, group(p, s, use, del)));
        }))));
    };
    drawList();
    toneBox.replaceChildren(head,
      tones.error ? el("div", { className: "notice", textContent: tones.error }) : "",
      current,
      adding ? addPanel() : "",
      el("div", { className: "toolbar", style: "margin:18px 0 10px" }, seg, el("span", { style: "flex:1" }), searchBox),
      listBox,
      el("p", { className: "muted small", style: "margin:12px 0 0", textContent: "Drop sound files on this card to add them. Tones you add go into the phone's Ringtones, Notifications or Alarms folder, where its own Sound settings find them too." }));
  }
  toneBox.addEventListener("dragover", (e) => { if ([...e.dataTransfer.items].some((i) => i.kind === "file")) { e.preventDefault(); toneBox.classList.add("over"); } });
  toneBox.addEventListener("dragleave", (e) => { if (!toneBox.contains(e.relatedTarget)) toneBox.classList.remove("over"); });
  toneBox.addEventListener("drop", (e) => { e.preventDefault(); toneBox.classList.remove("over"); startAdding([...e.dataTransfer.files]); });

  // Two tabs: Wallpaper and Tones (the one used last is remembered).
  const tabs = pageTabs({ el, key: TAB_KEY, tabs: [["wallpaper", "Wallpapers"], ["tones", "Ringtones & sounds"]], onPick: (id) => showTab(id) });
  const showTab = (id) => {
    wallBox.hidden = id !== "wallpaper";
    toneBox.hidden = id !== "tones";
    if (id !== "tones" && tones.playing) { player.pause(); tones.playing = null; drawTones(); }
  };
  showTab(tabs.get());
  root?.replaceChildren(tabs.node, wallBox, toneBox);
  return {
    async load() {
      if (!getAdb()) return;
      await Promise.all([loadWallpaper().catch((e) => { wall.error = String(e?.message || e); drawWallpaper(); }), loadTones().catch(showError)]);
    },
    onDisconnected() { player.pause(); tones.playing = null; adding = null; for (const u of wall.urls) URL.revokeObjectURL(u); wall.urls = []; },
  };
}
