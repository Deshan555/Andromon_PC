// Andromon — Storage map: what fills the phone. The top shows Android's own count by kind (apps,
// photos, videos…, from `dumpsys diskstats`); under it, the shared storage as boxes sized by how
// much each folder or file takes (a treemap). A click on a folder goes into it. The biggest files
// below the open folder are listed with a delete button.
//
// Sizes come from `du` and `find` run as the shell user, which can read all of /sdcard (also
// Android/data). Nothing is deleted without asking first (./confirm.js).

import { icon, fileIcon } from "./fileicons.js";
import { iconButtons } from "./iconbtn.js";

const ROOT = "/storage/emulated/0";
// Colours of the usage ring and its breakdown, in order.
const RING = ["#7c6cf2", "#2fa36b", "#e2853b", "#d65a8a", "#3d8fd6", "#c4a43a", "#4fb6b0", "#a597ff", "#8a8d93"];
// The treemap's kinds: [class, name, icon].
const TILE_KINDS = [["dir", "Folder", "folder"], ["img", "Photo", "image"], ["vid", "Video", "film"], ["aud", "Audio", "music"], ["pkg", "App or archive", "package"], ["file", "Other file", "file"]];
const KINDS = [["App", "Apps"], ["App Data", "App data"], ["App Cache", "App caches"], ["Photos", "Photos"], ["Videos", "Videos"],
  ["Audio", "Music and audio"], ["Downloads", "Downloads"], ["System", "System"], ["Other", "Other files"]];
// Folders that apps and Android need; they can be opened but not deleted as a whole.
const KEEP = new Set(["Android", "DCIM", "Download", "Pictures", "Movies", "Music", "Documents", "Alarms", "Notifications", "Podcasts", "Ringtones", "Recordings", "Audiobooks"]);

