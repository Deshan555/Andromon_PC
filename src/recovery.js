// SD card recovery page: brings back deleted photos, videos and files from a memory card (or USB
// stick) in this computer's card reader, or from an image file of one. The work is done by
// PhotoRec, started by the main process (../recovery.js); this file is the page.
//
// It works without a phone. Drive names come from the system and are untrusted: textContent only.

import { icon } from "./fileicons.js";
import { iconButtons } from "./iconbtn.js";
import { makeWizard } from "./stepper.js";

// What to look for: [id, name, short line, icon]. Fewer types is faster and leaves less to sort through.
const WHAT = [
  ["media", "Photos, videos and music", "The usual choice", "film"],
  ["photos", "Photos only", "Fastest", "image"],
  ["documents", "Documents and archives", "PDF, Office files, zip…", "file-text"],
  ["everything", "Everything", "480+ file types, slowest", "layers"],
];

export function initRecovery({ $, el, toast, showError, clearError, fmtSize }) {
  const api = globalThis.andromon?.recovery || null;
  const s = { status: null, drives: [], pick: null, source: "drive", what: "media", dl: null, progress: null, done: null, starting: false, step: 0 };
  const root = $("recoveryRoot");
  const { iconBtn, group } = iconButtons({ el, onError: showError });

  api?.onEvent((ev) => {
    if (ev.kind === "download") s.dl = ev;
    else if (ev.kind === "progress") s.progress = ev;
    else if (ev.kind === "done") {
      s.done = ev; s.progress = null;
      if (s.status) s.status.running = false;
      if (ev.problem) toast(ev.problem);
    }
    render();
  });

  const duration = (sec) => sec < 90 ? `${sec} s` : sec < 5400 ? `${Math.round(sec / 60)} min` : `${(sec / 3600).toFixed(1)} h`;
  const guard = (fn) => async () => { clearError(); try { await fn(); } catch (e) { showError(e); } finally { render(); } };

  async function refreshDrives() {
    s.drives = await api.drives();
    if (!s.drives.some((d) => d.id === s.pick)) s.pick = s.drives[0]?.id || null;
  }

  async function load() {
    if (!api) { root.replaceChildren(el("div", { className: "card", textContent: "SD card recovery is only available in the Andromon desktop app." })); return; }
    s.status = await api.status();
    await refreshDrives();
    render();
  }

  // ---------- the page: a header, then three numbered steps ----------
  const path = (p) => String(p || "");
  const baseName = (p) => path(p).split(/[\\/]/).pop();
  const bar = (ic, main, sub, ...right) => el("div", { className: "rc-bar" }, icon(ic),
    el("span", { className: "rc-bar-t" }, el("b", { textContent: main }), sub ? el("span", { className: "sub", textContent: sub }) : ""), ...right);

  function hero() {
    const st = s.status, t = st.tool;
    let tool;
    if (t) {
      tool = el("div", { className: "rc-tool ok" }, icon("check"), el("span", { textContent: "PhotoRec is ready" }),
        group(iconBtn("info", `PhotoRec: ${t.source === "system" ? `the copy installed on this computer, ${t.path}` : `version ${t.version}, downloaded from cgsecurity.org`}`, null),
          iconBtn("book-open", "About PhotoRec: its website, cgsecurity.org", () => api.openSite())));
    } else {
      const busy = !!s.dl && !s.dl.error;
      const install = el("button", { className: "btn sm primary", type: "button" }, icon("download"),
        el("span", { textContent: busy ? (s.dl.unpacking ? "Unpacking…" : `Downloading… ${s.dl.total ? Math.round(100 * s.dl.done / s.dl.total) : 0}%`) : `Get PhotoRec (${st.downloadMb} MB)` }));
      install.addEventListener("click", guard(async () => {
        s.dl = { done: 0, total: 0 }; render();
        try { await api.install(); s.status = await api.status(); toast("PhotoRec is ready."); } finally { s.dl = null; }
      }));
      install.disabled = busy || !st.canInstall;
      const more = "The free, open-source recovery program by Christophe Grenier (GPL). Andromon downloads it from its author's site, cgsecurity.org, and checks the file before using it." +
        (st.rosetta ? " On this Mac it runs through Rosetta." : "") +
        (st.platform === "linux" ? " Or install your system's “testdisk” package." : st.platform === "darwin" ? " Or install it with Homebrew: brew install testdisk." : "");
      tool = el("div", { className: "rc-tool" }, icon("download"), el("span", { textContent: "PhotoRec is needed" }), install,
        group(iconBtn("info", `What PhotoRec is: ${more}`, null), iconBtn("book-open", "About PhotoRec: its website, cgsecurity.org", () => api.openSite())));
    }
    return el("div", { className: "card rc-hero" },
      el("div", { className: "rc-hero-top" },
        el("div", { className: "rc-hero-text" },
          el("h2", { textContent: "Bring back deleted photos and files" }),
          el("span", { className: "rc-lead", textContent: "From a memory card or USB stick in this computer's card reader, or an image file of one. The card is only read." })),
        iconBtn("info", "Not for the phone's own storage: it is encrypted and wipes deleted files. For that, see Recover in Andromon Companion on the phone", null, { cls: "fx-ib" })),
      el("div", { className: "rc-hero-foot" },
        el("div", { className: "rc-warn" }, icon("triangle-alert"), el("span", { textContent: "Stop using the card until you're done: every new photo can overwrite an old one." })),
        tool));
  }

  // One step's content: its heading (with tools on the right), then the rest.
  function step(n, title, done, head, ...body) {
    return el("div", { className: "rc-pane" },
      el("div", { className: "rc-step-head" }, el("h2", { textContent: title }), el("span", { className: "pd-grow" }), ...head),
      ...body);
  }

  function sourceStep() {
    const st = s.status;
    const seg = el("div", { className: "seg rc-seg", role: "tablist" });
    for (const [id, label, ic] of [["drive", "Card or USB drive", "sd-card"], ["image", "Image file", "file"]]) {
      const b = el("button", { type: "button", role: "tab", className: s.source === id ? "on" : "", disabled: st.running }, icon(ic), el("span", { textContent: label }));
      b.setAttribute("aria-selected", String(s.source === id));
      b.addEventListener("click", () => { s.source = id; render(); });
      seg.append(b);
    }
    const head = [seg];
    const body = [];
    if (s.source === "drive") {
      head.push(iconBtn("refresh-cw", "Look again: after putting a card in the reader", guard(refreshDrives), { cls: "fx-ib" }));
      if (!s.drives.length) body.push(el("div", { className: "empty rc-empty", textContent: "No memory card or USB drive found. Put the card in the card reader, wait a few seconds, then look again." }));
      else body.push(el("div", { className: "rc-tiles" }, ...s.drives.map((d) => {
        const radio = el("input", { type: "radio", name: "rcDrive", className: "rc-rb", checked: s.pick === d.id, disabled: st.running });
        radio.addEventListener("change", () => { s.pick = d.id; render(); });
        return el("label", { className: "rc-tile" }, radio, el("span", { className: "rc-ti" }, icon(/usb/i.test(d.bus || "") ? "usb" : "sd-card")),
          el("span", { className: "rc-tt" }, el("b", { textContent: d.name }), el("span", { className: "sub", textContent: [fmtSize(d.size), d.bus, d.device].filter(Boolean).join(" · ") })));
      })));
      body.push(el("div", { className: "rc-note" }, icon("lock"), el("span", { textContent: "Your computer asks for your password when the recovery starts, because reading a whole drive needs it. Nothing on the card is changed." })));
    } else {
      const pick = iconBtn(st.image ? "folder-open" : "folder-plus", st.image ? "Choose another image file" : "Choose the image file: a copy of a whole card (.img, .dd, .bin…)", guard(async () => { s.status.image = await api.chooseImage(); }));
      pick.disabled = st.running;
      body.push(bar("file", st.image ? baseName(st.image) : "No image file chosen", st.image || "A copy of a whole card or drive, for example made with ddrescue. No password is needed.", group(pick)));
    }
    return step(1, "Recover from", s.source === "image" ? !!st.image : !!s.pick, head, ...body);
  }

  function whatStep() {
    const st = s.status;
    const tiles = el("div", { className: "rc-tiles rc-types" }, ...WHAT.map(([id, label, note, ic]) => {
      const radio = el("input", { type: "radio", name: "rcWhat", className: "rc-rb", checked: s.what === id, disabled: st.running });
      radio.addEventListener("change", () => { s.what = id; });
      return el("label", { className: "rc-tile" }, radio, el("span", { className: "rc-ti" }, icon(ic)),
        el("span", { className: "rc-tt" }, el("b", { textContent: label }), el("span", { className: "sub", textContent: note })));
    }));
    const out = iconBtn(st.outDir ? "folder-open" : "folder-plus", st.outDir ? "Change the folder for recovered files" : "Choose a folder for recovered files", guard(async () => { s.status.outDir = await api.chooseOut(); }));
    out.disabled = st.running;
    return step(2, "Look for, and save to", !!st.outDir, [],
      tiles,
      bar("folder", st.outDir ? st.outDir : "No folder chosen yet", "On this computer, not on the card: writing to the card would overwrite the deleted files. Needs about as much free space as the card.", group(out)));
  }

  function runStep() {
    const st = s.status;
    const ready = !!st.tool && !!st.outDir && (s.source === "image" ? !!st.image : !!s.pick);
    const body = [];
    if (st.running) {
      const p = s.progress;
      const sec = Math.round((Date.now() - (p?.startedAt || st.startedAt || Date.now())) / 1000);
      const stop = el("button", { className: "btn sm", type: "button" }, icon("square"), el("span", { textContent: "Stop" }));
      stop.addEventListener("click", guard(async () => { await api.stop(); }));
      body.push(el("div", { className: "rc-run" },
        el("div", { className: "rc-run-t" }, el("b", { textContent: p?.files ? `${p.files.toLocaleString()} files recovered so far · ${fmtSize(p.bytes)}` : "Reading the card…" }),
          el("span", { className: "sub", textContent: `Running for ${duration(sec)}. A large card can take an hour or more; you can keep using Andromon.` + (st.platform === "win32" ? " PhotoRec shows its progress in its own window." : "") })),
        stop),
        el("div", { className: "bar" }, el("i", { style: "display:block;height:100%;width:35%;background:var(--ink);border-radius:3px;animation:rc-slide 1.6s ease-in-out infinite alternate" })));
    } else {
      const checks = [
        [!!st.tool, "PhotoRec"],
        [s.source === "image" ? !!st.image : !!s.pick, s.source === "image" ? "Image file" : "Drive"],
        [!!st.outDir, "Folder"],
      ];
      const go = el("button", { className: "btn primary rc-go", type: "button" }, icon("play"), el("span", { textContent: s.starting ? "Starting…" : "Start recovery" }));
      go.addEventListener("click", guard(async () => {
        s.starting = true; s.done = null; s.progress = null; render();
        try { Object.assign(s.status, await api.start({ source: s.source, drive: s.pick, what: s.what })); } finally { s.starting = false; }
      }));
      go.disabled = !ready || s.starting;
      body.push(el("div", { className: "rc-run" },
        el("div", { className: "rc-checks" }, ...checks.map(([ok, label]) => el("span", { className: "rc-check" + (ok ? " ok" : "") }, icon(ok ? "check" : "circle"), el("span", { textContent: label })))),
        go),
        el("div", { className: "sub", style: "margin-top:10px", textContent: "Recovered files get new names (PhotoRec can't bring back the old ones) and are sorted into numbered folders." }));
    }
    const d = s.done;
    if (d && !st.running) {
      const text = d.problem ? d.problem
        : d.files ? `${d.stopped ? "Stopped. " : "Finished. "}${d.files.toLocaleString()} files recovered (${fmtSize(d.bytes)}) in ${duration(d.seconds)}.`
        : d.stopped ? "Stopped before anything was recovered." : "Finished, but nothing recoverable was found.";
      body.push(bar(d.problem ? "triangle-alert" : d.files ? "check" : "info", d.problem ? "The recovery didn't run" : "Result", text,
        ...(d.dir ? [group(iconBtn("folder-open", "Open the folder: see the recovered files", async () => { await api.open(d.dir); }))] : [])));
    }
    return step(3, "Recover", false, [], ...body);
  }

  const STEPS = [["Recover from", "Card, USB drive or image"], ["Look for", "File types, and where to save"], ["Recover", "Start, and watch it work"]];
  function render() {
    if (!api || !s.status) return;
    const st = s.status;
    const srcOk = s.source === "image" ? !!st.image : !!s.pick;
    const ready = [srcOk, !!st.outDir, false];
    if (st.running || s.starting) s.step = 2; // while it runs, the last step shows how it goes
    const w = makeWizard({ el, icon, steps: STEPS, panes: [sourceStep(), whatStep(), runStep()], ready: (i) => ready[i], step: s.step,
      onStep: (i) => { s.step = i; render(); } });
    if (st.running || s.starting) w.lock(true);
    root.replaceChildren(hero(), el("div", { className: "card rc-wizard" }, w.node));
  }

  return { load };
}
