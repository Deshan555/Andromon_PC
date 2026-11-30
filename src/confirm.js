// The confirmation dialog used across the app before something is deleted, removed, sent or changed
// for good. One question, what will happen, and two buttons: the action named as a verb ("Delete 3
// files") and Cancel. Escape, Cancel and a click outside all say no. For a destructive action the
// keyboard starts on Cancel, so a stray Enter never deletes anything.
//
//   if (await confirmDialog({ title: "Delete 3 files?", body: "They can't be recovered.", confirm: "Delete 3", danger: true })) …

let open = null; // one dialog at a time

/**
 * @param {{ title: string, body?: string, details?: string[], confirm?: string, cancel?: string, danger?: boolean }} o
 * @returns {Promise<boolean>} true when the person chose the action
 */
export function confirmDialog(o = {}) {
  if (open) open(false); // a second question replaces the first, which counts as "no"
  return new Promise((resolve) => {
    const make = (tag, props = {}, ...kids) => { const n = document.createElement(tag); Object.assign(n, props); n.append(...kids.filter((k) => k != null && k !== "")); return n; };
    const uid = Math.random().toString(36).slice(2, 8);
    const opener = document.activeElement;
    const details = (o.details || []).filter(Boolean);
    const shown = details.slice(0, 8);
    const yes = make("button", { type: "button", className: o.danger ? "btn danger armed" : "btn primary", textContent: o.confirm || "OK" });
    const no = make("button", { type: "button", className: "btn", textContent: o.cancel || "Cancel" });
    const card = make("div", { className: "card cf-card" },
      make("h2", { id: `cf-t-${uid}`, textContent: o.title || "Are you sure?" }),
      o.body ? make("p", { id: `cf-b-${uid}`, className: "cf-body", textContent: o.body }) : "",
      shown.length ? make("ul", { className: "cf-list" }, ...shown.map((d) => make("li", { textContent: d })),
        details.length > shown.length ? make("li", { className: "muted", textContent: `and ${details.length - shown.length} more` }) : "") : "",
      make("div", { className: "cf-actions" }, no, yes));
    card.setAttribute("role", "alertdialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", `cf-t-${uid}`);
    if (o.body) card.setAttribute("aria-describedby", `cf-b-${uid}`);
    const modal = make("div", { className: "modal cf-modal" }, card);

    const done = (answer) => {
      if (!modal.isConnected) return;
      modal.remove(); open = null;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      resolve(answer);
    };
    open = done;
    yes.onclick = () => done(true);
    no.onclick = () => done(false);
    modal.addEventListener("mousedown", (e) => { if (e.target === modal) done(false); });
    modal.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === "Tab") { // the keyboard stays on the two buttons
        e.preventDefault();
        (document.activeElement === no ? yes : no).focus();
      }
    });
    document.body.append(modal);
    (o.danger ? no : yes).focus();
  });
}