export function initStorageMap(ctx) {
  const { $, el, sh, shQuote, fmtSize, toast, showError, armedClick, spinner } = ctx;
  const root = $("storageRoot");
  const st = { path: ROOT, cache: new Map(), gen: 0, kinds: null, df: null, big: new Map(), rootItems: null };
  const { iconBtn, group } = iconButtons({ el, onError: showError });
  const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

  // ---------- reading the phone ----------
  async function readKinds() {
    const [stats, df] = await Promise.all([sh("dumpsys diskstats").catch(() => ""), sh("df -k /data").catch(() => "")]);
    const kinds = KINDS.map(([key, name]) => ({ name, bytes: Number(stats.match(new RegExp(`^${key} Size: (\\d+)`, "m"))?.[1] || 0) })).filter((k) => k.bytes > 0);
    const line = df.trim().split("\n").pop()?.trim().split(/\s+/) || [];
    const total = Number(line[1]) * 1024, used = Number(line[2]) * 1024, free = Number(line[3]) * 1024;
    return { kinds, df: total > 0 ? { total, used, free } : null };
  }
  // One folder's children with their sizes: [{ name, path, bytes, dir }], biggest first.
  async function readFolder(path) {
    if (st.cache.has(path)) return st.cache.get(path);
    const [du, dirs] = await Promise.all([
      sh(`du -a -k -d 1 ${shQuote(path)} 2>/dev/null`),
      sh(`find ${shQuote(path)} -mindepth 1 -maxdepth 1 -type d 2>/dev/null`),
    ]);
    const isDir = new Set(dirs.split("\n").map((l) => l.trim()).filter(Boolean));
    const items = [];
    for (const l of du.split("\n")) {
      const m = l.match(/^(\d+)\s+(.+)$/); if (!m) continue;
      const p = m[2].trim(); if (p === path || p === path + "/") continue;
      items.push({ name: p.slice(p.lastIndexOf("/") + 1), path: p, bytes: Number(m[1]) * 1024, dir: isDir.has(p) });
    }
    items.sort((a, b) => b.bytes - a.bytes);
    st.cache.set(path, items);
    return items;
  }
  // The biggest files anywhere below a folder (10 MB and up), biggest first.
  async function readBig(path) {
    if (st.big.has(path)) return st.big.get(path);
    const out = await sh(`find ${shQuote(path)} -type f -size +10240k -exec stat -c '%s|%n' {} + 2>/dev/null`).catch(() => "");
    const files = out.split("\n").map((l) => { const i = l.indexOf("|"); return i > 0 ? { bytes: Number(l.slice(0, i)), path: l.slice(i + 1) } : null; })
      .filter((f) => f && f.bytes > 0).sort((a, b) => b.bytes - a.bytes).slice(0, 40);
    st.big.set(path, files);
    return files;
  }
  // After a delete, everything that contained it has changed size.
  function forget(path) {
    for (const k of [...st.cache.keys()]) if (path === k || path.startsWith(k + "/") || k.startsWith(path + "/")) st.cache.delete(k);
    for (const k of [...st.big.keys()]) if (path.startsWith(k + "/") || k.startsWith(path + "/") || k === path) st.big.delete(k);
  }

  // ---------- the treemap (squarified: boxes as close to squares as the sizes allow) ----------
  function squarify(items, x, y, w, h) {
    const total = items.reduce((n, it) => n + it.bytes, 0), out = [];
    if (!total || w <= 0 || h <= 0) return out;
    const scale = (w * h) / total;
    let rest = items.map((it) => ({ it, area: it.bytes * scale }));
    while (rest.length) {
      const short = Math.min(w, h);
      let row = [], best = Infinity;
      for (const r of rest) {
        const next = [...row, r], sum = next.reduce((n, q) => n + q.area, 0);
        const max = Math.max(...next.map((q) => q.area)), min = Math.min(...next.map((q) => q.area));
        const worst = Math.max((short * short * max) / (sum * sum), (sum * sum) / (short * short * min));
        if (worst > best) break;
        row = next; best = worst;
      }
      const sum = row.reduce((n, q) => n + q.area, 0), thick = sum / short;
      let at = 0;
      for (const q of row) {
        const len = q.area / thick;
        out.push(w >= h ? { it: q.it, x, y: y + at, w: thick, h: len } : { it: q.it, x: x + at, y, w: len, h: thick });
        at += len;
      }
      if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
      rest = rest.slice(row.length);
    }
    return out;
  }
  const kindOf = (it) => it.dir ? "dir" : /\.(jpe?g|png|heic|webp|gif|dng)$/i.test(it.name) ? "img" : /\.(mp4|mkv|mov|3gp|webm)$/i.test(it.name) ? "vid"
    : /\.(mp3|m4a|flac|ogg|opus|wav|aac)$/i.test(it.name) ? "aud" : /\.(apk|xapk|zip|7z|rar|obb|tar|gz)$/i.test(it.name) ? "pkg" : "file";

  // ---------- the page: a summary with a ring, the map, then two lists ----------
  const crumbs = el("div", { className: "sm-crumbs", role: "navigation", ariaLabel: "Folder" });
  const tools = el("div", { className: "sm-tools" });
  const map = el("div", { className: "sm-map", role: "list" });
  const legend = el("div", { className: "sm-tlegend" }, ...TILE_KINDS.map(([k, name, ic]) => el("span", { className: `sm-tk sm-${k}` }, icon(ic), el("span", { textContent: name }))));
  const side = el("div", { className: "sm-side" });
  const top = el("div");
  root.replaceChildren(top,
    el("div", { className: "card sm-mapcard" }, el("div", { className: "sm-maphead" }, crumbs, tools), map, legend),
    side);
  new ResizeObserver(() => { if (st.items) drawMap(st.items); }).observe(map);

  // The ring: one arc per part, in the order of the list next to it; the rest of the circle is free space.
  function ring(parts, total) {
    const NS = "http://www.w3.org/2000/svg", R = 52, C = 2 * Math.PI * R;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 128 128"); svg.setAttribute("class", "sm-ring"); svg.setAttribute("aria-hidden", "true");
    const circle = (cls, len, off, color) => {
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", "64"); c.setAttribute("cy", "64"); c.setAttribute("r", String(R)); c.setAttribute("class", cls);
      if (len != null) { c.setAttribute("stroke-dasharray", `${Math.max(0, len - 1.5)} ${C}`); c.setAttribute("stroke-dashoffset", String(-off)); c.style.stroke = color; }
      return c;
    };
    svg.append(circle("sm-ring-track"));
    let at = 0;
    for (const [i, part] of parts.entries()) { const len = (part.bytes / total) * C; if (len > 0.5) svg.append(circle("sm-ring-arc", len, at, RING[i % RING.length])); at += len; }
    return svg;
  }

  function drawTop() {
    const { kinds, df } = st;
    // Android's own count by kind; if the phone doesn't give one, the biggest folders and "apps and system".
    let parts = kinds?.length ? kinds : [], title = "By kind";
    if (!parts.length && st.rootItems && df) {
      const shared = st.rootItems.reduce((n, it) => n + it.bytes, 0);
      const bigOnes = st.rootItems.filter((it) => it.dir && it.bytes > 0).slice(0, 5).map((it) => ({ name: it.name, bytes: it.bytes, path: it.dir ? it.path : null }));
      const restShared = shared - bigOnes.reduce((n, k) => n + k.bytes, 0);
      parts = [{ name: "Apps and system", bytes: Math.max(0, df.used - shared) }, ...bigOnes, ...(restShared > 0 ? [{ name: "Other files", bytes: restShared }] : [])].filter((k) => k.bytes > 0);
      title = "Biggest parts";
    }
    const total = df?.total || parts.reduce((n, k) => n + k.bytes, 0) || 1;
    const usedPct = df ? pct(df.used, df.total) : null;
    const max = Math.max(...parts.map((k) => k.bytes), 1);
    const list = parts.length ? el("div", { className: "sm-parts" }, el("div", { className: "sm-parts-h", textContent: title }), ...parts.map((k, i) => {
      const row = el(k.path ? "button" : "div", { className: "sm-part" + (k.path ? " go" : "") },
        el("i", { style: `background:${RING[i % RING.length]}` }), el("span", { className: "sm-part-n", textContent: k.name }),
        el("span", { className: "sm-part-bar" }, el("i", { style: `width:${Math.max(2, (k.bytes / max) * 100)}%;background:${RING[i % RING.length]}` })),
        el("b", { textContent: fmtSize(k.bytes) }));
      if (k.path) { row.type = "button"; row.title = `Open ${k.name}`; row.onclick = () => open(k.path); }
      return row;
    })) : el("div", { className: "sm-parts muted small", textContent: st.rootItems || kinds ? "This phone doesn't report its storage by kind." : "Measuring…" });
    top.replaceChildren(el("div", { className: "card sm-hero" },
      el("div", { className: "sm-ringbox" }, ring(parts, total),
        el("div", { className: "sm-ring-c" }, el("b", { textContent: usedPct != null ? `${usedPct}%` : "–" }), el("span", { textContent: "used" }))),
      el("div", { className: "sm-hero-t" },
        el("h2", { textContent: df ? `${fmtSize(df.used)} used` : "Phone storage" }),
        el("div", { className: "sm-hero-sub", textContent: df ? `of ${fmtSize(df.total)} · ${fmtSize(df.free)} free` : "" }),
        df ? el("div", { className: "sm-free" + (df.free / df.total < 0.1 ? " low" : "") }, icon(df.free / df.total < 0.1 ? "triangle-alert" : "check"),
          el("span", { textContent: df.free / df.total < 0.1 ? "Almost full: the phone slows down and can't update. Delete big files below." : "Enough free space" })) : ""),
      list));
  }

  function drawCrumbs() {
    const parts = st.path.slice(ROOT.length).split("/").filter(Boolean);
    const go = (p, last) => {
      const b = el("button", { className: "sm-crumb" + (last ? " here" : ""), type: "button" }, p === ROOT ? icon("smartphone") : "", el("span", { textContent: p === ROOT ? "Phone storage" : p.slice(p.lastIndexOf("/") + 1) }));
      if (last) b.setAttribute("aria-current", "page"); else b.onclick = () => open(p);
      return b;
    };
    const kids = [go(ROOT, !parts.length)];
    parts.forEach((_, i) => kids.push(el("span", { className: "sm-sep" }, icon("chevron-right")), go(ROOT + "/" + parts.slice(0, i + 1).join("/"), i === parts.length - 1)));
    crumbs.replaceChildren(...kids);
    const up = iconBtn("arrow-up", "Up one folder", () => open(st.path.slice(0, st.path.lastIndexOf("/"))));
    up.disabled = st.path === ROOT;
    tools.replaceChildren(group(up, iconBtn("refresh-cw", "Measure again: after deleting or adding files on the phone", () => { st.cache.clear(); st.big.clear(); st.kinds = null; st.rootItems = null; load(); })));
  }

  function drawMap(items) {
    const w = map.clientWidth, h = map.clientHeight;
    // Very small items would be slivers: they are gathered in one "N smaller items" box.
    const total = items.reduce((n, it) => n + it.bytes, 0);
    let shown = items.filter((it) => it.bytes > 0 && it.bytes / total >= 0.004).slice(0, 80);
    const rest = items.filter((it) => !shown.includes(it) && it.bytes > 0);
    if (rest.length) shown = [...shown, { name: `${rest.length} smaller item${rest.length === 1 ? "" : "s"}`, bytes: rest.reduce((n, it) => n + it.bytes, 0), rest: true }];
    if (!shown.length) { map.replaceChildren(el("div", { className: "empty sm-empty-art", textContent: "This folder is empty." })); return; }
    const GAP = 4;
    map.replaceChildren(...squarify(shown, 0, 0, w + GAP, h + GAP).map(({ it, x, y, w: bw, h: bh }) => {
      const k = it.rest ? "rest" : kindOf(it);
      const box = el(it.dir ? "button" : "div", { className: `sm-box sm-${k}`, title: `${it.name} · ${fmtSize(it.bytes)} · ${pct(it.bytes, total)}%` });
      box.setAttribute("role", "listitem");
      const bw2 = Math.max(0, bw - GAP), bh2 = Math.max(0, bh - GAP);
      box.style.cssText = `left:${x}px;top:${y}px;width:${bw2}px;height:${bh2}px`;
      if (bw2 > 90 && bh2 > 70) box.append(el("span", { className: "sm-box-top" }, icon(it.rest ? "layers" : TILE_KINDS.find(([c]) => c === k)?.[2] || "file"), el("em", { textContent: `${pct(it.bytes, total) || "<1"}%` })));
      if (bw2 > 56 && bh2 > 34) box.append(el("b", { textContent: it.name }), el("span", { textContent: fmtSize(it.bytes) }));
      if (it.dir) { box.type = "button"; box.onclick = () => open(it.path); }
      return box;
    }));
  }

  function drawSide(items, big) {
    const del = (it, label) => {
      if (it.dir && st.path === ROOT && KEEP.has(it.name)) {
        const b = iconBtn("trash-2", "Can't delete this folder: Android and apps need it. Open it to delete what's inside", null); b.disabled = true; return group(b);
      }
      const b = iconBtn("trash-2", `Delete ${label}: from the phone, for good`, null);
      b.classList.add("danger");
      armedClick(b, async () => {
        try {
          await sh(`rm -rf -- ${shQuote(it.path)}`);
          forget(it.path); toast(`Deleted ${label} (${fmtSize(it.bytes)})`); load();
        } catch (e) { showError(e); }
      }, { title: `Delete “${label}” from the phone?`, details: [`${it.path} · ${fmtSize(it.bytes)}`], confirm: "Delete",
        body: it.dir ? "The folder and everything in it are deleted. Andromon can't bring them back." : "The file is deleted. Andromon can't bring it back." });
      return group(b);
    };
    const max = Math.max(...items.map((it) => it.bytes), ...big.map((f) => f.bytes), 1);
    const row = (it, sub) => {
      const text = el(it.dir ? "button" : "div", { className: "sm-row-text" }, el("b", { textContent: it.name, title: it.path }), el("span", { className: "sub", textContent: sub }));
      if (it.dir) { text.type = "button"; text.title = `Open ${it.name}`; text.onclick = () => open(it.path); }
      return el("div", { className: "sm-row" }, fileIcon(it.name, it.dir ? "dir" : "file"), text,
        el("div", { className: "sm-row-size" }, el("b", { textContent: fmtSize(it.bytes) }), el("span", { className: "sm-rbar" }, el("i", { style: `width:${Math.max(2, (it.bytes / max) * 100)}%` }))),
        del(it, it.name));
    };
    const here = items.slice(0, 15).map((it) => row(it, it.dir ? "Folder · open it" : "File"));
    const bigRows = big.map((f) => row({ ...f, name: f.path.slice(f.path.lastIndexOf("/") + 1) }, f.path.slice(ROOT.length + 1, f.path.lastIndexOf("/")) || "Phone storage"));
    const head = (title, count) => el("div", { className: "sm-listhead" }, el("h2", { textContent: title }), count ? el("span", { className: "sm-count", textContent: count }) : "");
    side.replaceChildren(el("div", { className: "sm-lists" },
      el("div", { className: "card" }, head("In this folder", items.length > 15 ? `15 of ${items.length}` : String(items.length || "")),
        ...(here.length ? here : [el("div", { className: "muted", textContent: "Nothing here." })])),
      el("div", { className: "card" }, head("Biggest files", "10 MB and up, in every folder below"),
        ...(bigRows.length ? bigRows : [el("div", { className: "sm-none" }, icon("check"), el("span", { textContent: "No file of 10 MB or more." }))]))));
  }

  async function load() {
    const mine = ++st.gen, path = st.path;
    drawCrumbs();
    map.replaceChildren(el("div", { className: "sm-empty" }, spinner(), " Measuring…"));
    side.replaceChildren();
    try {
      if (!st.kinds) Object.assign(st, await readKinds());
      drawTop();
      const items = await readFolder(path);
      if (mine !== st.gen) return;
      if (!st.kinds.length && !st.rootItems) { st.rootItems = path === ROOT ? items : await readFolder(ROOT); drawTop(); }
      st.items = items; drawMap(items); drawSide(items, []);
      const big = await readBig(path);
      if (mine !== st.gen) return;
      drawSide(items, big);
    } catch (e) { if (mine === st.gen) { map.replaceChildren(); showError(e); } }
  }
  function open(path) { st.path = path; load(); }

  return {
    load: () => { st.kinds = null; return load(); },
    reset: () => { st.path = ROOT; st.cache.clear(); st.big.clear(); st.kinds = null; st.items = null; st.rootItems = null; },
  };
}
