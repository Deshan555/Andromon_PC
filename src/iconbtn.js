// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 The Andromon authors

// Icon-only buttons and the joined pill that groups them (.fx-group / .fx-gb, .fx-ib for a single
// round one), shared by the pages built in script (Wallpapers & tones, Automations, Test automation).
// The button's name is what screen readers say, and a small popover shows it on hover or keyboard
// focus (tipFor below): "Name: more about it" shows the name in bold and the rest on a second line.
// While its action runs, the button is disabled, so a slow action can't be started twice. And page tabs (.page-tabs), the segmented
// switch at the top of a page that shows one part of it at a time and remembers which.

import { icon } from "./fileicons.js";

// ---------- the popover: one for the whole app, for any element with data-tip ----------
let pop = null, popFor = null, popTimer = 0, popWarm = 0;
function placePop(b) {
  if (!pop) {
    pop = Object.assign(document.createElement("div"), { className: "ico-tip btn-pop", role: "tooltip", id: "btnPop", hidden: true });
    pop.append(document.createElement("b"), document.createElement("span"));
    document.body.append(pop);
  }
  popFor = b;
  pop.firstChild.textContent = b.dataset.tip;
  pop.lastChild.textContent = b.dataset.tipSub || "";
  pop.lastChild.hidden = !b.dataset.tipSub;
  pop.hidden = false;
  b.setAttribute("aria-describedby", "btnPop");
  // getBoundingClientRect is in zoomed pixels; the popover's own left/top get zoomed again.
  const z = document.documentElement.currentCSSZoom || 1;
  const r = b.getBoundingClientRect(), w = pop.offsetWidth * z, h = pop.offsetHeight * z;
  let y = r.bottom + 9, below = true;
  if (y + h > innerHeight * z - 4) { y = r.top - h - 9; below = false; }
  const x = Math.max(6, Math.min(r.left + r.width / 2 - w / 2, innerWidth * z - w - 6));
  pop.classList.toggle("above", !below);
  pop.style.setProperty("--arrow", `${(r.left + r.width / 2 - x) / z}px`); // the arrow points at the button even when the popover is pushed in from an edge
  pop.style.left = x / z + "px"; pop.style.top = y / z + "px";
}
function hidePop() {
  clearTimeout(popTimer);
  if (popFor?.getAttribute("aria-describedby") === "btnPop") popFor.removeAttribute("aria-describedby");
  if (popFor) popWarm = Date.now(); // moving on to the next button shows its popover at once
  popFor = null;
  if (pop) pop.hidden = true;
}
function showPop(b, now) {
  if (b === popFor) return;
  clearTimeout(popTimer);
  if (popFor) hidePop();
  if (now || Date.now() - popWarm < 400) placePop(b);
  else popTimer = setTimeout(() => { if (b.isConnected && b.matches(":hover, :focus-visible")) placePop(b); }, 350);
}
let popReady = false;
function listenForPops() {
  if (popReady) return;
  popReady = true;
  const tipOf = (e) => e.target?.closest?.("[data-tip]");
  addEventListener("mouseover", (e) => { const b = tipOf(e); if (b) showPop(b); else if (popFor || popTimer) hidePop(); }, true);
  addEventListener("mouseout", (e) => { if (!e.relatedTarget || !tipOf({ target: e.relatedTarget })) hidePop(); }, true);
  addEventListener("focusin", (e) => { const b = tipOf(e); if (b && b.matches(":focus-visible")) showPop(b, true); }, true);
  addEventListener("focusout", hidePop, true);
  addEventListener("pointerdown", hidePop, true);
  addEventListener("scroll", hidePop, true);
  addEventListener("keydown", (e) => { if (e.key === "Escape" && popFor) hidePop(); }, true);
  // A button that goes away (the list was drawn again) takes its popover with it.
  new MutationObserver(() => { if (popFor && !popFor.isConnected) hidePop(); }).observe(document.body, { childList: true, subtree: true });
}

/** Gives `node` the popover: "Name: more about it" → bold name, then the rest. Also its accessible name. */
export function tipFor(node, title) {
  const i = title.indexOf(": ");
  node.dataset.tip = i > 0 ? title.slice(0, i) : title;
  if (i > 0) node.dataset.tipSub = title.charAt(i + 2).toUpperCase() + title.slice(i + 3); else delete node.dataset.tipSub;
  node.setAttribute("aria-label", title);
  node.removeAttribute("title");
  listenForPops();
  return node;
}

export function iconButtons({ el, onError = (e) => console.error(e) }) {
  /** One icon button. `cls` "fx-gb" (in a group, the default) or "fx-ib" (round, on its own); add "danger" for red. */
  const iconBtn = (name, title, onClick, { cls = "fx-gb", disabled = false } = {}) => {
    const b = tipFor(el("button", { className: cls, type: "button" }, icon(name)), title);
    b.disabled = !!disabled;
    if (onClick) b.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (b.disabled) return;
      b.disabled = true;
      try { await onClick(b); } catch (err) { onError(err); } finally { if (b.isConnected) b.disabled = false; }
    });
    return b;
  };
  /** Icon buttons joined into one pill. Falsy entries are skipped. */
  const group = (...buttons) => {
    const g = el("div", { className: "fx-group" }, ...buttons.filter(Boolean));
    g.setAttribute("role", "group");
    return g;
  };
  return { iconBtn, group };
}

/**
 * Page tabs: [[id, label], …] as a segmented switch. onPick(id) runs on a click; the choice is kept
 * under `key` in localStorage. Returns { node, get(), set(id), label(id, text) }.
 */
export function pageTabs({ el, tabs, key, onPick, fallback = tabs[0][0] }) {
  let cur = fallback;
  try { const v = localStorage.getItem(key); if (tabs.some(([id]) => id === v)) cur = v; } catch {}
  const bar = el("div", { className: "seg", role: "tablist" });
  const node = el("div", { className: "page-tabs" }, bar);
  const paint = () => { for (const b of bar.children) { const on = b.dataset.tab === cur; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); } };
  const set = (id) => { cur = id; try { localStorage.setItem(key, id); } catch {} paint(); };
  for (const [id, label] of tabs) {
    const b = el("button", { type: "button", role: "tab", textContent: label });
    b.dataset.tab = id;
    b.onclick = () => { if (id === cur) return; set(id); onPick?.(id); };
    bar.append(b);
  }
  paint();
  return { node, get: () => cur, set, label: (id, text) => { const b = [...bar.children].find((x) => x.dataset.tab === id); if (b) b.textContent = text; } };
}
