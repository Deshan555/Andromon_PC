// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 The Andromon authors

// A stepper: a task split into numbered steps, shown one at a time, with the steps as a bar across the
// top and Back / Next under them. Used by Backup & restore (./backup.js) and SD card recovery
// (./recovery.js).
//
//   const w = makeWizard({ el, icon, steps: [["Choose", "what to back up"], …], panes: [node, node, node],
//                          ready: (i) => step i is filled in, step: 0, onStep: (i) => … });
//   parent.append(w.node); … w.paint() after something changes what ready() says; w.lock(true) while it runs.
//
// A step further on can only be reached when every step before it is ready. The last step has no Next:
// its own button (Back up, Start…) does the work.

export function makeWizard({ el, icon, steps, panes, ready = () => true, step = 0, onStep = null }) {
  let cur = Math.min(Math.max(0, step), steps.length - 1), locked = false;
  let seen = cur; // the furthest step reached: steps before it that are filled in show a check
  const bar = el("ol", { className: "stp" });
  bar.setAttribute("aria-label", "Steps");
  const back = el("button", { className: "btn stp-back", type: "button" }, icon("arrow-left"), el("span", { textContent: "Back" }));
  const nextText = el("span");
  const next = el("button", { className: "btn primary stp-next", type: "button" }, nextText, icon("arrow-right"));
  const nav = el("div", { className: "stp-nav" }, back, el("span", { className: "stp-grow" }), next);
  const body = el("div", { className: "stp-body" }, ...panes);
  const allReady = (upTo) => { for (let j = 0; j < upTo; j++) if (!ready(j)) return false; return true; };
  const canGo = (i) => !locked && i !== cur && i >= 0 && i < steps.length && (i < cur || allReady(i));

  function paint() {
    panes.forEach((p, i) => { p.hidden = i !== cur; });
    bar.replaceChildren(...steps.map(([title, sub], i) => {
      const state = i === cur ? "cur" : i < seen && ready(i) && allReady(i) ? "done" : "todo";
      const b = el("button", { type: "button", className: "stp-b", disabled: !canGo(i) },
        el("span", { className: "stp-n" }, state === "done" ? icon("check") : String(i + 1)),
        el("span", { className: "stp-t" }, el("b", { textContent: title }), sub ? el("span", { className: "stp-sub", textContent: sub }) : ""));
      if (i === cur) b.setAttribute("aria-current", "step");
      b.addEventListener("click", () => go(i));
      return el("li", { className: `stp-i ${state}` }, b);
    }));
    back.hidden = cur === 0 || locked;
    const last = cur === steps.length - 1;
    next.hidden = last;
    nav.hidden = last && back.hidden;
    if (!last) { nextText.textContent = `Next: ${steps[cur + 1][0]}`; next.disabled = locked || !ready(cur); }
  }
  function go(i) {
    if (i < 0 || i >= steps.length || (i > cur && !allReady(i))) return;
    cur = i; seen = Math.max(seen, i);
    paint();
    onStep?.(i);
  }
  back.addEventListener("click", () => go(cur - 1));
  next.addEventListener("click", () => go(cur + 1));
  paint();
  return {
    node: el("div", { className: "stp-wrap" }, bar, body, nav),
    paint, go,
    lock(on) { locked = !!on; paint(); },
    get step() { return cur; },
  };
}
