// Wi‑Fi transfer page (moved out of ./app.js). Works with the free, open-source LocalSend app on the
// phone (or any LocalSend device) on the same Wi‑Fi; the network side lives in ../localsend.js. No USB or
// developer options needed. Only available in the desktop app.
import { $, el, busy, clearError, emptyBox, fmtSize, makeSwitch, qrImage, showError, toast } from "./core.js";
import { initWifiRadar } from "./wifiradar.js";

/**
 * Sets the page up (the radar, the events from the main process) and returns what the rest of the app uses.
 * @param {{ current: () => string }} ctx  current(): the page that is open
 */
export function initWifiTransfer(ctx) {
  const wifiApi = globalThis.andromon?.wifi || null;
  let wifiState = { running: false, devices: [], incoming: null, method: "auto", link: null };
  const isMac = /Mac/.test(navigator.platform);
  const METHOD_NOTES = {
    auto: "Direct link for big transfers (100 MB+) when the Wi‑Fi is slow and the phone has Andromon Companion; otherwise Same Wi‑Fi.",
    lan: "Through your Wi‑Fi router. Works with Andromon Companion and the LocalSend app; this computer stays on its network.",
    direct: "This computer joins a private Wi‑Fi from the phone for each transfer (Andromon Companion only). Fastest on slow networks; no internet here until it reconnects right after.",
  };

  // The radar of nearby devices (./wifiradar.js). Clicking a device there is the same as its Send files… button.
  const wifiSendBtns = new Map(); // fingerprint -> the Send files… button of its row
  const wifiRadar = wifiApi ? initWifiRadar({
    el, selfIsMac: isMac,
    onPick: (d) => wifiSend(d, wifiSendBtns.get(d.fingerprint) || el("button"), null),
    onDrop: (d, files) => wifiSend(d, wifiSendBtns.get(d.fingerprint) || el("button"), files),
  }) : null;
  if (wifiRadar) $("wifiRadar").replaceWith(wifiRadar.node);
  let wifiSendingTo = null; // the device files are being sent to right now
  /** The device an incoming transfer comes from, matched by address (the sender doesn't say more). */
  const wifiDeviceOf = (from) => wifiState.devices.find((d) => d.ip === from?.ip) || wifiState.devices.find((d) => d.alias === from?.alias) || null;

  async function loadWifi() {
    if (!wifiApi) { $("wifiUnavailable").hidden = false; $("wifiMain").hidden = true; return; }
    Object.assign(wifiState, await wifiApi.status());
    renderWifi();
    refreshWifiLink();
  }

  // ---- link quality (this computer's Wi‑Fi, each companion phone's, and the expected speed) ----
  let linkTimer = null, linkBusy = false;
  async function refreshWifiLink() {
    clearTimeout(linkTimer);
    if (!wifiApi || !wifiState.running || linkBusy) return;
    linkBusy = true;
    try { wifiState.link = await wifiApi.link(); } catch { wifiState.link = null; }
    linkBusy = false;
    if (ctx.current() === "wifi") { renderWifi(); linkTimer = setTimeout(refreshWifiLink, 30_000); }
  }
  const signalWord = (rssi) => rssi == null ? "" : rssi >= -60 ? "strong signal" : rssi >= -70 ? "fair signal" : "weak signal";
  function describeLink(l) {
    if (!l) return "";
    if (l.kind === "wired") return "Ethernet";
    if (l.kind !== "wifi") return "not on Wi‑Fi";
    return ["Wi‑Fi", l.band, (l.rateMbps || l.txMbps || l.linkMbps) && `${l.rateMbps || l.txMbps || l.linkMbps} Mbit/s`, signalWord(l.rssi)].filter(Boolean).join(" · ");
  }
  const slowLink = (l) => l?.kind === "wifi" && (l.band === "2.4 GHz" || (l.rateMbps && l.rateMbps < 150) || (l.rssi != null && l.rssi < -70));

  const METHOD_NAMES = [["auto", "Auto"], ["lan", "Same Wi‑Fi"], ["direct", "Direct link"]];
  function renderMethod() {
    const seg = $("wifiMethod"), cur = wifiState.method || "auto";
    if (!seg.childElementCount) {
      for (const [id, name] of METHOD_NAMES) {
        const b = el("button", { type: "button", textContent: name, role: "radio" });
        b.dataset.m = id;
        b.onclick = async () => {
          if (wifiState.method === id) return;
          try { wifiState.method = await wifiApi.setMethod(id); } catch (e) { showError(e); }
          renderMethod();
        };
        seg.append(b);
      }
    }
    for (const b of seg.children) { const on = b.dataset.m === cur; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }
    $("wifiMethodNote").textContent = METHOD_NOTES[cur] || "";
  }

  // "Show code": a QR code with this computer's addresses, for Andromon Companion's Send › Scan code
  // when the phone doesn't find the computer by itself (networks that block discovery). It only
  // carries the addresses and the port; the phone still checks who answers there before sending.
  let wifiCodeOpen = false;
  function renderWifiCode() {
    const s = wifiState, btn = $("wifiCodeBtn"), box = $("wifiCode");
    const ips = s.running ? (s.addresses || []) : [];
    if (!ips.length) wifiCodeOpen = false;
    btn.disabled = !ips.length;
    btn.textContent = wifiCodeOpen ? "Hide code" : "Phone can't find this computer?";
    box.hidden = !wifiCodeOpen;
    if (!wifiCodeOpen) { box.replaceChildren(); return; }
    const text = `andromon://send?ip=${ips.join(",")}&port=${s.port || 53317}`;
    if (box.dataset.text === text && box.firstChild) return;
    box.dataset.text = text;
    const img = qrImage(text);
    img.alt = "Code with this computer's address";
    box.replaceChildren(img, el("ol", { className: "small" },
      el("li", {}, "On the phone, open ", el("b", { textContent: "Andromon Companion" }), " › ", el("b", { textContent: "Transfer" }), " › ", el("b", { textContent: "Send" }), "."),
      el("li", {}, "Tap ", el("b", { textContent: "Scan code" }), " and point the camera at this code."),
      el("li", {}, "This computer then appears in the phone's list of devices."),
      el("li", { className: "muted" }, `Or tap Enter address there and type ${ips.join(" or ")}`)));
  }

  function renderWifi() {
    const s = wifiState, on = s.running;
    const here = isMac ? "this Mac" : "this PC";
    $("wifiSwitch").set(on);
    $("wifiHero").classList.toggle("on", on);
    const n = s.devices.length;
    $("wifiBig").textContent = !on ? "Off" : n ? `${n} device${n > 1 ? "s" : ""} nearby` : "Ready";
    $("wifiStatus").textContent = !on
      ? `Turn on to send files to phones on the same Wi‑Fi, and to let them send files to ${here}.`
      : n ? "Send files to a device below, or send from the phone to this computer."
      : "Looking for phones on this Wi‑Fi. Phones can already send files here.";
    $("wifiFacts").hidden = !on;
    $("wifiAlias").textContent = s.alias || "";
    $("wifiAliasStep").textContent = on && s.alias ? `“${s.alias}”` : here;
    $("wifiAddr").textContent = (s.addresses || []).join(", ") || "Not on a network";
    const pc = on ? s.link?.pc : null;
    $("wifiLinkStat").hidden = !pc;
    if (pc) {
      $("wifiLink").replaceChildren(
        el("div", { textContent: describeLink(pc).replace(/^Wi‑Fi · /, "") }),
        slowLink(pc) ? el("span", { className: "chip warn", textContent: pc.band === "2.4 GHz" ? "2.4 GHz is slow: use 5 GHz or Direct link" : "Slow Wi‑Fi link" }) : "");
    }
    $("wifiScan").disabled = !on;
    $("wifiSendHint").textContent = !on ? "Turn on Wi‑Fi transfer first." : n ? "Click Send files… or drop files on a device." : "";
    $("wifiFolder").textContent = s.saveDir || "";
    renderWifiCode();
    renderMethod();
    const box = $("wifiDevices");
    wifiRadar?.update(s);
    wifiSendBtns.clear();
    if (!on) { box.replaceChildren(emptyBox("Turn on Wi‑Fi transfer (top of the page) to find nearby phones.")); return; }
    if (!n) {
      box.replaceChildren(el("ol", { className: "steps wifi-empty" },
        el("li", {}, "Put the phone on the same Wi‑Fi as ", here, "."),
        el("li", {}, "On the phone, open ", el("b", { textContent: "Andromon Companion" }), " › ", el("b", { textContent: "Transfer" }), " › ", el("b", { textContent: "Receive" }), " and tap ", el("b", { textContent: "Turn on receiving" }), ". (Or open LocalSend.)"),
        el("li", {}, "The phone shows up here within a few seconds.")));
      return;
    }
    box.replaceChildren(...s.devices.map((d) => {
      const send = el("button", { className: "btn sm primary", textContent: "Send files…", type: "button" });
      send.onclick = () => wifiSend(d, send, null);
      wifiSendBtns.set(d.fingerprint, send);
      const link = s.link?.devices?.[d.fingerprint];
      const est = link?.estimateMBps;
      const chips = [];
      if (d.companion) chips.push(el("span", { className: "chip", textContent: d.companion.directLink ? "Companion · Direct link ready" : "Companion" }));
      else chips.push(el("span", { className: "chip", textContent: "LocalSend · Same Wi‑Fi only" }));
      if (est != null) chips.push(el("span", { className: est < 6 ? "chip warn" : "chip", textContent: `≈ ${est < 10 ? est.toFixed(1) : Math.round(est)} MB/s over Wi‑Fi${est < 6 && d.companion?.directLink ? " · Direct link will be faster" : ""}` }));
      const row = el("div", { className: "ctl wifi-dev" },
        el("div", {},
          el("div", { textContent: `${d.deviceType === "mobile" ? "📱" : d.deviceType === "desktop" ? "💻" : "🖧"} ${d.alias}` }),
          el("div", { className: "sub", textContent: [d.deviceModel, d.ip, link?.phone ? `phone: ${describeLink({ kind: "wifi", ...link.phone })}` : "", d.protocol === "http" ? "encryption off (unsupported)" : ""].filter(Boolean).join(" · ") }),
          el("div", { style: "display:flex;gap:6px;flex-wrap:wrap;margin-top:4px" }, ...chips)),
        send);
      // Drop files on a device to send them.
      row.addEventListener("dragover", (e) => { e.preventDefault(); row.classList.add("over"); });
      row.addEventListener("dragleave", () => row.classList.remove("over"));
      row.addEventListener("drop", (e) => {
        e.preventDefault(); row.classList.remove("over");
        if (e.dataTransfer.files.length) wifiSend(d, send, e.dataTransfer.files);
      });
      return row;
    }));
  }

  async function wifiSend(d, btn, files) {
    clearError();
    busy(btn, true, "Waiting…");
    let sent = false;
    wifiSendingTo = d.fingerprint;
    try {
      const m = wifiState.method;
      const r = files ? await wifiApi.sendFiles(d.fingerprint, files, m) : await wifiApi.pickAndSend(d.fingerprint, m);
      if (r) toast(r.sent ? `Sent ${r.sent} file${r.sent > 1 ? "s" : ""} to ${d.alias}${r.via ? ` via ${r.via}` : ""}` : `${d.alias} already had those files`);
      sent = !!r?.sent;
      refreshWifiLink();
    } catch (e) {
      showError(e);
    } finally {
      busy(btn, false);
      $("wifiProgress").hidden = true;
      wifiRadar?.end(d.fingerprint, sent);
      wifiSendingTo = null;
    }
  }

  function wifiIncoming(ev) {
    const box = $("wifiIncoming");
    if (!ev) { box.hidden = true; wifiState.incoming = null; return; }
    wifiState.incoming = ev;
    const list = el("ul", { className: "small" });
    for (const f of ev.files.slice(0, 8)) list.append(el("li", { textContent: `${f.name} (${fmtSize(f.size)})` }));
    if (ev.files.length > 8) list.append(el("li", { className: "muted", textContent: `and ${ev.files.length - 8} more` }));
    const answer = (accept) => { wifiApi.respond(ev.requestId, accept).catch(showError); wifiIncoming(null); };
    const yes = el("button", { className: "btn primary", textContent: "Accept", type: "button" }); yes.onclick = () => answer(true);
    const no = el("button", { className: "btn", textContent: "Decline", type: "button" }); no.onclick = () => answer(false);
    box.replaceChildren(
      el("h2", { textContent: `${ev.from.alias} wants to send ${ev.files.length} file${ev.files.length > 1 ? "s" : ""} (${fmtSize(ev.totalSize)})` }),
      el("div", { className: "muted small", textContent: [ev.from.deviceModel, ev.from.ip].filter(Boolean).join(" · ") + " · via Wi‑Fi (LocalSend)" }),
      list,
      el("div", { className: "toolbar", style: "margin:0" }, yes, no, el("span", { className: "muted small", textContent: "Declines automatically after 60 seconds." })),
    );
    box.hidden = false;
  }

  let speed = { at: 0, bytes: 0, rate: 0, dir: null };
  function wifiProgress(ev) {
    const box = $("wifiProgress");
    const frac = ev.total ? ev.received / ev.total : 0;
    // Speed: smoothed over the progress events (they come every ~200 ms).
    const now = performance.now();
    if (speed.dir !== ev.dir || ev.received < speed.bytes) speed = { at: now, bytes: ev.received, rate: 0, dir: ev.dir };
    else if (now - speed.at > 700) {
      const r = ((ev.received - speed.bytes) * 1000) / (now - speed.at);
      speed = { at: now, bytes: ev.received, rate: speed.rate ? speed.rate * 0.6 + r * 0.4 : r, dir: ev.dir };
    }
    // The same on the radar: dots flowing between the two, and the ring round the device filling up.
    const radarFp = ev.dir === "in" ? wifiDeviceOf(ev.from)?.fingerprint : wifiSendingTo;
    if (radarFp) wifiRadar?.progress(radarFp, ev.dir, {
      frac, waiting: ev.dir === "out" && (!!ev.waiting || !!ev.stage),
      text: ev.dir === "in" ? `Receiving from ${ev.from?.alias || "device"} · ${Math.round(frac * 100)}%` : ev.waiting || ev.stage ? `Waiting for ${ev.to}…` : `Sending to ${ev.to} · ${Math.round(frac * 100)}%`,
    });
    const cancel = el("button", { className: "btn sm", textContent: "Cancel", type: "button" });
    cancel.onclick = () => wifiApi.cancelSend().catch(() => {});
    if (ev.dir === "out" && ev.stage) {
      const msg = {
        joining: `Joining ${ev.to}'s Direct link “${ev.ssid}”${ev.band ? ` (${ev.band})` : ""}… this computer leaves your Wi‑Fi for a moment.`,
        connecting: `Connecting to ${ev.to} over Direct link…`,
        restoring: "Reconnecting to your Wi‑Fi…",
        manual: `Couldn't switch Wi‑Fi automatically${ev.reason ? ` (${ev.reason})` : ""}. Join this network from the Wi‑Fi menu, and the transfer starts by itself:`,
      }[ev.stage] || "";
      const parts = [el("div", { className: "toolbar", style: "margin:0;justify-content:space-between" }, el("span", { textContent: msg }), ev.stage !== "restoring" ? cancel : "")];
      if (ev.stage === "manual") {
        const copy = (text) => { navigator.clipboard.writeText(text).then(() => toast("Copied"), () => {}); };
        const b1 = el("button", { className: "btn sm", textContent: "Copy", type: "button" }); b1.onclick = () => copy(ev.ssid);
        const b2 = el("button", { className: "btn sm", textContent: "Copy", type: "button" }); b2.onclick = () => copy(ev.passphrase);
        parts.push(el("div", { className: "toolbar", style: "margin:8px 0 0" }, el("span", { className: "muted small", textContent: "Network" }), el("b", { className: "mono", textContent: ev.ssid }), b1));
        parts.push(el("div", { className: "toolbar", style: "margin:4px 0 0" }, el("span", { className: "muted small", textContent: "Password" }), el("b", { className: "mono", textContent: ev.passphrase }), b2));
        parts.push(el("div", { className: "muted small", textContent: "Waiting up to 2 minutes. If you don't join, the files are sent over your Wi‑Fi instead." }));
      }
      box.replaceChildren(...parts);
      box.hidden = false;
      return;
    }
    const what = ev.dir === "in" ? `Receiving from ${ev.from?.alias || "device"}`
      : ev.waiting ? `Waiting for ${ev.to} to accept…${ev.direct ? " (Direct link: accept in Andromon Companion on the phone)" : ""}`
      : `Sending to ${ev.to}${ev.via ? ` via ${ev.via}` : ""}`;
    const bar = el("div", { className: "bar" }, el("i")); bar.firstChild.style.width = Math.round(frac * 100) + "%";
    box.replaceChildren(
      el("div", { className: "toolbar", style: "margin:0;justify-content:space-between" },
        el("span", { textContent: `${what} · ${fmtSize(ev.received)} of ${fmtSize(ev.total)}${ev.fileCount > 1 ? ` · ${ev.filesDone ?? "…"}/${ev.fileCount} files` : ""}${!ev.waiting && speed.rate > 0 ? ` · ${fmtSize(speed.rate)}/s` : ""}` }),
        ev.dir === "out" ? cancel : ""),
      bar);
    box.hidden = false;
  }

  if (wifiApi) {
    $("wifiSwitch").replaceWith(Object.assign(makeSwitch(false, async (on) => {
      Object.assign(wifiState, on ? await wifiApi.start() : await wifiApi.stop());
      if (!on) { wifiState.devices = []; wifiState.link = null; wifiIncoming(null); $("wifiProgress").hidden = true; }
      renderWifi();
      if (on) refreshWifiLink();
      return wifiState.running;
    }), { id: "wifiSwitch" }));
    $("wifiScan").addEventListener("click", () => { wifiApi.scan().catch(showError); toast("Looking for devices…"); setTimeout(refreshWifiLink, 3000); });
    $("wifiOpen").addEventListener("click", () => wifiApi.openFolder().catch(showError));
    $("wifiChoose").addEventListener("click", async () => {
      try { Object.assign(wifiState, await wifiApi.chooseFolder()); renderWifi(); } catch (e) { showError(e); }
    });
    $("wifiCodeBtn").addEventListener("click", () => { wifiCodeOpen = !wifiCodeOpen; renderWifiCode(); });
    wifiApi.onEvent((ev) => {
      switch (ev.type) {
        case "devices": {
          const known = new Set(wifiState.devices.map((d) => d.fingerprint));
          wifiState.devices = ev.devices;
          if (ctx.current() === "wifi") { renderWifi(); if (ev.devices.some((d) => !known.has(d.fingerprint))) setTimeout(refreshWifiLink, 500); }
          break;
        }
        case "incoming": wifiIncoming(ev); toast(`${ev.from.alias} wants to send you files`); break;
        case "incoming-expired": if (wifiState.incoming?.requestId === ev.requestId) wifiIncoming(null); break;
        case "progress": wifiProgress(ev); break;
        case "done":
          $("wifiProgress").hidden = true;
          wifiRadar?.end(wifiDeviceOf(ev.from)?.fingerprint, true);
          toast(`Received ${ev.files.length} file${ev.files.length > 1 ? "s" : ""} from ${ev.from.alias} (in ${ev.saveDir})`);
          break;
        case "cancelled":
          $("wifiProgress").hidden = true;
          if (ev.dir === "in") wifiRadar?.end(null, false);
          toast(`${ev.message}${ev.files?.length ? ` · ${ev.files.length} file(s) were saved` : ""}`);
          break;
        case "warning": toast(ev.message); break;
      }
    });
  } else {
    $("wifiSwitch").replaceWith(Object.assign(makeSwitch(false, async () => false), { id: "wifiSwitch", disabled: true }));
  }
  return { loadWifi, METHOD_NAMES, METHOD_NOTES };
}
