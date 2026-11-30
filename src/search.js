// Search everything: Ctrl/⌘ + K (or the Search button in the header) opens one box that finds
// pages, settings, quick actions and, with a phone connected, its apps, contacts, messages and files.
// Picking a page or setting opens it. Picking something from the phone opens its page with that
// page's own search box filled in, so the page shows it the way it always does.
// Phone files are found with `find` on the phone, only after a short pause in typing.

const GROUP_MAX = { action: 4, page: 6, setting: 6, app: 5, contact: 5, message: 4, file: 8, more: 3 };
const GROUP_TITLE = { action: "Actions", page: "Pages", setting: "Settings", app: "Apps on the phone", contact: "Contacts", message: "Messages", file: "Files on the phone", more: "Search on a page" };
// "more": contacts and messages that aren't loaded yet; offered last, so they never come before a real match.
const ORDER = ["action", "page", "setting", "app", "contact", "message", "file", "more"];

export function initSearch(ctx) {
  const { el, sh, shQuote, getAdb, show, toast } = ctx;

  // ---------- the box ----------
  const input = el("input", { type: "search", placeholder: "Search pages, settings, apps, contacts, messages, files…", spellcheck: false, autocomplete: "off" });
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "spList");
  input.setAttribute("aria-label", "Search everything");
  const list = el("div", { id: "spList", className: "sp-list" });
  list.setAttribute("role", "listbox");
  const status = el("div", { className: "sp-status", role: "status" });
  const hint = el("div", { className: "sp-foot" },
    el("span", {}, el("kbd", { textContent: "↑" }), el("kbd", { textContent: "↓" }), " to move"),
    el("span", {}, el("kbd", { textContent: "Enter" }), " to open"),
    el("span", {}, el("kbd", { textContent: "Esc" }), " to close"));
  const box = el("div", { className: "sp", role: "dialog" }, el("div", { className: "sp-field" }, icon(), input), list, status, hint);
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", "Search everything");
  const backdrop = el("div", { className: "sp-backdrop", hidden: true }, box);
  document.body.append(backdrop);
  backdrop.addEventListener("mousedown", (e) => { if (e.target === backdrop) close(); });

  function icon() {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    s.innerHTML = '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>';
    return s;
  }

  let items = [], active = 0, opener = null, gen = 0, fileTimer = 0, files = { q: "", rows: [], busy: false };
  let index = null; // pages and settings, made when the box opens

  function open() {
    if (!backdrop.hidden) { input.select(); return; }
    opener = document.activeElement;
    index = { pages: ctx.pages(), settings: ctx.settings(), actions: ctx.actions() };
    input.value = ""; files = { q: "", rows: [], busy: false };
    backdrop.hidden = false;
    input.focus();
    update();
    ctx.warmUp?.(); // load the phone's app list in the background if it isn't yet
  }
  function close() {
    if (backdrop.hidden) return;
    backdrop.hidden = true;
    clearTimeout(fileTimer); gen++;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }

  // ---------- matching ----------
  const norm = (s) => String(s || "").toLowerCase();
  // 0 = no match. Higher is better: the start of the title, the start of a word, anywhere, the details.
  function score(q, title, extra = "") {
    const t = norm(title), words = q.split(/\s+/).filter(Boolean);
    if (!words.length) return 0;
    let total = 0;
    for (const w of words) {
      if (t.startsWith(w)) total += 30;
      else if (new RegExp(`(^|[\\s(/.·-])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(t)) total += 20;
      else if (t.includes(w)) total += 10;
      else if (norm(extra).includes(w)) total += 3;
      else return 0;
    }
    return total - Math.min(t.length, 60) / 60; // shorter titles first when equal
  }
  const top = (rows, kind) => rows.filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, GROUP_MAX[kind]);

  function collect(q) {
    const out = [];
    const phone = !!getAdb();
    if (!q) {
      // Before typing: the quick actions and the pages, so the box doubles as a launcher.
      out.push(...index.actions.slice(0, GROUP_MAX.action).map((a) => ({ ...a, kind: "action" })));
      out.push(...index.pages.map((p) => ({ ...p, kind: "page" })));
      return out;
    }
    out.push(...top(index.actions.map((a) => ({ ...a, kind: "action", score: score(q, a.title, a.keywords) })), "action"));
    out.push(...top(index.pages.map((p) => ({ ...p, kind: "page", score: score(q, p.title, p.keywords) })), "page"));
    out.push(...top(index.settings.map((s) => ({ ...s, kind: "setting", score: score(q, s.title, `${s.pageTitle} ${s.sub}`) })), "setting"));
    if (phone) {
      const apps = ctx.apps();
      if (apps) out.push(...top(apps.map((a) => ({ kind: "app", title: a.label || a.pkg, sub: a.label ? a.pkg : "", pkg: a.pkg, score: score(q, a.label || a.pkg, a.pkg) })), "app"));
      const contacts = ctx.contacts();
      if (contacts) {
        out.push(...top(contacts.map((c) => {
          const numbers = (c.phones || []).map((p) => p.number).join(" "), mails = (c.emails || []).map((e) => e.address || e).join(" ");
          const digitsQ = q.replace(/\D/g, "");
          const byNumber = digitsQ.length >= 3 && numbers.replace(/\D/g, "").includes(digitsQ) ? 15 : 0;
          return { kind: "contact", title: c.name || numbers || "No name", sub: [c.phones?.[0]?.number, c.emails?.[0]?.address].filter(Boolean).join(" · "), score: score(q, c.name, `${numbers} ${mails}`) || byNumber };
        }), "contact"));
      } else out.push({ kind: "more", view: "contacts", title: `Search contacts for “${q}”`, sub: "Opens Contacts", fallback: true, score: 1 });
      const threads = ctx.threads();
      if (threads) {
        out.push(...top(threads.map((t) => {
          const name = t.name || t.address || "Unknown";
          const hit = t.msgs.find((m) => norm(m.body).includes(q));
          return { kind: "message", title: name, sub: hit ? snippet(hit.body, q) : t.msgs[0]?.body?.slice(0, 80) || "", match: hit ? q : name, score: score(q, name) || (hit ? 5 : 0) };
        }), "message"));
      } else out.push({ kind: "more", view: "messages", title: `Search messages for “${q}”`, sub: "Opens Messages", fallback: true, match: q, score: 1 });
      if (files.q === q) out.push(...files.rows.slice(0, GROUP_MAX.file));
    }
    return out;
  }
  function snippet(text, q) {
    const t = String(text || "").replace(/\s+/g, " "), i = norm(t).indexOf(q);
    if (i < 0) return t.slice(0, 80);
    const from = Math.max(0, i - 30);
    return (from ? "…" : "") + t.slice(from, i + q.length + 50) + (i + q.length + 50 < t.length ? "…" : "");
  }

  // ---------- files on the phone ----------
  function findFiles(q) {
    clearTimeout(fileTimer);
    if (!getAdb() || q.length < 3) { files = { q, rows: [], busy: false }; return; }
    if (files.q === q) return;
    files = { q, rows: [], busy: true };
    const mine = ++gen;
    fileTimer = setTimeout(async () => {
      const name = q.replace(/[*?[\]\\]/g, "");
      // Under 4 seconds, hidden folders skipped, the first 40 matches.
      const out = await sh(`timeout 4 find /sdcard/ -iname ${shQuote(`*${name}*`)} -not -path '*/.*' 2>/dev/null | head -n 40`).catch(() => "");
      if (mine !== gen) return;
      const rows = out.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("/sdcard/"))
        .map((path) => {
          const base = path.slice(path.lastIndexOf("/") + 1);
          return { kind: "file", title: base, sub: path.slice(0, path.lastIndexOf("/")).replace(/^\/sdcard/, "Phone") || "Phone", path, score: score(q, base) || 1 };
        }).sort((a, b) => b.score - a.score);
      files = { q, rows, busy: false };
      if (!backdrop.hidden && norm(input.value.trim()) === q) update(false);
    }, 350);
  }

  // ---------- the list ----------
  function update(search = true) {
    const q = norm(input.value.trim());
    if (search) findFiles(q);
    // In the order the list draws them (grouped), so ↑ ↓ and Enter pick what is highlighted.
    items = collect(q).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    if (search) active = 0;
    active = Math.min(active, Math.max(0, items.length - 1));
    draw(q);
  }
  function draw(q) {
    const groups = ORDER.map((k) => [k, items.filter((i) => i.kind === k)]).filter(([, rows]) => rows.length);
    let n = 0;
    list.replaceChildren(...groups.map(([kind, rows]) => el("div", { className: "sp-group" },
      el("div", { className: "sp-gtitle", textContent: GROUP_TITLE[kind] }),
      ...rows.map((it) => {
        const i = n++;
        const row = el("div", { className: "sp-item" + (i === active ? " on" : "") + (it.disabled ? " off" : ""), id: `sp-${i}` },
          it.icon ? it.icon() : el("span", { className: "sp-ic", textContent: (it.title || "?").trim().charAt(0).toUpperCase() }),
          el("span", { className: "sp-text" }, el("b", { textContent: it.title }), it.sub ? el("span", { className: "sub", textContent: it.sub }) : ""),
          it.badge ? el("span", { className: "chip", textContent: it.badge }) : "");
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(i === active));
        row.onmousemove = () => { if (active !== i) { active = i; mark(); } };
        row.onclick = () => pick(it);
        return row;
      }))));
    const busy = files.busy && files.q === q && getAdb();
    status.textContent = !items.length && !busy ? (q ? `Nothing matches “${input.value.trim()}”.` : "") : busy ? "Looking for files on the phone…" : "";
    status.hidden = !status.textContent;
    mark();
  }
  function mark() {
    for (const r of list.querySelectorAll(".sp-item")) {
      const on = r.id === `sp-${active}`;
      r.classList.toggle("on", on); r.setAttribute("aria-selected", String(on));
      if (on) r.scrollIntoView({ block: "nearest" });
    }
    input.setAttribute("aria-activedescendant", items.length ? `sp-${active}` : "");
  }

  // ---------- opening what was picked ----------
  function pick(it) {
    if (!it) return;
    if (it.disabled) { toast(it.why || "Connect a phone first"); return; }
    close();
    switch (it.kind) {
      case "action": it.run(); break;
      case "page": show(it.view); break;
      case "setting": ctx.openSetting(it.page, it.title); break;
      case "app": ctx.openIn("apps", "appSearch", it.pkg); break;
      case "contact": ctx.openIn("contacts", "ctSearch", it.fallback ? norm(input.value.trim()) : it.title); break;
      case "message": ctx.openIn("messages", "msgSearch", it.match || it.title); break;
      case "file": ctx.revealFile(it.path); break;
      case "more": ctx.openIn(it.view, it.view === "contacts" ? "ctSearch" : "msgSearch", norm(input.value.trim())); break;
    }
  }

  input.addEventListener("input", () => update());
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); active = (active + 1) % Math.max(1, items.length); mark(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = (active - 1 + items.length) % Math.max(1, items.length); mark(); }
    else if (e.key === "Home" && e.ctrlKey) { e.preventDefault(); active = 0; mark(); }
    else if (e.key === "Enter") { e.preventDefault(); pick(items[active]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (input.value) { input.value = ""; update(); } else close(); }
    else if (e.key === "Tab") e.preventDefault(); // keep the keyboard in the box while it is open
  });
  // Ctrl/⌘ + K from anywhere, even inside a text box.
  addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      e.preventDefault(); e.stopPropagation();
      if (backdrop.hidden) open(); else close();
    }
  }, true);

  return { open, close };
}
