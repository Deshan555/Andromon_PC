import { Adb, AdbDaemonTransport, AdbServerTransport, LinuxFileType, AdbPacket, AdbPacketSerializeStream } from "@yume-chan/adb";
import { openViaAdbServer } from "./adbserver.js";
// Every service name (shell:…, sync:, localabstract:…) is sent with a closing NUL, as the adb tool does.
// Tango leaves it off for newer phones, but some phones' adbd read the name as a C string over Wi‑Fi:
// it then runs into leftover bytes of earlier packets, and about half the requests fail ("Socket open
// failed", the companion seemingly not running). Phones that don't need the NUL strip it.
const ADB_OPTIONS = { appendNullToServiceString: true };
import { StructDeserializeStream, pipeFrom, Consumable } from "@yume-chan/stream-extra";
import { AdbDaemonWebUsbDeviceManager, AdbDaemonWebUsbDevice } from "@yume-chan/adb-daemon-webusb";
import AdbWebCredentialStore from "@yume-chan/adb-credential-web";
import { openPackageFiles, selectSplits, SENSITIVE_PERMISSIONS } from "./apk.js";
import { initAutotest } from "./autotest.js";
import { initDevtools, initAppTesting } from "./devtools.js";
import { initLinks } from "./links.js";
import { initSettings } from "./settings.js";
import { initPrivacyBlur } from "./privacyblur.js";
import { setKnownPii, personalName } from "./pii.js";
import { initDownloads } from "./downloads.js";
import { initDropdowns } from "./dropdown.js";
import { initFiles } from "./files.js";
import { icon } from "./fileicons.js";
import { initScreenshot, shotPrefs } from "./screenshot.js";
import { initShell, shellPrefs } from "./shell.js";
import { initKnowledge } from "./knowledge.js";
import { initShizuku } from "./shizuku.js";
import { initWifiTransfer } from "./wifitransfer.js";
import { initMirror } from "./mirror.js";
import { createLivePreview } from "./livepreview.js";
import { initMedia } from "./media.js";
import { initRevanced } from "./revanced.js";
import { initFdroid } from "./fdroid.js";
import { initRecovery } from "./recovery.js";
import { initPeople } from "./people.js";
import { initCalendar } from "./calendar.js";
import { initBackup } from "./backup.js";
import { createProgress, countBytes } from "./progress.js";
import { initStorageMap } from "./storagemap.js";
import { initBattery } from "./battery.js";
import { initMemory } from "./memory.js";
import { initFolderSync } from "./foldersync.js";
import { initClipSync } from "./clipsync.js";
import { initAutomations } from "./automations.js";
import { initControls } from "./controls.js";
import { openPhotoEditor } from "./photoedit.js";
import { attach as eqAttach, eq as eqState } from "./equalizer.js";
import { tipFor } from "./iconbtn.js";
import { initSearch } from "./search.js";
import { confirmDialog } from "./confirm.js";
import { initWallpapers } from "./wallpapers.js";
import { initMcp } from "./mcp.js";
import { ai } from "./ai.js";
import { initRepair } from "./repair.js";
import { initFeedback } from "./feedback.js";
import { versionLabel } from "./version.js";
import { $, el, emptyBox, makeSwitch, qrImage, toast, isUsbTransferError, showError, clearError, fmtSize, shQuote, spinner, track, readAll, download, saveStream, busy, loadingBox, loadingRow, armedClick, nThings, stamp, digits, fmtDate } from "./core.js";
import pkg from "../package.json";
import { toCsv, toVcard, parseVcf, buildSmsXml, parseSmsXml, buildCallsCsv, parseCallsFile, threadPeople, mmsPeople, attachmentName, base64ToBytes, makeContactMatcher } from "./pdata.js";


let adb = null;
let autotest = null; // Test automation tab (./autotest.js), set up at the end of this file
let devtools = null; // Developer tab (./devtools.js), set up at the end of this file
let apptesting = null; // App testing tab (./devtools.js › initAppTesting, ./qa/*.js)
let people = null; // Contacts: photos, edit, delete, duplicates (./people.js), set up at the end of this file
let calendarTab = null; // Calendar tab (./calendar.js)
let backup = null; // Phone backup, restore and the automatic photo copy (./backup.js)
let revancedTab = null; // ReVanced page: patch an app on this computer (./revanced.js)
let recoveryTab = null; // SD card recovery page (./recovery.js)
let storageTab = null; // Storage map page (./storagemap.js)
let batteryTab = null; // Battery health page (./battery.js)
let memoryTab = null; // Memory page (./memory.js)
let folderSync = null; // Folder sync page, and the pairs that sync when a phone connects (./foldersync.js)
let wallpapersTab = null; // Wallpapers & tones page (./wallpapers.js)
let automations = null; // Automations page: rules that run when a phone connects, the battery is full… (./automations.js)
let repairTab = null; // Repair page: jobs, reports and tests for repair shops (./repair.js)
let fdroidTab = null; // F-Droid page: free apps from F-Droid's catalogue (./fdroid.js)
let shizukuCard = null; // The Shizuku page (./shizuku.js), set up at the end of this file
let downloads = null; // the download manager (./downloads.js), set up at the end of this file
let wifiTransfer = null; // Wi‑Fi transfer page (./wifitransfer.js)
let mirrorTab = null; // Screen mirror page (./mirror.js)
let mediaTab = null; // Photos and Music pages (./media.js)
let links = null; // Phone links on the Overview and the Call buttons (./links.js), set up at the end of this file
const credentialStore = new AdbWebCredentialStore("Andromon");

// ---------- helpers (the rest are in ./core.js) ----------
const sh = (cmd) => track(() => adb.subprocess.noneProtocol.spawnWaitText(cmd));
function shBytes(cmd) { return track(() => adb.subprocess.noneProtocol.spawnWait(cmd)); }

function withSync(fn) {
  return track(async () => {
    const sync = await adb.sync();
    try { return await fn(sync); } finally { await sync.dispose(); }
  });
}
// Options live in Settings; a page that shows their state links there with this button.
const settingsLink = (page, text = "Change in Settings") => {
  const b = el("button", { className: "btn sm", type: "button", textContent: text });
  b.onclick = () => show(`settings/${page}`);
  return b;
};

// ---------- Repair desk (./repair.js) ----------
// Hidden in this build: its sidebar entry is removed and the page can't be opened. Set to true to bring it back.
const REPAIR_ENABLED = false;
if (!REPAIR_ENABLED) document.querySelector('.ngroup[data-group="repair"]')?.remove();

// ---------- technician mode (Repair): the customer's personal pages are hidden ----------
const PRIVATE_VIEWS = new Set(["messages", "contacts", "calls", "calendar", "notifs", "photos", "music", "files", "storage", "sync", "backup"]);
const PRIVACY_KEY = "andromon.repair.privacy";
const privacyOn = () => { if (!REPAIR_ENABLED) return false; try { return localStorage.getItem(PRIVACY_KEY) === "1"; } catch { return false; } };
function setPrivacy(on) {
  try { localStorage.setItem(PRIVACY_KEY, on ? "1" : "0"); } catch {}
  document.querySelector(".app").classList.toggle("privacy", !!on);
  if (on && PRIVATE_VIEWS.has(current)) show("repair");
  return !!on;
}

// ---------- navigation ----------
let current = "overview";
const loaders = { overview: loadOverview, backup: () => backup?.renderCard(), shizuku: () => Promise.all([shizukuCard?.render(), renderRamCard()]), apps: loadApps, controls: loadControls, debloat: () => loadDebloat(), revanced: () => revancedTab.load(),
  messages: () => loadMessages(), contacts: () => loadContacts(), calls: () => loadCalls(), files: () => filesTab.load(), storage: () => storageTab.load(), sync: () => folderSync.load(), battery: () => batteryTab.load(), memory: () => memoryTab.load(), photos: () => loadPhotos(), music: () => loadMusic(), wallpapers: () => wallpapersTab.load(), notifs: () => loadNotifs(), calendar: () => calendarTab.load(), mirror: () => {}, tests: () => autotest.load(), dev: () => devtools.load(), qa: () => apptesting.load(), screen: () => {}, shell: () => $("shellCmd").focus() };
// Views that work without a phone on USB.
const offlineViews = { repair: () => repairTab.load(), wifi: () => wifiTransfer?.loadWifi(), settings: () => settingsUi?.load(), automations: () => automations?.load(), fdroid: () => fdroidTab.load(), recovery: () => recoveryTab.load() };
let settingsUi = null;
// The sidebar's tools are in groups. A group folds when its heading is clicked; which ones are folded is remembered.
const NAV_FOLD_KEY = "andromon.navClosed";
function setNavGroup(g, open) {
  g.classList.toggle("closed", !open);
  g.querySelector(".nhead").setAttribute("aria-expanded", String(open));
}
// Developer mode (Settings › Appearance) shows the Developer group: test automation, app testing,
// developer tools and the shell. Off for new installs, so the sidebar starts with what most people use;
// on for anyone who had already unfolded that group, so nobody loses tools they use. Decided once, then kept.
const DEV_MODE_KEY = "andromon.devMode";
const DEV_VIEWS = new Set(["tests", "qa", "dev", "shell"]);
{
  try {
    if (localStorage.getItem(DEV_MODE_KEY) === null) {
      const folded = JSON.parse(localStorage.getItem(NAV_FOLD_KEY));
      localStorage.setItem(DEV_MODE_KEY, Array.isArray(folded) && !folded.includes("dev") ? "1" : "0");
    }
  } catch {}
  // Folded at first: the Developer group, and More tools (the extras; see renderer/index.html).
  let closed = ["dev", "more"];
  try { const v = JSON.parse(localStorage.getItem(NAV_FOLD_KEY)); if (Array.isArray(v)) closed = v; } catch {}
  for (const g of $("nav").querySelectorAll(".ngroup")) setNavGroup(g, !closed.includes(g.dataset.group));
}
const devModeOn = () => { try { return localStorage.getItem(DEV_MODE_KEY) === "1"; } catch { return false; } };
function applyDevMode() {
  const g = document.querySelector('.ngroup[data-group="dev"]');
  if (g) g.hidden = !devModeOn();
}
applyDevMode();
function setDevMode(on) {
  try { localStorage.setItem(DEV_MODE_KEY, on ? "1" : "0"); } catch {}
  applyDevMode();
  if (on) setNavGroup(document.querySelector('.ngroup[data-group="dev"]'), true); // just turned on: show what it added
  else if (DEV_VIEWS.has(current)) show("overview");
  return !!on;
}
$("nav").addEventListener("click", (e) => {
  const head = e.target.closest(".nhead");
  if (head) {
    const g = head.parentElement; setNavGroup(g, g.classList.contains("closed"));
    try { localStorage.setItem(NAV_FOLD_KEY, JSON.stringify([...$("nav").querySelectorAll(".ngroup.closed")].map((x) => x.dataset.group))); } catch {}
    return;
  }
  const b = e.target.closest("button[data-view]"); if (!b || b.disabled) return;
  show(b.dataset.view);
});
// Big light headings with an italic part, like the companion app's screens.
const HEADINGS = {
  overview: ["Your phone, ", "at a glance"], apps: ["Your ", "apps"], messages: ["Your ", "messages"], contacts: ["Your ", "people"],
  calls: ["Call ", "history"], notifs: ["Phone ", "notifications"], controls: ["Quick ", "controls"], debloat: ["Clean up ", "extra apps"], revanced: ["Patch apps with ", "ReVanced"], fdroid: ["Free apps from ", "F-Droid"], files: ["Your ", "files"],
  photos: ["Photos ", "& videos"], music: ["Your ", "music"], mirror: ["Your screen, ", "on your desk"], tests: ["Test ", "automation"], screen: ["Take a ", "screenshot"], dev: ["Developer ", "tools"], qa: ["App ", "testing"],
  shell: ["ADB ", "shell"], backup: ["Backup ", "& restore"], shizuku: ["Shizuku ", "on this phone"], wifi: ["Wi‑Fi ", "transfer"], storage: ["What fills ", "your phone"], repair: ["Repair ", "desk"], sync: ["Folder ", "sync"], battery: ["Battery ", "health"], memory: ["Phone ", "memory"], recovery: ["SD card ", "recovery"], settings: ["Settings", ""], calendar: ["Your ", "calendar"], automations: ["Automations", ""], wallpapers: ["Wallpapers ", "& tones"],
};
function setTitle(view) {
  const [plain, italic] = view === "overview" && !adb ? ["Connect ", "your phone"] : HEADINGS[view] || [view, ""];
  $("title").classList.remove("set-sub"); // Settings pages put a back button in the title (./settings.js)
  $("title").replaceChildren(plain, el("i", { textContent: italic }));
  document.title = `${$("nav").querySelector(`[data-view="${view}"]`).textContent} · Andromon`;
}
function show(view) {
  // "settings/mirror" opens Settings on that category's page (see ./settings.js).
  if (view.startsWith("settings/")) { settingsUi?.open(view.slice(9)); view = "settings"; }
  if (view === "repair" && !REPAIR_ENABLED) view = "overview";
  if (privacyOn() && PRIVATE_VIEWS.has(view)) { toast("Technician mode is on: the customer's personal pages are hidden. Switch it off on the Repair page."); return; }
  repairTab?.onShow(view);
  memoryTab?.onShow(view);
  if (view !== "apps") dropPendingInstall();
  if (view !== "mirror" && view !== "tests" && mirrorTab.active()) stopMirror("Mirroring stopped");
  if (view !== "overview") livePreview.stop();
  autotest?.onShow(view);
  devtools?.onShow(view);
  apptesting?.onShow(view);
  if (view !== "photos") closeViewer();
  // Photos and Music are drawn afresh each time they open; their tiles (thousands of pictures after
  // scrolling a big gallery) aren't kept in the background.
  if (current !== view && (current === "photos" || current === "music")) {
    $(current === "photos" ? "phGrid" : "muBody").replaceChildren();
    thumbObserver.disconnect();
  }
  current = view;
  for (const b of $("nav").querySelectorAll("button[data-view]")) {
    b.classList.toggle("active", b.dataset.view === view);
    // Opened from somewhere else (an Overview card, a pop-up): unfold its group so the open tool is visible.
    if (b.dataset.view === view && b.closest(".ngroup.closed")) setNavGroup(b.closest(".ngroup"), true);
  }
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== view;
  document.querySelector(".app").dataset.view = view;
  setTitle(view);
  clearError();
  if (offlineViews[view]) Promise.resolve(offlineViews[view]()).catch(showError);
  else if (adb) Promise.resolve(loaders[view]()).catch(showError);
}

// ---------- connection ----------
if (!AdbDaemonWebUsbDeviceManager.BROWSER) {
  $("connectBtn").disabled = true;
  showError("WebUSB is not available here. Use the Andromon desktop app, or open this page in desktop Chrome/Edge from http://localhost.");
}

// ---------- running as a web page (npm run web): what to install first, and how to set up ----------
// The desktop app brings everything with it. In a browser a few things have to be in place first,
// and they differ per system, so the welcome card spells them out for the computer this runs on.
if (!globalThis.andromon) {
  const ua = navigator.userAgent;
  const os = /Windows/i.test(ua) ? "win" : /Mac OS X|Macintosh/i.test(ua) ? "mac" : /CrOS/i.test(ua) ? "cros" : /Linux/i.test(ua) ? "linux" : "other";
  const a = (text, href) => el("a", { textContent: text, href, target: "_blank", rel: "noopener noreferrer" });
  const li = (...kids) => el("li", {}, ...kids);
  const code = (t) => el("code", { textContent: t });
  const b = (t) => el("b", { textContent: t });
  const first = [
    li(b("Google Chrome or Microsoft Edge"), " on this computer. Firefox and Safari can't reach a phone over USB.",
      AdbDaemonWebUsbDeviceManager.BROWSER ? " This browser is fine." : " This browser can't, so open the page in one of those."),
  ];
  if (os === "win") first.push(li(b("The phone's USB driver. "), "Windows only lets the browser use the phone once its driver is installed. Get it from the phone's maker (Samsung, Xiaomi, Motorola…) or use Google's: ",
    a("USB drivers for Android phones", "https://developer.android.com/studio/run/oem-usb"), "."));
  else if (os === "linux") first.push(li(b("Permission to use the phone over USB. "), "On Debian or Ubuntu run ", code("sudo apt install android-sdk-platform-tools-common"),
    " (other systems: the ", code("android-udev"), " package), then unplug the phone and plug it in again. ",
    a("More about this", "https://developer.android.com/studio/run/device#setting-up"), "."));
  else if (os === "mac" || os === "cros") first.push(li(b("Nothing else. "), os === "mac" ? "A Mac needs no driver for Android phones." : "A Chromebook needs no driver for Android phones."));
  first.push(
    li(b("No other program holding the phone. "), "If Android Studio, the Android SDK tools or scrcpy are installed, close them and run ", code("adb kill-server"),
      " in a terminal. Only one program at a time can use the phone's USB connection."),
    li(b("Nothing to install on the phone by hand. "), "The first time a tool needs it, Andromon puts its small helper app, Andromon Companion, on the phone and tells you."));
  const setup = [
    li("On the phone open ", b("Settings › About phone"), " and tap ", b("Build number"), " 7 times. This shows the developer options."),
    li("Open ", b("Settings › System › Developer options"), " and turn on ", b("USB debugging"), ". On Xiaomi phones also turn on ", b("Install via USB"), "."),
    li("Plug the phone into this computer with a USB cable that carries data (some cables only charge). If the phone asks what the cable is for, pick ", b("File transfer"), "."),
    li("Click ", b("Connect phone"), " (the plug button at the top right), pick your phone in the list and click ", b("Connect"), "."),
    li("On the phone, tick ", b("Always allow from this computer"), " and tap ", b("Allow"), ". The Overview opens when it is connected."),
  ];
  $("intro").replaceChildren(
    el("h2", { textContent: "Set up Andromon in your browser" }),
    el("div", { className: "muted", textContent: "This page talks to the phone directly over USB. Two short lists get you there: what this computer needs first, then how to connect." }),
    el("h3", { style: "margin:18px 0 0", textContent: "1. Install first" }),
    el("ol", { className: "steps" }, ...first),
    el("h3", { style: "margin:18px 0 0", textContent: "2. Set up and connect" }),
    el("ol", { className: "steps" }, ...setup),
    el("p", { className: "muted", style: "margin-bottom:0", textContent: "Connecting over Wi‑Fi, Wi‑Fi file transfer, F-Droid, ReVanced, backups and SD card recovery need the Andromon desktop app; everything else works here." }));
}

// The header's Connect phone button is an icon: while it works, a spinner takes the icon's place and
// what it is doing ("Connecting…") goes in its tooltip and its name for screen readers.
const connectBtnUi = (() => {
  const btn = $("connectBtn"), icon = [...btn.childNodes], title = btn.title, name = btn.getAttribute("aria-label");
  const say = (text) => { btn.title = text; btn.setAttribute("aria-label", text); };
  return {
    start(text) { btn.replaceChildren(spinner()); btn.disabled = true; btn.setAttribute("aria-busy", "true"); say(text); },
    set textContent(text) { say(text); }, // connectUsb reports its steps this way
    stop() { if (!btn.hasAttribute("aria-busy")) return; btn.replaceChildren(...icon); btn.disabled = false; btn.removeAttribute("aria-busy"); btn.title = title; btn.setAttribute("aria-label", name); },
  };
})();
$("connectBtn").addEventListener("click", async () => {
  clearError();
  try {
    const device = await AdbDaemonWebUsbDeviceManager.BROWSER.requestDevice();
    if (!device) return; // picker cancelled
    if (usbConnecting) return toast("Already connecting to a phone…");
    usbHeldBack.delete(device.serial); // asked for by hand: plugging it in again connects it again too
    connectBtnUi.start("Connecting…");
    usbConnecting = true;
    const transport = await openUsbPhone(device, connectBtnUi, { ask: true });
    startSession(transport, (transport instanceof AdbServerTransport ? "Connected through Android Studio's adb to " : "Connected to ") + device.serial);
  } catch (e) {
    showError(e);
  } finally {
    usbConnecting = false;
    connectBtnUi.stop();
  }
});
// Opens a USB phone and signs in to it (the phone may ask "Allow USB debugging?"). Returns the transport.
// When another program's adb server holds the phone, the transport goes through that server (see connectUsb).
// `release`: stop the other program instead (Settings › Phone link › Keep other programs off the phone).
// `ask`: the person clicked Connect, so they may be asked whether to close a program that can't share.
let usbConnecting = false; // a USB connect is under way (button, plug-in or reconnect): one at a time
async function openUsbPhone(device, btn, { release = takeoverWanted(), ask = false } = {}) {
  try {
    for (let attempt = 0; ; attempt++) {
      const link = await connectUsb(device, btn, release, { ask });
      if (link.shared) return link.shared;
      const connection = link.connection;
      $("authBox").hidden = false;
      try { return await AdbDaemonTransport.authenticate({ serial: device.serial, connection, credentialStore, ...ADB_OPTIONS }); }
      catch (e) {
        // A phone left half-way through an earlier session (a reloaded page, another program) often fails
        // the first read; opening the USB connection again clears it.
        if (attempt || !isUsbTransferError(e)) throw e;
        try { await device.raw.close(); } catch {}
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  } finally {
    $("authBox").hidden = true;
  }
}

// ---------- connecting by itself when a phone is plugged in ----------
// A phone plugged in (or already plugged in when the app opens) is connected without a click (Settings ›
// Phone link can turn that off). A phone another program's adb server already holds (Android Studio, the
// SDK tools) is shared with it. Only with "Keep other programs off the phone" on (off unless the person
// turned it on) does Andromon close adb in other programs instead, and keep closing it while connected.
const USB_AUTO_KEY = "andromon.usbAuto", TAKEOVER_KEY = "andromon.adbTakeover", LAST_USB_KEY = "andromon.lastUsb";
const flagOn = (k) => { try { return localStorage.getItem(k) !== "0"; } catch { return true; } };
const takeoverWanted = () => { try { return localStorage.getItem(TAKEOVER_KEY) === "1"; } catch { return false; } };
const setFlag = (k, on) => { try { localStorage.setItem(k, on ? "1" : "0"); } catch {} return !!on; };
const adbRelease = globalThis.andromon?.adb || null; // desktop app only
// The clipboard shared both ways while a phone is connected (./clipsync.js). Off until switched on.
const CLIP_KEY = "andromon.clipShare";
const clipSync = initClipSync({ getAdb: () => adb, toast, isOn: () => { try { return localStorage.getItem(CLIP_KEY) === "1"; } catch { return false; } } });
// Serials disconnected on purpose: not taken again until they are unplugged.
const usbHeldBack = new Set();
async function autoConnectUsb(raw = null) {
  const usb = AdbDaemonWebUsbDeviceManager.BROWSER;
  const rejoining = rejoin?.via === "usb";
  if (!usb || adb || usbConnecting || wadbUi.attempting || (!flagOn(USB_AUTO_KEY) && !rejoining)) return;
  let list = (await usb.getDevices().catch(() => []))
    .filter((d) => !d.raw.opened && !usbHeldBack.has(d.serial) && (!raw || d.raw === raw));
  if (rejoining && !flagOn(USB_AUTO_KEY)) list = list.filter((d) => d.serial === rejoin.serial);
  if (!list.length || adb || usbConnecting) return;
  let last = null; try { last = localStorage.getItem(LAST_USB_KEY); } catch {}
  const device = list.find((d) => d.serial === rejoin?.serial) || list.find((d) => d.serial === last) || list[0];
  usbConnecting = true;
  clearError();
  connectBtnUi.start("Connecting…");
  try {
    // A phone that another adb server holds is shared with it (or taken over, when that setting is on).
    const transport = await openUsbPhone(device, connectBtnUi);
    if (adb) { transport.close().catch(() => {}); return; }
    startSession(transport, `${transport instanceof AdbServerTransport ? "Connected through Android Studio's adb to" : "Connected to"} ${device.raw.productName || device.serial}`);
  } catch (e) {
    if (e instanceof AdbDaemonWebUsbDevice.DeviceBusyError || e?.busy)
      toast("Another program is using the phone. Click Connect phone to connect anyway.");
    else showError(e);
  } finally {
    usbConnecting = false;
    connectBtnUi.stop();
  }
}
if (navigator.usb) {
  navigator.usb.addEventListener("connect", (e) => { setTimeout(() => autoConnectUsb(e.device).catch(console.warn), 700); });
  navigator.usb.addEventListener("disconnect", (e) => { if (e.device?.serialNumber) usbHeldBack.delete(e.device.serialNumber); });
}
// While a phone is connected (USB or Wi‑Fi), the main process keeps closing other programs' adb.
let takeoverOn = false;
let sharedLink = false; // the phone in use goes through another program's adb server: never close that one
function syncTakeover() {
  clipSync.sync(); // the shared clipboard follows the connection the same way
  const want = !!adb && takeoverWanted() && !sharedLink;
  if (!adbRelease?.guard || want === takeoverOn) return;
  takeoverOn = want;
  adbRelease.guard(want, adb?.serial).then((r) => {
    if (want && r?.closed?.length) toast(`Closed ${r.closed.join(", ")} so only Andromon uses the phone`);
  }).catch(() => {});
}
let connectedVia = null; // "usb" | "wifi"
const phoneVia = new WeakMap(); // Adb -> "usb" | "wifi"

// ---------- several phones at once (Developer › Phones) ----------
// Opens one more USB phone next to the main one and returns its Adb (null if the picker was cancelled).
async function openExtraUsbPhone(btn) {
  const device = await AdbDaemonWebUsbDeviceManager.BROWSER.requestDevice();
  if (!device) return null;
  const link = await connectUsb(device, btn, takeoverWanted(), { ask: true });
  const transport = link.shared || await AdbDaemonTransport.authenticate({ serial: device.serial, connection: link.connection, credentialStore, ...ADB_OPTIONS });
  const a = new Adb(transport);
  phoneVia.set(a, "usb");
  addExtraPhone(a);
  return a;
}
// Phones open besides the main one (Developer › Phones), for Repair's Bench and Transfer.
const extraPhones = new Set();
function addExtraPhone(a) {
  if (!a || a === adb || extraPhones.has(a)) return;
  extraPhones.add(a);
  const gone = () => extraPhones.delete(a);
  a.disconnected.then(gone, gone);
}
const allPhones = () => [adb, ...extraPhones].filter(Boolean);
// Makes `next` (an open Adb) the phone the whole app works with. The previous one stays open and is returned.
async function swapMainPhone(next) {
  const prev = adb;
  if (prev === next) return null;
  if (prev) {
    stopCallAlerts();
    if (companionInfo) await Promise.race([companionCall("stop").catch(() => {}), wait(1500)]);
    if (devtools) await Promise.race([Promise.all([devtools.beforeDisconnect(), apptesting?.beforeDisconnect()]), wait(2500)]);
    resetSessionState();
  }
  extraPhones.delete(next);
  startSession(next, `Now using ${next.banner?.model || next.serial}`, phoneVia.get(next) || "usb");
  if (prev) addExtraPhone(prev);
  return prev;
}
// `transport` may also be an already open Adb (a phone made the main one in Developer › Phones).
function startSession(transport, message, via = "usb") {
  const a = adb = transport instanceof Adb ? transport : new Adb(transport);
  sharedLink = (transport instanceof Adb ? transport.transport : transport) instanceof AdbServerTransport;
  connectedVia = via; phoneVia.set(a, via);
  if (via === "usb") try { localStorage.setItem(LAST_USB_KEY, a.serial); } catch {}
  closingOnPurpose = false;
  if (rejoin) { rejoin.stopped = true; rejoin = null; } // connected (by hand or by the reconnect): nothing left to retry
  renderRejoin();
  // Only the phone in use ends the session; others open in Developer › Phones handle their own.
  const lost = () => { if (adb === a) onDisconnected(); };
  a.disconnected.then(lost, lost);
  setConnected(true);
  toast(message);
  syncTakeover();
  show(current);
  renderWadbIntro(); renderWadbSetup();
  startCallAlerts();
  removeLegacyCompanion().catch(() => {});
  devtools?.onConnected();
  links?.onConnected();
  backup?.onConnected();
  repairTab?.onConnected();
  folderSync?.onConnected().catch(console.warn);
  apptesting?.onConnected();
  automations?.onConnected();
}

// ---------- connect over Wi‑Fi (Wireless debugging; protocol work happens in ../wadb.js) ----------
const wadbApi = globalThis.andromon?.wadb || null;
let wadbUi = { services: [], phones: [], auto: false, qr: null, status: "", attempting: false, quietUntil: 0 };
const serialOf = (name) => String(name).replace(/^adb-/, "").replace(/-[^-]*$/, "");
const onlineService = (serial) => wadbUi.services.find((s) => s.kind === "connect" && serialOf(s.name) === serial);

// Wi‑Fi connections use the same key as USB, so a phone that already trusts this computer
// ("Always allow from this computer") accepts it over Wi‑Fi without pairing.
const wadbKeyReady = wadbApiReady();
async function wadbApiReady() {
  const api = globalThis.andromon?.wadb;
  if (!api) return;
  try {
    let key = null;
    for await (const k of credentialStore.iterateKeys()) { key = k; break; }
    if (!key) key = await credentialStore.generateKey();
    await api.setKey(key.buffer ?? key);
  } catch (e) { console.warn("wireless key", e); }
}

// ADB packets over the MessagePort the main process hands us (raw bytes; TLS is done there).
let killWifiLink = null; // drops the current Wi‑Fi link when it has stopped responding
function portConnection(port) {
  let controller, done = false;
  const finish = () => { done = true; port.onmessage = null; port.close(); };
  killWifiLink = () => {
    if (done) return;
    try { controller.error(new Error("The Wi‑Fi connection to the phone stopped responding")); } catch {}
    finish();
  };
  // Closing the port tells the main process to close the network link.
  const bytes = new ReadableStream({ start(c) { controller = c; }, cancel: finish });
  port.onmessage = (e) => {
    if (done) return;
    const d = e.data;
    if (d instanceof Uint8Array || d instanceof ArrayBuffer) controller.enqueue(new Uint8Array(d));
    else if (d && d.closed) {
      try { d.error ? controller.error(new Error(d.error)) : controller.close(); } catch {}
      finish();
    }
  };
  return {
    readable: bytes.pipeThrough(new StructDeserializeStream(AdbPacket)),
    writable: pipeFrom(new Consumable.WritableStream({ write(chunk) { port.postMessage(chunk); } }), new AdbPacketSerializeStream()),
  };
}
let portWaiter = null; // one connection attempt at a time
window.addEventListener("message", (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.source !== "andromon-wadb" || !e.ports[0]) return;
  const w = portWaiter; portWaiter = null;
  if (w) w({ port: e.ports[0], meta: e.data.meta }); else e.ports[0].close();
});

/** Opens a Wi‑Fi ADB connection and authenticates it. Returns the transport (caller owns it). */
async function wadbOpen(target, timeoutMs = 60_000) {
  await wadbKeyReady;
  let timer;
  const got = new Promise((resolve, reject) => {
    portWaiter = resolve;
    timer = setTimeout(() => { portWaiter = null; reject(new Error("The connection didn't open.")); }, 20_000);
  });
  try { await wadbApi.connect(target); } catch (e) { portWaiter = null; clearTimeout(timer); throw e; }
  const { port, meta } = await got.finally(() => clearTimeout(timer));
  // The timeout must be cancelled once the phone answers: firing later would close a working link.
  let authTimer;
  const transport = await Promise.race([
    AdbDaemonTransport.authenticate({ serial: meta.serial, connection: portConnection(port), credentialStore, ...ADB_OPTIONS }),
    new Promise((_, reject) => {
      authTimer = setTimeout(() => {
        killWifiLink?.(); port.close();
        reject(new Error("The phone didn't answer. If it shows an “Allow debugging?” prompt, tap Allow, then try again."));
      }, timeoutMs);
    }),
  ]).finally(() => clearTimeout(authTimer));
  return { transport, meta };
}

async function wadbConnect(target, btn) {
  clearError();
  if (adb || wadbUi.attempting) { if (adb) showError("Disconnect the current phone first."); return; }
  wadbUi.attempting = true;
  if (btn) busy(btn, true, "Connecting…");
  try {
    const { transport, meta } = await wadbOpen(target);
    closeWadb();
    lastWifiTarget = target?.serial ? { serial: String(target.serial) } : { host: meta.host, port: meta.port };
    startSession(transport, `Connected over Wi‑Fi to ${transport.banner.model || meta.host}`, "wifi");
  } catch (e) {
    showError(target?.serial && /refused|closed/i.test(e.message)
      ? new Error("The phone didn't accept this computer over Wi‑Fi. Connect it with the USB cable once and click “Use this phone without the cable”, or pair it with the QR code.")
      : e);
  } finally { wadbUi.attempting = false; if (btn?.isConnected) busy(btn, false); renderWadbIntro(); }
}

// ---- welcome screen: remembered phones that are on the network right now (+ auto-connect) ----
function renderWadbIntro() {
  const box = $("wadbIntro");
  if (!wadbApi || adb) { box.hidden = true; return; }
  const phones = wadbUi.phones.map((p) => ({ ...p, svc: onlineService(p.serial) }));
  box.hidden = !phones.length;
  if (!phones.length) return;
  box.replaceChildren(
    el("div", { className: "toolbar", style: "margin:0 0 6px;justify-content:space-between" },
      el("h2", { style: "margin:0", textContent: "Your phones over Wi‑Fi" })),
    ...phones.map((p) => {
      const go = el("button", { className: "btn sm primary", textContent: "Connect", type: "button" });
      go.onclick = () => wadbConnect({ serial: p.serial }, go);
      go.disabled = !p.svc || wadbUi.attempting;
      return el("div", { className: "wadb-row" },
        el("div", { className: "grow" },
          el("b", { textContent: p.model || p.serial }),
          el("span", { className: p.svc ? "chip" : "chip warn", style: "margin-left:8px", textContent: p.svc ? `on Wi‑Fi · ${p.svc.host}` : "not on the network" }),
          p.svc ? "" : el("div", { className: "sub", textContent: "On the phone: Andromon Companion › PC link › Turn on Wi‑Fi connection." })),
        go);
    }));
}
function maybeAutoConnect() {
  if (!wadbUi.auto || adb || wadbUi.attempting || Date.now() < wadbUi.quietUntil) return;
  const p = wadbUi.phones.find((x) => onlineService(x.serial));
  if (p) wadbConnect({ serial: p.serial });
}

// ---- one-time setup while on USB: "Use this phone without the cable" ----
function renderWadbSetup() {
  const box = $("wadbSetup");
  if (!wadbApi || connectedVia !== "usb") { box.hidden = true; return; }
  const status = el("div", { className: "sub", style: "margin-top:8px" });
  const btn = el("button", { className: "btn primary", textContent: "Use this phone without the cable", type: "button" });
  btn.onclick = async () => { busy(btn, true, "Setting up…"); clearError(); try { await setupWireless(status, box); } catch (e) { status.textContent = ""; showError(e); } finally { if (btn.isConnected) busy(btn, false); } };
  box.replaceChildren(
    el("div", { className: "toolbar", style: "margin:0;justify-content:space-between" },
      el("div", {}, el("b", { textContent: "Connect over Wi‑Fi next time" }),
        el("div", { className: "sub", textContent: "One click sets it up while the cable is in. After that, the phone connects over your Wi‑Fi (Android 11+)." })),
      btn),
    status);
  box.hidden = false;
}

// Listening sockets owned by adbd (it runs as the shell user, uid 2000), from /proc/net/tcp*.
async function adbdListeners() {
  const text = await sh("cat /proc/net/tcp6 /proc/net/tcp 2>/dev/null").catch(() => "");
  const tcpPort = Number((await sh("getprop service.adb.tcp.port").catch(() => "")).trim()) || 5555;
  const out = new Set();
  for (const m of text.matchAll(/^\s*\d+:\s+([0-9A-F]+):([0-9A-F]{4})\s+[0-9A-F]+:0000\s+0A\s+\S+\s+\S+\s+\S+\s+(\d+)/gm)) {
    const port = parseInt(m[2], 16);
    if (m[3] === "2000" && /^0+$/.test(m[1]) && port !== tcpPort) out.add(port);
  }
  return out;
}
/** The Wireless debugging port: from mDNS (also gives the address), the property, or adbd's new listener. */
async function findWirelessPort(serial, before) {
  const svc = onlineService(serial);
  if (svc) return { host: svc.host, port: svc.port };
  const prop = Number((await sh("getprop service.adb.tls.port")).trim()) || 0;
  if (prop) return { port: prop };
  if ((await sh("settings get global adb_wifi_enabled")).trim() !== "1") return null;
  const now = [...(await adbdListeners())];
  const fresh = now.filter((p) => !before.has(p));
  if (fresh.length === 1) return { port: fresh[0] };
  if (now.length === 1) return { port: now[0] };
  return null;
}

async function setupWireless(status, box) {
  const step = (t) => { status.textContent = t; };
  const sdk = Number((await sh("getprop ro.build.version.sdk")).trim());
  if (sdk < 30) throw new Error("This phone has Android 10 or older. Connecting over Wi‑Fi needs Android 11 or later, so keep using the cable.");
  const ip = (await sh("ip -4 -o addr show wlan0 2>/dev/null")).match(/inet (\d+\.\d+\.\d+\.\d+)/)?.[1];
  if (!ip) throw new Error("The phone isn't connected to Wi‑Fi. Connect it to the same Wi‑Fi as this computer, then try again.");
  step("Preparing Andromon Companion on the phone…");
  companionInfo = await ensureCompanion(step);
  // Lets the companion's PC link screen switch Wireless debugging on and off with one tap later.
  await sh(`pm grant ${COMPANION_PKG} android.permission.WRITE_SECURE_SETTINGS`).catch(() => {});
  const serial = (await sh("getprop ro.serialno")).trim() || adb.serial;
  step("Turning on the Wi‑Fi connection… If the phone asks “Allow wireless debugging on this network?”, tick “Always allow” and tap Allow.");
  const before = await adbdListeners();
  await sh("settings put global adb_wifi_enabled 1");
  let target = null;
  for (let i = 0; i < 90 && !target; i++) {
    await wait(1000);
    target = await findWirelessPort(serial, before);
  }
  if (!target) throw new Error("The phone didn't turn on the Wi‑Fi connection. When the phone asks “Allow wireless debugging on this network?”, tap Allow, then click the button again.");
  const port = target.port, host = target.host || ip;
  const model = [(await sh("getprop ro.product.manufacturer")).trim(), (await sh("getprop ro.product.model")).trim()].filter(Boolean).join(" ");
  step(`Checking the Wi‑Fi connection to ${host}…`);
  let ok = false, why = "";
  let used = host;
  for (const h of [...new Set([host, ip])]) {
    try {
      const { transport } = await wadbOpen({ host: h, port }, 20_000);
      ok = true; used = h;
      await transport.close();
      break;
    } catch (e) { why = e.message; }
  }
  if (ok) {
    const st = await wadbApi.remember({ serial, model, host: used, port });
    wadbUi.phones = st.phones;
    const sw = el("button", { className: "btn primary", textContent: "Switch to Wi‑Fi now", type: "button" });
    sw.onclick = async () => {
      busy(sw, true, "Switching…");
      closingOnPurpose = true;
      try { await adb?.close(); } catch {}
      onDisconnected();
      await wait(800);
      await wadbConnect({ serial }, null);
    };
    box.replaceChildren(
      el("b", { textContent: "✓ All set: this phone can connect over Wi‑Fi" }),
      el("ul", { className: "muted small" },
        el("li", { textContent: "You can unplug the cable." }),
        el("li", { textContent: "Next time: on the phone open Andromon Companion › PC link › Turn on Wi‑Fi connection. Andromon shows the phone on its welcome screen (or connects by itself if you tick “Connect automatically”)." }),
        el("li", { textContent: "Wireless debugging stays on until you turn it off there, or the phone restarts." })),
      el("div", { className: "toolbar", style: "margin:8px 0 0" }, sw));
    return;
  }
  // This phone wants a separate pairing (e.g. "Always allow" wasn't ticked for USB): one QR scan.
  console.warn("Wi‑Fi check failed:", why);
  box.replaceChildren(
    el("b", { textContent: "One more step: pair over Wi‑Fi" }),
    el("div", { className: "muted small", textContent: /reach/i.test(why)
      ? `This computer can't reach the phone at ${ip}. Make sure both are on the same Wi‑Fi (not a guest network), then try again.`
      : "This phone wants to confirm the computer once more. Click Pair, then on the phone tap Wireless debugging › Pair device with QR code and scan the code." }));
  if (!/reach/i.test(why)) {
    const pairBtn = el("button", { className: "btn primary", textContent: "Pair", type: "button" });
    pairBtn.onclick = () => openWadb().catch(showError);
    await sh("am start -a android.settings.APPLICATION_DEVELOPMENT_SETTINGS").catch(() => {});
    box.append(el("div", { className: "toolbar", style: "margin:8px 0 0" }, pairBtn));
  }
}

function closeWadb() {
  $("wadbBox").hidden = true;
  if (wadbUi.qr) wadbApi.cancelPair().catch(() => {});
  wadbUi.qr = null;
}

async function openWadb() {
  clearError();
  $("wadbBox").hidden = false;
  wadbUi.status = ""; wadbUi.qr = null; wadbUi.codeOpen = false;
  Object.assign(wadbUi, await wadbApi.browse(true));
  renderWadb();
  startQr();
}

async function startQr() {
  try {
    const qr = await wadbApi.qr();
    wadbUi.qr = qr; wadbUi.status = "Waiting for the phone to scan the code…";
    renderWadb();
  } catch (e) { wadbUi.status = e.message; renderWadb(); }
}

function renderWadb() {
  const card = $("wadbCard");
  const close = el("button", { className: "btn sm", textContent: "Close", type: "button" }); close.onclick = closeWadb;
  const online = new Map(wadbUi.services.filter((s) => s.kind === "connect").map((s) => [serialOf(s.name), s]));
  // Saved phones, plus phones with Wireless debugging on that aren't paired yet
  const rows = wadbUi.phones.map((p) => {
    const svc = online.get(p.serial);
    const go = el("button", { className: "btn sm primary", textContent: "Connect", type: "button" });
    go.onclick = () => wadbConnect({ serial: p.serial }, go);
    const forget = el("button", { className: "btn sm", textContent: "Forget", type: "button", title: "Remove from this list (to fully unpair, use Wireless debugging › Paired devices on the phone)" });
    forget.onclick = async () => { Object.assign(wadbUi, await wadbApi.forget(p.serial)); renderWadb(); renderWadbIntro(); };
    return el("div", { className: "wadb-row" },
      el("div", { className: "grow" },
        el("div", {}, el("b", { textContent: p.model || p.serial }), el("span", { className: svc ? "chip" : "chip warn", style: "margin-left:8px", textContent: svc ? `online · ${svc.host}` : "not seen on the network" })),
        el("div", { className: "sub", textContent: `Added ${fmtDate(p.addedAt || p.pairedAt, true)}` })),
      go, forget);
  });
  for (const [serial, svc] of online) {
    if (wadbUi.phones.some((p) => p.serial === serial)) continue;
    const go = el("button", { className: "btn sm", textContent: "Try connecting", type: "button", title: "Works if this phone already trusts this computer over USB" });
    go.onclick = () => wadbConnect({ host: svc.host, port: svc.port }, go);
    rows.push(el("div", { className: "wadb-row" },
      el("div", { className: "grow" }, el("b", { textContent: serial }), el("div", { className: "sub", textContent: `Wireless debugging on at ${svc.host}:${svc.port} · not set up with this computer yet: scan the QR code below` })), go));
  }

  const qrPart = wadbUi.qr
    ? el("div", { className: "qrbox" }, qrImage(wadbUi.qr.text), el("ol", { className: "small" },
        el("li", { textContent: "Phone and computer on the same Wi‑Fi." }),
        el("li", {}, "On the phone: ", el("b", { textContent: "Settings › Developer options › Wireless debugging" }), " (turn it on)."),
        el("li", {}, "Tap ", el("b", { textContent: "Pair device with QR code" }), " and scan this."),
        el("li", { textContent: "Andromon pairs and connects by itself. You only do this once." })))
    : el("div", { className: "muted", textContent: "Making a pairing code…" });

  const codeToggle = el("button", { className: "link", textContent: wadbUi.codeOpen ? "Hide" : "Pair with a 6-digit code instead", type: "button" });
  codeToggle.onclick = () => { wadbUi.codeOpen = !wadbUi.codeOpen; renderWadb(); };
  const parts = [
    el("div", { className: "toolbar", style: "justify-content:space-between" }, el("h2", { style: "margin:0", textContent: "Connect over Wi‑Fi" }), close),
    el("p", { className: "muted small", style: "margin-top:0", textContent: "Uses Android's Wireless debugging (Android 11 and later). Everything in Andromon works the same as over USB. The connection is encrypted, and only computers you've paired can connect." }),
  ];
  if (rows.length) parts.push(el("h3", { textContent: "Your phones" }), el("div", {}, ...rows));
  parts.push(el("h3", { textContent: "Pair a phone" }), qrPart,
    el("div", { className: "sub", style: "margin:8px 0", textContent: wadbUi.status }), codeToggle);
  if (wadbUi.codeOpen) {
    const addr = el("input", { type: "text", placeholder: "IP address & port, e.g. 192.168.1.20:37099", size: 30 });
    const code = el("input", { type: "text", placeholder: "6-digit code", size: 10, inputMode: "numeric", maxLength: 6 });
    const btn = el("button", { className: "btn sm primary", textContent: "Pair", type: "button" });
    btn.onclick = async () => {
      const m = addr.value.trim().match(/^(.+):(\d+)$/);
      if (!m) return showError("Enter the IP address & port shown under “Pair device with pairing code”.");
      busy(btn, true, "Pairing…"); clearError();
      try { await wadbApi.pairCode(m[1], m[2], code.value); } catch (e) { showError(e); } finally { if (btn.isConnected) busy(btn, false); }
    };
    parts.push(el("div", { className: "small muted", style: "margin:8px 0 6px", textContent: "On the phone: Wireless debugging › Pair device with pairing code. Type the address and code it shows:" }),
      el("div", { className: "wadb-form" }, addr, code, btn));
  }
  // Manual connect (networks that block discovery), and turning it on while on USB.
  const host = el("input", { type: "text", placeholder: "IP address & port (Wireless debugging screen)", size: 32 });
  const go = el("button", { className: "btn sm", textContent: "Connect", type: "button" });
  go.onclick = () => { const m = host.value.trim().match(/^(.+):(\d+)$/); if (!m) return showError("Enter it as IP:port, e.g. 192.168.1.20:37099"); wadbConnect({ host: m[1], port: Number(m[2]) }, go); };
  parts.push(el("h3", { textContent: "Connect by address" }),
    el("div", { className: "wadb-form" }, host, go),
    el("div", { className: "sub", style: "margin-top:6px", textContent: "For paired phones on networks that hide devices from each other's discovery." }));
  card.replaceChildren(...parts);
}

if (wadbApi) {
  $("wifiConnectBtn").hidden = false;
  // Watch for remembered phones on the network while nothing is connected.
  wadbApi.browse(true).then((st) => { Object.assign(wadbUi, st); renderWadbIntro(); maybeAutoConnect(); }).catch(() => {});
  $("wifiConnectBtn").addEventListener("click", () => openWadb().catch(showError));
  $("wadbBox").addEventListener("click", (e) => { if (e.target === $("wadbBox")) closeWadb(); });
  wadbApi.onEvent((ev) => {
    if (ev.type === "services") { wadbUi.services = ev.services; if (!$("wadbBox").hidden) renderWadb(); renderWadbIntro(); maybeAutoConnect(); }
    else if (ev.type === "pairing") { wadbUi.status = `Pairing with the phone at ${ev.host}…`; renderWadb(); }
    else if (ev.type === "pair-error") { wadbUi.status = `Pairing didn't work: ${ev.message}`; renderWadb(); startQr(); }
    else if (ev.type === "paired") {
      wadbUi.phones = ev.phones; wadbUi.status = "Paired. Connecting…"; renderWadb(); renderWadbIntro();
      toast("Paired with the phone");
      if (!adb) wadbConnect({ serial: ev.serial });
      else { wadbUi.status = "Paired. Disconnect the current phone to connect over Wi‑Fi."; renderWadb(); }
    }
  });
}

// Only one program at a time can hold a phone's USB debugging connection. When another one has it,
// usually an adb server (Android Studio, the SDK tools), the desktop app goes through that server so both
// keep working: resolves to { shared: transport }. Otherwise it opens the phone itself: { connection }.
// Other programs are stopped only with `release` (the setting "Keep other programs off the phone"), or
// when nothing can be shared and the person, asked (`ask`), agrees.
async function connectUsb(device, btn, release = takeoverWanted(), { ask = false } = {}) {
  const isBusy = (e) => e instanceof AdbDaemonWebUsbDevice.DeviceBusyError;
  try { return { connection: await device.connect() }; }
  catch (e) { if (!isBusy(e)) throw e; }
  if (!window.andromon?.adb)
    throw new Error("The phone's USB debugging connection is in use by another program. Run `adb kill-server` (or close Android Studio / scrcpy / other phone tools) and try again.");
  if (!release) {
    btn.textContent = "Sharing the phone with Android Studio's adb…";
    const shared = await openViaAdbServer(globalThis.andromon?.devnet, device.serial);
    if (shared) return { shared };
    // Held by something Andromon can't go through (scrcpy's own adb, a WebADB page, another phone tool).
    if (!ask || !(await confirmDialog({
      title: "Another program is using the phone",
      body: "Andromon can't share the phone's USB connection with it. Close that program's connection to the phone (adb, scrcpy or another phone tool) so Andromon can connect?",
      confirm: "Close it and connect",
    }))) throw Object.assign(new Error("Another program is using the phone's USB connection. Close it and connect again, or turn on Settings › Phone link › Keep other programs off the phone."), { busy: true });
  }
  btn.textContent = "Stopping other adb…";
  const freed = await window.andromon.adb.release(device.serial).catch(() => null);
  btn.textContent = "Connecting…";
  for (let i = 0; i < 5; i++) {
    await wait(500 + i * 300);
    try {
      const connection = await device.connect();
      toast(freed?.closed?.length ? `Closed ${freed.closed.join(", ")}, which was using the phone` : "Stopped another adb server that was using the phone");
      return { connection };
    } catch (e) { if (!isBusy(e)) throw e; }
  }
  if (freed?.browsers?.length)
    throw new Error(`A web page open in ${freed.browsers.join(", ")} is using the phone (a WebADB tool). Close that tab and try again.`);
  throw new Error("The phone's USB debugging connection is still in use. Andromon stopped adb, but another program took the phone back. Close Android Studio, scrcpy or other phone tools and try again.");
}

$("disconnectBtn").addEventListener("click", async () => {
  stopCallAlerts();
  // Stop the companion's foreground service so its notification goes away.
  if (companionInfo) await Promise.race([companionCall("stop").catch(() => {}), wait(1500)]);
  if (devtools) await Promise.race([Promise.all([devtools.beforeDisconnect(), apptesting?.beforeDisconnect()]), wait(2500)]);
  closingOnPurpose = true;
  if (connectedVia === "usb" && adb) usbHeldBack.add(adb.serial); // still plugged in: don't connect it straight back
  try { await adb?.close(); } catch {}
  onDisconnected();
});

function onDisconnected() {
  if (!adb) return;
  // Dropped by itself (cable, Wi‑Fi, a sleeping phone), or closed here on purpose?
  const dropped = !closingOnPurpose, via = connectedVia, serial = adb.serial, view = current;
  closingOnPurpose = false;
  if (connectedVia === "wifi") wadbUi.quietUntil = Date.now() + 60_000; // don't jump straight back in
  connectedVia = null;
  setTimeout(() => { renderWadbIntro(); renderWadbSetup(); }, 0);
  resetSessionState();
  setConnected(false);
  toast(dropped ? "The connection to the phone dropped. Reconnecting…" : "Phone disconnected");
  if (!offlineViews[current]) show("overview"); else if (current === "fdroid") show("fdroid");
  if (dropped && via) startRejoin(via, serial, view);
}

// ---------- reconnecting by itself after the link dropped ----------
// A link that ends without the person asking (a loose cable, the phone asleep or briefly off the
// Wi‑Fi) is opened again as soon as the phone is back, and the tool that was open comes back too.
let closingOnPurpose = false; // set right before this app closes the link itself
let lastWifiTarget = null;    // what the Wi‑Fi link in use was opened with
let rejoin = null;            // the running attempt: { via, serial, view, stopped }
function renderRejoin() {
  const box = $("rejoinBox");
  if (!rejoin || adb) { box.hidden = true; return; }
  const job = rejoin;
  const stop = el("button", { className: "btn sm", type: "button", textContent: "Stop trying" });
  stop.onclick = () => { job.stopped = true; if (rejoin === job) rejoin = null; renderRejoin(); };
  box.replaceChildren(el("div", { className: "toolbar", style: "margin:0;justify-content:space-between" },
    el("div", {}, el("b", { textContent: "The connection to the phone dropped" }),
      el("div", { className: "sub", textContent: job.via === "wifi"
        ? "Reconnecting over Wi‑Fi… Wake the phone and keep it on the same Wi‑Fi as this computer."
        : "Reconnecting… Check the USB cable and unlock the phone." })),
    stop));
  box.hidden = false;
}
async function startRejoin(via, serial, view) {
  if (via === "wifi" && !lastWifiTarget) return;
  const job = rejoin = { via, serial, view, stopped: false };
  renderRejoin();
  const live = () => !job.stopped && rejoin === job;
  const until = Date.now() + (via === "wifi" ? 5 : 3) * 60_000;
  for (let n = 0; live() && !adb && Date.now() < until; n++) {
    await wait(n === 0 ? 1500 : via === "wifi" ? Math.min(15_000, 3000 * n) : 2500);
    if (!live() || adb) break;
    let transport = null;
    try {
      if (via === "wifi") {
        if (wadbUi.attempting) continue;
        wadbUi.attempting = true;
        try { transport = (await wadbOpen(lastWifiTarget, 20_000)).transport; } finally { wadbUi.attempting = false; }
      } else {
        // The phone was already allowed in this app, so no picker is needed to find it again.
        const device = (await AdbDaemonWebUsbDeviceManager.BROWSER.getDevices()).find((d) => d.serial === serial);
        if (!device || usbConnecting) continue;
        usbConnecting = true;
        try { transport = await openUsbPhone(device, connectBtnUi); } finally { usbConnecting = false; }
      }
    } catch (e) { console.warn("reconnect", e); continue; }
    if (!live() || adb) { transport.close().catch(() => {}); break; }
    startSession(transport, "Reconnected to the phone", via);
    if (view && view !== current && !$("nav").querySelector(`button[data-view="${view}"]`)?.disabled) show(view);
    return;
  }
  if (rejoin === job) { rejoin = null; renderRejoin(); if (!adb) toast("Couldn't reconnect to the phone"); }
}
// Forgets everything that belongs to the phone in use (on disconnect, and when switching phones).
function resetSessionState() {
  if (mirrorTab.active()) stopMirror();
  livePreview.stop();
  filesTab?.reset(); shotTab?.reset();
  autotest?.onDisconnected();
  devtools?.onDisconnected();
  links?.onDisconnected();
  apptesting?.onDisconnected();
  memoryTab?.onDisconnected();
  dropPendingInstall();
  stopCallAlerts(); resetNotifs();
  adb = null; companionInfo = null; resetAppIcons();
  setTimeout(syncTakeover, 0); // later, so switching phones (reset, then a new session) keeps it running
  automations?.onDisconnected(); wallpapersTab?.onDisconnected();
  people?.reset(); calendarTab?.onDisconnected(); backup?.onDisconnected(); folderSync?.onDisconnected(); repairTab?.onDisconnected(); mmsList = []; mmsThumbs.clear(); mmsWant.length = 0;
  smsList = null; threads = []; currentThread = null; contactsCache = null; contactNames = new Map(); callsCache = null;
  debloat = { ...debloat, phone: null };
  resetMedia();
  setCallAlertState("off");
}
function setConnected(on) {
  $("connectBtn").hidden = on; $("disconnectBtn").hidden = !on;
  $("qaBtn").hidden = !on; if (!on) controlsTab?.closeQuick();
  if (wadbApi) $("wifiConnectBtn").hidden = on;
  $("intro").hidden = on; $("overview").hidden = !on;
  if (current === "overview") setTitle("overview");
  for (const b of $("nav").querySelectorAll("button[data-view]")) if (b.dataset.view !== "overview" && !offlineViews[b.dataset.view]) b.disabled = !on;
}

// ---------- overview ----------
// The phone at a glance, laid out like a desktop phone manager's home page: a picture of the phone on
// the left; on the right its name, a two-column table of details and how full storage and memory are;
// below, big shortcuts. Click a detail to copy it.
$("refreshInfo").addEventListener("click", () => loadOverview().catch(showError));
$("copyInfo").addEventListener("click", () => {
  const text = ovFacts.map(([k, v]) => `${k}: ${v}`).join("\n");
  navigator.clipboard.writeText(`${$("devName").textContent}\n${text}`).then(() => toast("Details copied"), () => {});
});
let ovFacts = [];
const BATTERY_HEALTH = { 2: "Good", 3: "Overheating", 4: "Worn out", 5: "Over voltage", 6: "Failure", 7: "Too cold" };
const upText = (s) => !isFinite(s) ? "—" : `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h ${Math.floor(s % 3600 / 60)}m`;
const roundGb = (bytes) => { const gb = bytes / 1e9; const steps = [2, 3, 4, 6, 8, 12, 16, 24, 32, 64, 128, 256, 512, 1024, 2048]; return `${steps.find((s) => s >= gb * 0.92) || Math.round(gb)} GB`; };

async function loadOverview() {
  if (!adb) return;
  const props = {};
  for (const line of (await sh("getprop")).split("\n")) {
    const m = line.match(/^\[(.+?)\]: \[(.*)\]$/); if (m) props[m[1]] = m[2];
  }
  const [battery, size, density, df, uptime, meminfo, diskstats, su, kernel, devName] = await Promise.all([
    sh("dumpsys battery"), sh("wm size"), sh("wm density"), sh("df -k /data"), sh("cat /proc/uptime"),
    sh("cat /proc/meminfo"), sh("dumpsys diskstats"), sh("command -v su"), sh("uname -r"), sh("settings get global device_name"),
  ].map((p) => p.catch(() => "")));
  // The phone's own identifiers, blurred wherever they show up while Blur personal data is on (src/pii.js).
  setKnownPii([adb.serial, props["ro.serialno"], props["ro.boot.serialno"]]);
  Promise.all([sh("settings get secure bluetooth_name"), sh("cmd wifi status")].map((p) => p.catch(() => "")))
    .then(([bt, wifi]) => setKnownPii([personalName(devName), personalName(bt), wifi.match(/connected to "([^"]+)"/)?.[1]])).catch(() => {});
  const level = Number(battery.match(/level:\s*(\d+)/)?.[1]);
  const status = { 2: "Charging", 3: "On battery", 4: "Not charging", 5: "Full" }[battery.match(/status:\s*(\d+)/)?.[1]] || "";
  const temp = Number(battery.match(/temperature:\s*(\d+)/)?.[1]) / 10;
  const health = BATTERY_HEALTH[battery.match(/health:\s*(\d+)/)?.[1]] || "";
  const res = (size.match(/Override size:\s*(\S+)/) || size.match(/Physical size:\s*(\S+)/))?.[1];
  const dpi = (density.match(/Override density:\s*(\d+)/) || density.match(/Physical density:\s*(\d+)/))?.[1];
  const dfCols = df.trim().split("\n").pop()?.trim().split(/\s+/) || [];
  const total = Number(dfCols[1]) * 1024, used = Number(dfCols[2]) * 1024;
  const kb = (k) => Number(meminfo.match(new RegExp(`${k}:\\s*(\\d+)`))?.[1]) * 1024;
  const ram = kb("MemTotal"), ramFree = kb("MemAvailable");
  const up = Number(uptime.split(" ")[0]);
  const v = props["ro.build.version.release"] || "?";
  const boot = props["ro.boot.flash.locked"] === "1" || props["ro.boot.verifiedbootstate"] === "green" ? "Locked"
    : props["ro.boot.flash.locked"] === "0" || props["ro.boot.verifiedbootstate"] === "orange" ? "Unlocked" : "—";
  const soc = [props["ro.soc.manufacturer"], props["ro.soc.model"]].filter(Boolean).join(" ") || props["ro.board.platform"] || props["ro.hardware"] || "—";
  const crypto = props["ro.crypto.state"] === "encrypted" ? (props["ro.crypto.type"] === "file" ? "File-based" : "Full disk") : props["ro.crypto.state"] ? "Off" : "—";
  const model = props["ro.product.model"] || adb.serial;

  const maker = /^(unknown|)$/i.test(props["ro.product.manufacturer"] || "") ? "" : props["ro.product.manufacturer"];
  $("devName").textContent = model.toLowerCase().startsWith((maker || "").toLowerCase() + " ") || !maker ? model : `${maker} ${model}`;
  $("devChips").replaceChildren(...[total ? roundGb(total) : "", ram ? `${roundGb(ram)} RAM` : "", `Android ${v}`]
    .filter(Boolean).map((t) => el("span", { className: "chip", textContent: t })));
  const batt = $("ovBatt");
  batt.hidden = !isFinite(level);
  batt.className = `ov-batt${level <= 15 ? " low" : ""}`;
  batt.replaceChildren(el("span", { textContent: status }), el("b", { textContent: `${level}%` }),
    el("i", { "aria-hidden": "true", style: `--lvl:${level}%` }));

  // [label, value, [view to open, its link text]]: two columns, the phone's identity on the left.
  const left = [
    ["Rooted", su.trim() ? "Yes" : "No"],
    ["Bootloader", boot],
    ["Encryption", crypto],
    ["Model", model],
    ["Device code", props["ro.product.device"] || "—"],
    ["Serial", props["ro.serialno"] || props["ro.boot.serialno"] || adb.serial],
    ["Build number", props["ro.build.display.id"] || "—"],
    ["Baseband", (props["gsm.version.baseband"] || "").split(",")[0] || "—"],
    ["Kernel", kernel.trim() || "—"],
  ];
  const right = [
    ["Android", `${v} (API ${props["ro.build.version.sdk"] || "?"})`],
    ["Security patch", props["ro.build.version.security_patch"] || "—"],
    ["Manufacturer", props["ro.product.brand"] || props["ro.product.manufacturer"] || "—"],
    ["Chipset", soc],
    ["CPU ABI", props["ro.product.cpu.abi"] || "—"],
    ["Screen", res ? `${res}${dpi ? ` · ${dpi} dpi` : ""}` : "—"],
    ["Memory", ram ? `${fmtSize(ram)} · ${fmtSize(ramFree)} free` : "—", ["memory", "Details"]],
    ["Battery", [health, isFinite(temp) ? `${temp.toFixed(1)} °C` : ""].filter(Boolean).join(" · ") || "—", ["battery", "Details"]],
    ["Uptime", upText(up)],
  ];
  ovFacts = [...right, ...left];
  const column = (rows) => el("div", { className: "ov-col" }, ...rows.map(([k, val, link]) => {
    const row = el("button", { type: "button", className: "ov-row", title: `${val}\nClick to copy` },
      el("span", { className: "k", textContent: k }), el("span", { className: "v", textContent: val }));
    row.onclick = () => navigator.clipboard.writeText(String(val)).then(() => toast(`${k} copied`), () => {});
    if (!link) return row;
    const go = el("button", { type: "button", className: "ov-link", textContent: link[1], title: `Open ${k}` });
    go.onclick = () => show(link[0]);
    return el("div", { className: "ov-row-wrap" }, row, go);
  }));
  $("infoGrid").replaceChildren(column(left), column(right));

  renderOvPhone(personalName(devName) || model, level, status);
  renderOvSpace({ total, used, diskstats, ram, ramFree });
  renderQuick();
}

// A drawing of the phone with its screen live in it (./livepreview.js). Behind the live picture, and
// instead of it when the phone can't stream, a drawn lock screen: the computer's clock, the phone's battery.
// Click the screen to open Screen mirror.
const livePreview = createLivePreview();
let ovClock = null;
function renderOvPhone(name, level, status) {
  const box = $("ovPhone");
  let screen = box.querySelector(".ov-screen");
  if (!screen) {
    screen = el("button", { type: "button", className: "ov-screen", title: "Open Screen mirror", "aria-label": "The phone's screen. Open Screen mirror" },
      el("div", { className: "ov-status" }, el("span"), el("span")),
      el("div", { className: "ov-lock" }, el("b", { className: "ov-time" }), el("span", { className: "ov-date" })));
    screen.onclick = () => show("mirror");
    box.replaceChildren(el("div", { className: "ov-handset" }, screen),
      el("p", { className: "ov-name" }), el("p", { className: "ov-via" }));
  }
  const time = screen.querySelector(".ov-time"), date = screen.querySelector(".ov-date");
  const tick = () => {
    const now = new Date();
    time.textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "");
    date.textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  };
  tick(); clearInterval(ovClock); ovClock = setInterval(() => { if (time.isConnected) tick(); else clearInterval(ovClock); }, 15_000);
  const via = phoneVia.get(adb) === "wifi" ? "Wi‑Fi" : "USB";
  const [left, right] = screen.querySelector(".ov-status").children;
  left.textContent = via;
  right.textContent = isFinite(level) ? `${status === "Charging" ? "⚡ " : ""}${level}%` : "";
  box.querySelector(".ov-name").textContent = name;
  box.querySelector(".ov-via").textContent = `Connected over ${via}`;
  queueFitOvPhone();
  startLivePreview();
}
function startLivePreview() {
  const screen = $("ovPhone").querySelector(".ov-screen");
  if (!adb || !screen || current !== "overview" || document.hidden) return;
  livePreview.start(adb, screen, {
    // Fit the drawing to the phone's screen shape; a sideways picture is letterboxed instead.
    onSize: (w, h) => { screen.style.aspectRatio = h >= w ? `${w} / ${h}` : ""; queueFitOvPhone(); },
  });
}
document.addEventListener("visibilitychange", () => { if (document.hidden) livePreview.stop(); else startLivePreview(); });

// The phone is drawn as tall as the details beside it (its width follows from the screen's shape).
// Stacked on a narrow window, it keeps its own height.
const ovStacked = matchMedia("(max-width: 820px)");
function fitOvPhone() {
  const phone = $("ovPhone"), info = phone?.parentElement?.querySelector(".ov-info"), screen = phone?.querySelector(".ov-screen");
  if (!info || !screen) return;
  if (ovStacked.matches || !info.offsetHeight) { phone.style.removeProperty("--ov-screen-h"); return; }
  const h = Math.max(300, Math.round(info.offsetHeight - (phone.offsetHeight - screen.offsetHeight)));
  if (Math.abs(h - screen.offsetHeight) > 3) phone.style.setProperty("--ov-screen-h", `${h}px`);
}
let ovFitQueued = false;
const queueFitOvPhone = () => { if (ovFitQueued) return; ovFitQueued = true; requestAnimationFrame(() => { ovFitQueued = false; fitOvPhone(); }); };
new ResizeObserver(queueFitOvPhone).observe($("ovPhone").parentElement.querySelector(".ov-info"));
ovStacked.addEventListener("change", queueFitOvPhone);

// Storage split by kind when Android has counted it (dumpsys diskstats, updated about once a day),
// otherwise used and free; and memory in use.
function renderOvSpace({ total, used, diskstats, ram, ramFree }) {
  const size = (k) => Number(diskstats.match(new RegExp(`^${k} Size:\\s*(\\d+)`, "m"))?.[1]) || 0;
  const apps = size("App") + size("App Data") + size("App Cache");
  const media = size("Photos") + size("Videos"), audio = size("Audio");
  let parts;
  if (total && apps + media + audio > 0 && apps + media + audio <= used)
    parts = [["Apps", apps, "apps"], ["Photos & videos", media, "media"], ["Audio", audio, "audio"], ["System & other", used - apps - media - audio, "other"]];
  else if (total) parts = [["Used", used, "used"]];
  const bar = (title, sum, parts, cap, free) => el("div", { className: "ov-bar" },
    el("div", { className: "ov-bar-head" }, el("b", { textContent: title }), el("span", { textContent: sum })),
    el("div", { className: "ov-track", role: "img", "aria-label": `${title}: ${sum}` },
      ...parts.filter((p) => p[1] > 0).map(([label, n, kind]) => el("i", { className: kind, title: `${label}: ${fmtSize(n)}`, style: `width:${Math.max(0.6, n / cap * 100)}%` }))),
    el("div", { className: "ov-legend" }, ...parts.map(([label, n, kind]) => el("span", { className: kind, title: fmtSize(n), textContent: label })),
      el("span", { className: "free", textContent: `Free ${fmtSize(free)}` })));
  $("ovSpace").replaceChildren(...[
    parts && bar("Storage", `${fmtSize(used)} of ${fmtSize(total)}`, parts, total, total - used),
    ram && bar("Memory", `${fmtSize(ram - ramFree)} of ${fmtSize(ram)}`, [["In use", ram - ramFree, "used"]], ram, ramFree),
  ].filter(Boolean));
}

// Shortcuts on the Overview: the tools people open most, one click away. Icons are the sidebar's own.
const QUICK = [
  ["mirror", "Screen mirror"], ["files", "Files"], ["photos", "Photos"], ["messages", "Messages"],
  ["apps", "Apps"], ["backup", "Backup"], ["debloat", "Debloat"], ["controls", "Controls"],
];
function renderQuick() {
  const box = $("ovQuick");
  if (box.childNodes.length) return;
  for (const [view, label] of QUICK) {
    const nav = $("nav").querySelector(`[data-view="${view}"]`);
    if (!nav) continue;
    const icon = nav.querySelector("svg")?.cloneNode(true);
    const b = el("button", { type: "button", title: nav.textContent.trim() }, el("span", { className: "ov-qi" }, ...(icon ? [icon] : [])), el("span", { textContent: label }));
    b.onclick = () => show(view);
    box.append(b);
  }
}

// ---------- phone RAM manager (the companion's Memory screen, with ADB rights) ----------
// Android only lets an app see and stop its own processes. Andromon can start a small helper from
// the companion's APK as the shell user (ShellHelper.kt, like Shizuku): the companion's RAM manager
// then lists running apps and stops them, until the phone restarts, even without the cable.
const RAM_HELPER_CLASS = "dev.andromon.companion.ShellHelper";
const RAM_HELPER_SOCKET = "andromon_helper";
const RAM_HELPER_MIN_COMPANION = 18; // first companion version with ShellHelper
const RAM_AUTO_KEY = "andromon-ram-helper-auto";
const ramAuto = () => { try { return localStorage.getItem(RAM_AUTO_KEY) === "1"; } catch { return false; } };

async function ramHelperRunning() {
  return /@andromon_helper\b/.test(await sh("cat /proc/net/unix").catch(() => ""));
}
async function companionVersionOnPhone() {
  const path = (await sh(`pm path ${COMPANION_PKG}`)).trim().split("\n")[0] || "";
  if (!path.startsWith("package:")) return { version: 0 };
  const version = Number((await sh(`dumpsys package ${COMPANION_PKG}`)).match(/versionCode=(\d+)/)?.[1] || 0);
  return { version, apk: path.slice(8).trim() };
}
async function startRamHelper() {
  const { version, apk } = await companionVersionOnPhone();
  if (version < RAM_HELPER_MIN_COMPANION) throw new Error("The companion app on the phone is too old for the RAM manager. Update it first.");
  // setsid + redirects: it keeps running after this shell (and the cable) goes away.
  await sh(`CLASSPATH=${shQuote(apk)} setsid app_process /system/bin --nice-name=${RAM_HELPER_SOCKET} ${RAM_HELPER_CLASS} </dev/null >/dev/null 2>&1 &`);
  for (let i = 0; i < 15; i++) { if (await ramHelperRunning()) return; await wait(200); }
  throw new Error("The RAM manager helper didn't start on the phone.");
}
async function stopRamHelper() {
  const socket = await adb.createSocket(`localabstract:${RAM_HELPER_SOCKET}`);
  try {
    const w = socket.writable.getWriter();
    await w.write(new TextEncoder().encode("exit\n")); w.releaseLock();
  } finally { await socket.close().catch(() => {}); }
  for (let i = 0; i < 10 && await ramHelperRunning(); i++) await wait(200);
}
// For the automation "Turn on the phone RAM manager" (./automations.js). Resolves with what it did.
async function ramManagerNow() {
  if (await ramHelperRunning()) return "Already on";
  await startRamHelper();
  toast("Phone RAM manager turned on");
  if (current === "shizuku") renderRamCard().catch(() => {});
  return "Turned on";
}

async function renderRamCard() {
  const box = $("ramCard");
  if (!adb) { box.hidden = true; return; }
  const [{ version }, running] = await Promise.all([companionVersionOnPhone(), ramHelperRunning()]);
  box.hidden = false;
  const status = el("span", { className: "muted small" });
  let main;
  if (version < RAM_HELPER_MIN_COMPANION) {
    main = actionBtn(version ? "Update companion" : "Install companion", version ? "Updating…" : "Installing…", async () => {
      companionInfo = await ensureCompanion((m) => { status.textContent = m; });
      status.textContent = ""; await renderRamCard();
    });
  } else if (running) {
    main = actionBtn("Turn off", "Turning off…", async () => { await stopRamHelper(); toast("Phone RAM manager turned off"); await renderRamCard(); });
  } else {
    main = actionBtn("Turn on", "Turning on…", async () => {
      await startRamHelper(); toast("Phone RAM manager is on: open Memory in the companion app"); await renderRamCard();
    });
    main.classList.add("primary");
  }
  const state = version < RAM_HELPER_MIN_COMPANION ? ["Needs the companion app", "neutral"]
    : running ? ["On until the phone restarts", "on"] : ["Off", "neutral"];
  box.replaceChildren(
    el("div", { className: "toolbar", style: "justify-content:space-between;margin-bottom:8px" },
      el("h2", { style: "margin:0", textContent: "Phone RAM manager" }),
      el("span", { className: `badge ${state[1]}`, textContent: state[0] })),
    el("p", { className: "muted", style: "margin:0 0 12px", textContent:
      "Lets the companion app's Memory screen list the apps in memory and stop them, the way App Manager does with ADB. " +
      "Andromon starts a small helper on the phone with ADB rights. It can only list processes, stop apps and free memory, " +
      "only the companion app can use it, and it keeps working after you unplug, until the phone restarts." }),
    el("div", { className: "toolbar", style: "margin:0" }, main,
      el("span", { className: "muted small", textContent: automations?.uses("ramManager") ? "An automation turns it on (Automations page)." : "" }),
      status),
  );
}

// ---------- apps ----------
let appScope = "-3", apps = [], disabledSet = new Set(), selectedApp = null;
$("appScope").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  appScope = b.dataset.scope;
  for (const x of $("appScope").children) x.classList.toggle("on", x === b);
  loadApps().catch(showError);
});
$("refreshApps").addEventListener("click", () => loadApps().catch(showError));
// Every app's cache, private ones included. Apps on the phone can only clear caches on shared
// storage; the adb shell may ask Android to trim them all (apps rebuild what they need).
armedClick($("trimCaches"), async () => {
  const btn = $("trimCaches");
  busy(btn, true, "Clearing…");
  try {
    const free = async () => Number((await sh("df -k /data")).trim().split("\n").pop().trim().split(/\s+/)[3]) * 1024;
    const before = await free();
    const out = (await sh("pm trim-caches 999999999999 2>&1")).trim();
    if (/exception|error|denied|unknown/i.test(out)) throw new Error("Couldn't clear app caches: " + out);
    const after = await free();
    toast(isFinite(after - before) ? `App caches cleared · ${fmtSize(Math.max(0, after - before))} freed` : "App caches cleared");
  } catch (e) {
    showError(e);
  } finally {
    busy(btn, false);
  }
}, { title: "Clear every app's cache?", confirm: "Clear caches", danger: false,
  body: "Android empties the caches of all apps, private ones included. Apps keep their data and settings and rebuild what they need, so some open a little slower the first time." });
$("appSearch").addEventListener("input", renderApps);

const pkgLines = (out) => out.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("package:")).map((l) => l.slice(8));

// ---- app icons and names ----
// ADB can list packages but can't draw icons, so they come from the companion ("apps.icons"),
// asked for in batches as rows scroll into view. Without the companion, rows show a letter instead.
const appMeta = new Map(); // pkg -> { label, icon } (icon: data URL or "")
const iconWant = new Map(); // pkg -> [refs] waiting for that package
const iconRefs = new WeakMap(); // icon element -> { icon, name, sub }
let iconSource = null, iconCheck = null; // iconSource: null (not checked) | "ready" | "missing" | "outdated"
let iconTimer = null, iconBusy = false;
const ICON_HINT_OFF = "andromon-icon-hint-off";

const appInitial = (pkg) => (pkg.split(".").pop() || pkg).charAt(0).toUpperCase();

const iconObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    iconObserver.unobserve(e.target);
    const refs = iconRefs.get(e.target), pkg = e.target.dataset.pkg;
    if (!refs || !pkg) continue;
    if (appMeta.has(pkg)) { paintApp(refs, pkg); continue; }
    if (!iconWant.has(pkg)) iconWant.set(pkg, []);
    iconWant.get(pkg).push(refs);
  }
  if (iconWant.size && !iconTimer) iconTimer = setTimeout(pumpIcons, 30);
}, { rootMargin: "300px" });

function paintApp(refs, pkg) {
  const m = appMeta.get(pkg);
  if (!m) return;
  if (m.icon) { refs.icon.replaceChildren(el("img", { src: m.icon, alt: "" })); refs.icon.classList.add("has-img"); }
  if (m.label && m.label !== pkg) { refs.name.textContent = m.label; refs.name.classList.remove("mono"); refs.sub.hidden = false; }
}

// An app's icon, name and package. Until the name arrives, the package name stands in for it.
function appIdent(pkg, { onClick, large = false, badges = [] } = {}) {
  const icon = el("span", { className: "appicon" + (large ? " lg" : ""), textContent: appInitial(pkg) });
  const name = onClick
    ? el("button", { className: "link mono appname", type: "button", textContent: pkg, onclick: onClick })
    : el("span", { className: "mono appname", textContent: pkg });
  const sub = el("div", { className: "mono appsub", textContent: pkg, hidden: true });
  const refs = { icon, name, sub };
  if (appMeta.has(pkg)) paintApp(refs, pkg);
  else if (iconSource === "ready") { icon.dataset.pkg = pkg; iconRefs.set(icon, refs); iconObserver.observe(icon); }
  return el("div", { className: "appident" + (large ? " lg" : "") }, icon,
    el("div", { className: "appwho" }, el("div", { className: "appline" }, name, ...badges), sub));
}

async function pumpIcons() {
  iconTimer = null;
  if (iconBusy || !adb) return;
  iconBusy = true;
  const phone = adb;
  try {
    while (iconWant.size && adb === phone && iconSource === "ready") {
      const batch = [...iconWant.keys()].slice(0, 40);
      let got;
      try { got = await cc("apps.icons", { pkgs: batch, size: 96 }); }
      catch (e) {
        // Leave the letters in place; the rows ask again the next time the list is drawn.
        console.warn("App icons:", e);
        for (const pkg of batch) iconWant.delete(pkg);
        if (/Unknown method/.test(e?.message)) { iconSource = "outdated"; renderIconHint(); }
        else iconSource = iconCheck = null; // check the companion again next time
        break;
      }
      if (adb !== phone) break;
      for (const pkg of batch) {
        const waiting = iconWant.get(pkg) || []; iconWant.delete(pkg);
        const r = got?.[pkg];
        appMeta.set(pkg, { label: r?.label || "", icon: r?.icon ? `data:image/png;base64,${r.icon}` : "" });
        for (const refs of waiting) paintApp(refs, pkg);
      }
    }
  } finally { iconBusy = false; }
}

// Is the companion there to draw icons? Checked once per connection.
function checkIconSource() {
  if (iconSource) return Promise.resolve(iconSource);
  iconCheck ??= (async () => {
    let st;
    if (companionInfo?.version >= COMPANION_VERSION) st = { state: "ready" };
    else st = await companionStatus().catch(() => ({ state: "missing" }));
    if (st.info) companionInfo = st.info;
    iconSource = st.state === "stopped" ? "ready" : st.state; // cc() starts a stopped companion
    return iconSource;
  })().finally(() => { iconCheck = null; });
  return iconCheck;
}

function renderIconHint() {
  const box = $("appIconHint");
  let off = false;
  try { off = localStorage.getItem(ICON_HINT_OFF) === "1"; } catch {}
  box.hidden = off || !(iconSource === "missing" || iconSource === "outdated");
  if (box.hidden) return;
  const update = iconSource === "outdated";
  const btn = el("button", { className: "btn sm", type: "button", textContent: update ? "Update companion" : "Install companion" });
  btn.onclick = async () => {
    busy(btn, true, update ? "Updating…" : "Installing…"); clearError();
    try {
      companionInfo = await ensureCompanion();
      iconSource = "ready"; renderIconHint(); renderApps();
      toast("Companion ready: loading app icons");
    } catch (e) { showError(e); }
    finally { if (btn.isConnected) busy(btn, false); }
  };
  const later = el("button", { className: "link muted", type: "button", textContent: "Not now" });
  later.onclick = () => { try { localStorage.setItem(ICON_HINT_OFF, "1"); } catch {} box.hidden = true; };
  box.replaceChildren(
    el("span", { textContent: update
      ? "Update the Andromon Companion on the phone to show app icons and names."
      : "App icons and names come from the Andromon Companion, a small helper app (about 200 KB) on the phone." }),
    btn, later);
}

function resetAppIcons() {
  appMeta.clear(); iconWant.clear(); iconSource = null; iconCheck = null;
}

async function loadApps() {
  if (!adb) return;
  $("appRows").replaceChildren(loadingRow(3, "Loading apps…"));
  const [out, dis] = await Promise.all([
    sh(`pm list packages --user 0 -f ${appScope}`),
    sh("pm list packages --user 0 -d").catch(() => ""),
    checkIconSource(),
  ]);
  renderIconHint();
  disabledSet = new Set(pkgLines(dis));
  // lines look like: package:/data/app/~~x==/com.foo-y==/base.apk=com.foo
  apps = pkgLines(out).map((s) => {
    const i = s.lastIndexOf("=");
    return { path: s.slice(0, i), pkg: s.slice(i + 1), version: null };
  }).sort((a, b) => a.pkg.localeCompare(b.pkg));
  renderApps();
}

function renderApps() {
  const q = $("appSearch").value.toLowerCase();
  const list = apps.filter((a) => a.pkg.toLowerCase().includes(q) || (appMeta.get(a.pkg)?.label || "").toLowerCase().includes(q));
  $("appCount").textContent = `${list.length} of ${apps.length} apps` + (disabledSet.size ? ` · ${disabledSet.size} disabled on phone` : "");
  const rows = list.map((a) => {
    const badges = disabledSet.has(a.pkg) ? [el("span", { className: "badge", textContent: "disabled" })] : [];
    const nameCell = el("td", {}, appIdent(a.pkg, { onClick: () => openAppDetail(a).catch(showError), badges }));
    const ver = el("td", { className: "muted hide-sm" });
    const verBtn = el("button", { className: "link muted", textContent: a.version ?? "show" });
    verBtn.onclick = async () => {
      verBtn.textContent = "…";
      const d = await sh(`dumpsys package ${shQuote(a.pkg)}`).catch(() => "");
      a.version = d.match(/versionName=(\S+)/)?.[1] || "?"; verBtn.textContent = a.version;
    };
    ver.append(verBtn);
    const open = actionBtn("Open", "…", () => launchApp(a));
    if (disabledSet.has(a.pkg)) open.disabled = true;
    const manage = el("button", { className: "btn sm", textContent: "Manage" });
    manage.onclick = () => openAppDetail(a).catch(showError);
    const tr = el("tr", {}, nameCell, ver, el("td", { className: "act" }, open, manage));
    if (selectedApp?.pkg === a.pkg) tr.classList.add("sel");
    return tr;
  });
  $("appRows").replaceChildren(...(rows.length ? rows : [el("tr", {}, el("td", { colSpan: 3, className: "empty", textContent: "No packages" }))]));
}

// A button that shows a busy label while `fn` runs; `confirm` asks first (true, or the question for armedClick).
function actionBtn(label, busyLabel, fn, opts = {}) {
  const b = el("button", { className: "btn sm" + (opts.danger ? " danger" : ""), textContent: label, type: "button" });
  const run = async () => {
    busy(b, true, busyLabel);
    try { await fn(); } catch (e) { showError(e); } finally { if (b.isConnected) busy(b, false); }
  };
  if (opts.confirm) armedClick(b, run, typeof opts.confirm === "object" ? opts.confirm : undefined); else b.onclick = run;
  return b;
}

// pm/am print errors to stdout; pull out the useful line.
function pmError(out) {
  return out.match(/(?:Exception|Error):\s*(.+)/)?.[1] || out.trim().split("\n")[0] || "Unknown error";
}

async function launchApp(a) {
  const out = await sh(`monkey -p ${shQuote(a.pkg)} -c android.intent.category.LAUNCHER 1`);
  if (/No activities found|monkey aborted/i.test(out)) throw new Error(`${a.pkg} has no launcher screen to open.`);
  toast(`Opened ${a.pkg} on the phone`);
}

function parsePackageDump(dump, pkg) {
  const start = dump.indexOf(`Package [${pkg}]`);
  let block = start >= 0 ? dump.slice(start) : "";
  const end = block.indexOf("\n\n"); if (end > 0) block = block.slice(0, end);
  const get = (re) => block.match(re)?.[1]?.trim();
  const perms = []; let inRuntime = false;
  for (const line of block.split("\n")) {
    if (/^\s*runtime permissions:/.test(line)) { inRuntime = true; continue; }
    if (!inRuntime) continue;
    const m = line.match(/^\s+([\w.]+): granted=(true|false)(?:, flags=\[\s*(.*?)\s*\])?/);
    if (m) perms.push({ name: m[1], granted: m[2] === "true", flags: m[3] || "" });
    else inRuntime = false;
  }
  return {
    versionName: get(/versionName=(\S+)/), versionCode: get(/versionCode=(\d+)/),
    minSdk: get(/minSdk=(\d+)/), targetSdk: get(/targetSdk=(\d+)/),
    firstInstall: get(/firstInstallTime=([^\n]+)/), lastUpdate: get(/lastUpdateTime=([^\n]+)/),
    installer: get(/installerPackageName=(\S+)/),
    enabledState: Number(get(/User 0:[^\n]*?enabled=(\d)/) ?? 0), // 2/3 = disabled
    system: /pkgFlags=\[[^\]]*\bSYSTEM\b/.test(block),
    perms,
  };
}

const statCard = (k, v) => el("div", { className: "stat" }, el("div", { className: "k", textContent: k }), el("div", { className: "v", textContent: v ?? "—" }));
const shortPerm = (p) => p.replace(/^android\.permission\./, "").replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

async function openAppDetail(a) {
  selectedApp = a; renderApps();
  const box = $("appDetail");
  box.hidden = false;
  box.replaceChildren(loadingBox(`Loading ${appMeta.get(a.pkg)?.label || a.pkg}…`));
  box.scrollIntoView({ block: "start", behavior: document.documentElement.dataset.motion === "reduce" ? "auto" : "smooth" });
  const info = parsePackageDump(await sh(`dumpsys package ${shQuote(a.pkg)}`), a.pkg);
  if (selectedApp !== a) return;
  if (info.versionName) a.version = info.versionName;
  const disabled = disabledSet.has(a.pkg) || info.enabledState === 2 || info.enabledState === 3;
  const refresh = () => openAppDetail(a).catch(showError);

  const close = el("button", { className: "btn sm", textContent: "Close", type: "button" });
  close.onclick = () => { box.hidden = true; selectedApp = null; renderApps(); };
  const badges = [];
  if (disabled) badges.push(el("span", { className: "badge", textContent: "disabled" }));
  if (info.system) badges.push(el("span", { className: "badge neutral", textContent: "system" }));
  const title = appIdent(a.pkg, { large: true, badges });
  const head = el("div", { className: "toolbar" }, title, el("span", { style: "flex:1" }), close);

  const stats = el("div", { className: "grid" },
    statCard("Version", info.versionName ? `${info.versionName}${info.versionCode ? ` (${info.versionCode})` : ""}` : null),
    statCard("Target / min SDK", info.targetSdk ? `API ${info.targetSdk} / ${info.minSdk ?? "?"}` : null),
    statCard("Installed", info.firstInstall),
    statCard("Updated", info.lastUpdate),
    statCard("Installed by", info.installer && info.installer !== "null" ? info.installer : "Unknown / sideloaded"),
  );

  const actions = el("div", { className: "toolbar", style: "margin-top:14px" },
    actionBtn("Open", "Opening…", () => launchApp(a)),
    actionBtn("Force stop", "Stopping…", async () => {
      await sh(`am force-stop ${shQuote(a.pkg)}`); toast(`Stopped ${a.pkg}`);
    }),
    actionBtn("Clear data", "Clearing…", async () => {
      const out = await sh(`pm clear ${shQuote(a.pkg)}`);
      if (!/Success/.test(out)) throw new Error(`Clear data failed: ${pmError(out)}`);
      toast(`Cleared all data for ${a.pkg}`);
    }, { danger: true, confirm: { title: `Clear all data for ${appMeta.get(a.pkg)?.label || a.pkg}?`, body: "Its settings, accounts, logins and files kept inside the app are erased, as if it had just been installed. This can't be undone.", confirm: "Clear data" } }),
    disabled
      ? actionBtn("Enable", "Enabling…", async () => {
          const out = await sh(`pm enable ${shQuote(a.pkg)}`);
          if (!/new state/i.test(out)) throw new Error(`Enable failed: ${pmError(out)}`);
          disabledSet.delete(a.pkg); toast(`Enabled ${a.pkg}`); refresh();
        })
      : actionBtn("Disable", "Disabling…", async () => {
          const out = await sh(`pm disable-user --user 0 ${shQuote(a.pkg)}`);
          if (!/new state/i.test(out)) throw new Error(`Disable failed: ${pmError(out)}`);
          disabledSet.add(a.pkg); toast(`Disabled ${a.pkg} — it's hidden and can't run until re-enabled`); refresh();
        }, { danger: true, confirm: { title: `Disable ${appMeta.get(a.pkg)?.label || a.pkg}?`, body: "It stays installed, but it can't run and its icon is hidden until you enable it again here.", confirm: "Disable" } }),
    actionBtn("Show on phone", "…", async () => {
      await sh(`am start -a android.settings.APPLICATION_DETAILS_SETTINGS -d ${shQuote("package:" + a.pkg)}`);
      toast("Opened the app's settings page on the phone");
    }),
    actionBtn("Export APK", "Pulling…", () => exportApk(a)),
    actionBtn(info.system ? "Uninstall (for user)" : "Uninstall", "Removing…", async () => {
      await uninstall(a, info.system);
      box.hidden = true; selectedApp = null; renderApps();
    }, { danger: true, confirm: { title: `Uninstall ${appMeta.get(a.pkg)?.label || a.pkg}?`, confirm: "Uninstall",
      body: info.system ? "It is removed for you only. The phone keeps its built-in copy, so it can be put back later (Debloat page, or a factory reset)." : "The app and everything it keeps on the phone are removed. This can't be undone." } }),
  );

  const permsTitle = el("h2", { textContent: `Runtime permissions (${info.perms.filter((p) => p.granted).length} of ${info.perms.length} granted)`, style: "margin-top:18px" });
  const perms = el("div", { className: "perms" });
  for (const p of info.perms) {
    const fixed = /SYSTEM_FIXED|POLICY_FIXED/.test(p.flags);
    const sw = makeSwitch(p.granted, async (on) => {
      const out = (await sh(`pm ${on ? "grant" : "revoke"} ${shQuote(a.pkg)} ${shQuote(p.name)}`)).trim();
      if (out) throw new Error(`Couldn't ${on ? "grant" : "revoke"} ${shortPerm(p.name)}: ${pmError(out)}`);
      p.granted = on; toast(`${on ? "Granted" : "Revoked"} ${shortPerm(p.name)}`);
      return on;
    });
    if (fixed) { sw.disabled = true; sw.title = "Fixed by the system or a device policy"; }
    perms.append(el("div", { className: "ctl" },
      el("div", {}, el("div", { textContent: shortPerm(p.name) }), el("div", { className: "sub mono", textContent: p.name })), sw));
  }
  if (!info.perms.length) perms.append(el("div", { className: "muted", textContent: "This app has no runtime permissions to manage." }));

  box.replaceChildren(head, stats, actions, permsTitle, perms);
}

async function exportApk(a) {
  const blob = await withSync((s) => readAll(s.read(a.path)));
  download(new Blob([blob], { type: "application/vnd.android.package-archive" }), `${a.pkg}.apk`);
  toast(`Saved ${a.pkg}.apk (${fmtSize(blob.size)})`);
}
async function uninstall(a, isSystem) {
  // System apps can't be removed without root; "--user 0" removes them for the current user only
  // (restore later with: cmd package install-existing <pkg>).
  const out = (await sh(`pm uninstall ${isSystem ? "--user 0 " : ""}${shQuote(a.pkg)}`)).trim();
  if (!/Success/.test(out)) throw new Error(`Uninstall failed: ${pmError(out)}`);
  toast(`Uninstalled ${a.pkg}`);
  apps = apps.filter((x) => x !== a); renderApps();
}

// ---------- install: preview first, then install (single APK or split bundle) ----------
// Accepts .apk, several split .apk files at once, or .apks / .xapk / .apkm bundles.
// The app's details are read from the file itself (src/apk.js) and shown before anything is installed.
const drop = $("apkDrop");
const dropIdle = () => drop.replaceChildren("Drop an ", el("b", { textContent: ".apk" }), " or a split bundle (", el("b", { textContent: ".apks / .xapk / .apkm" }), ") here, or click to choose");
dropIdle();
drop.addEventListener("click", () => $("apkInput").click());
$("apkInput").addEventListener("change", (e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) previewInstall(f); });
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault(); drop.classList.remove("over");
  const files = [...e.dataTransfer.files];
  if (files.length) previewInstall(files);
});

let deviceFacts = null; // { sdk, abis[] } for the connected phone
async function getDeviceFacts() {
  if (deviceFacts?.serial === adb.serial) return deviceFacts;
  const [sdk, abilist, abi] = await Promise.all([sh("getprop ro.build.version.sdk"), sh("getprop ro.product.cpu.abilist"), sh("getprop ro.product.cpu.abi")]);
  const abis = abilist.trim() ? abilist.trim().split(",") : [abi.trim()].filter(Boolean);
  return (deviceFacts = { serial: adb.serial, sdk: Number(sdk.trim()) || 0, abis });
}

let pendingInstall = null;
// The picked APKs (and any game data) are held in memory until they're installed or set aside: also on
// leaving the Apps page and on disconnect, as they can be hundreds of MB.
function dropPendingInstall() {
  if (!pendingInstall || pendingInstall.installing) return;
  pendingInstall = null;
  $("installPreview").hidden = true; $("installPreview").replaceChildren();
}
async function previewInstall(files) {
  if (!adb) return;
  clearError();
  const box = $("installPreview");
  drop.textContent = `Reading ${files.length === 1 ? files[0].name : files.length + " files"}…`;
  let pkg;
  try {
    pkg = await openPackageFiles(files);
  } catch (e) { dropIdle(); return showError(e); }
  dropIdle();
  const dev = await getDeviceFacts();
  const { info } = pkg;
  const pick = selectSplits(pkg.parts, dev.abis);
  pendingInstall = { pkg, pick };

  // What's on the phone now?
  let installed = null;
  if (info.package) {
    const d = await sh(`dumpsys package ${shQuote(info.package)}`).catch(() => "");
    const p = parsePackageDump(d, info.package);
    if (p.versionCode) installed = { versionName: p.versionName, versionCode: Number(p.versionCode) };
  }
  // Single APKs carry their own native libraries; check them against the phone's CPU too.
  const libAbis = pkg.parts.length === 1 ? pkg.parts[0].abis : [];
  const abiMismatch = libAbis.length > 0 && !libAbis.some((a) => dev.abis.includes(a));

  const warnings = [];
  if (info.minSdk && dev.sdk && info.minSdk > dev.sdk) warnings.push(`Needs Android API ${info.minSdk}; this phone has API ${dev.sdk}. The install will fail.`);
  if (pick.needsAbi || abiMismatch) warnings.push(`Built for ${(libAbis.length ? libAbis : pick.skipped.map((p) => p.split)).join(", ")}; this phone's CPU is ${dev.abis.join(", ")}. The install will probably fail.`);
  if (installed && info.versionCode != null && info.versionCode < installed.versionCode) warnings.push(`This is older than the installed version (${installed.versionName || installed.versionCode}). Android refuses downgrades; uninstall the app first (which deletes its data).`);
  if (info.targetSdk && dev.sdk >= 34 && info.targetSdk < 23) warnings.push(`Targets a very old Android version (API ${info.targetSdk}); Android 14+ blocks installing it.`);

  const icon = el("div", { className: "app-icon" });
  if (info.icon) { const img = el("img", { alt: "" }); img.src = URL.createObjectURL(info.icon); img.onload = () => URL.revokeObjectURL(img.src); icon.append(img); }
  else icon.textContent = (info.label || info.package || "?").trim().charAt(0).toUpperCase();

  const title = el("div", { style: "min-width:0;flex:1" },
    el("h2", { textContent: info.label || info.package || "Unknown app", style: "margin:0" }),
    el("div", { className: "mono muted", textContent: info.package || "" }));
  const head = el("div", { className: "toolbar", style: "align-items:center" }, icon, title);

  const verText = `${info.versionName || "?"}${info.versionCode != null ? ` (${info.versionCode})` : ""}`;
  const stats = el("div", { className: "grid" },
    statCard("Version", verText),
    statCard("On the phone", installed ? `${installed.versionName || "?"} (${installed.versionCode}) → ${installed.versionCode === info.versionCode ? "reinstall" : installed.versionCode < (info.versionCode ?? 0) ? "update" : "downgrade"}` : "Not installed"),
    statCard("Needs", info.minSdk ? `Android API ${info.minSdk}+` : null),
    statCard("Targets", info.targetSdk ? `API ${info.targetSdk}` : null),
    statCard("Files", pkg.parts.length > 1
      ? `${pick.chosen.length} of ${pkg.parts.length} splits${pick.abi ? ` · ${pick.abi}` : ""} · ${fmtSize(pick.chosen.reduce((n, p) => n + p.size, 0))}`
      : `${pkg.sourceName} · ${fmtSize(pkg.parts[0].size)}`),
  );
  if (pkg.obb.length) stats.append(statCard("Game data (OBB)", `${pkg.obb.length} file${pkg.obb.length > 1 ? "s" : ""} · ${fmtSize(pkg.obb.reduce((n, o) => n + o.bytes.byteLength, 0))}`));

  const warnBox = el("div");
  for (const w of warnings) warnBox.append(el("div", { className: "notice", textContent: w, style: "margin:12px 0 0" }));

  const perms = info.permissions.map((p) => ({ full: p, short: p.replace(/^android\.permission\./, "") }));
  const sensitive = perms.filter((p) => p.full.startsWith("android.permission.") && SENSITIVE_PERMISSIONS.has(p.short));
  const permBox = el("details", { style: "margin-top:14px" },
    el("summary", { textContent: `${perms.length} permission${perms.length === 1 ? "" : "s"}${sensitive.length ? ` · ${sensitive.length} sensitive` : ""}` }));
  const chips = el("div", { className: "chips" });
  for (const p of [...sensitive, ...perms.filter((p) => !sensitive.includes(p))]) {
    chips.append(el("span", { className: "chip" + (sensitive.includes(p) ? " warn" : ""), textContent: p.full.startsWith("android.permission.") ? shortPerm(p.full) : p.full, title: p.full }));
  }
  permBox.append(chips);

  const cancel = el("button", { className: "btn", textContent: "Cancel", type: "button" });
  cancel.onclick = () => { box.hidden = true; pendingInstall = null; };
  const go = el("button", { className: "btn primary", textContent: installed ? (installed.versionCode === info.versionCode ? "Reinstall" : "Update") : "Install", type: "button" });
  go.onclick = async () => {
    const job = pendingInstall; if (!job) return;
    job.installing = true;
    busy(go, true, "Installing…"); cancel.disabled = true;
    const bar = createProgress({ el, fmtSize });
    go.parentElement.before(bar.node); bar.node.style.marginTop = "14px";
    try { await runInstall(job, (t, done, total) => bar.update(t, done, total)); box.hidden = true; pendingInstall = null; }
    catch (e) { showError(e); }
    finally { job.installing = false; bar.node.remove(); if (go.isConnected) { busy(go, false); cancel.disabled = false; } }
  };
  box.replaceChildren(head, stats, warnBox, permBox, el("div", { className: "toolbar", style: "margin:16px 0 0" }, go, cancel));
  box.hidden = false;
  box.scrollIntoView({ block: "start", behavior: document.documentElement.dataset.motion === "reduce" ? "auto" : "smooth" });
}

async function runInstall({ pkg, pick }, progress) {
  const dir = `/data/local/tmp/andromon-${Date.now()}`;
  const parts = pick.chosen;
  const label = pkg.info.label || pkg.info.package;
  try {
    await sh(`mkdir -p ${shQuote(dir)}`);
    const remote = [];
    // progress(text, done, total): the bytes copied to the phone so far, for the progress bar.
    const upTotal = parts.reduce((n, p) => n + (p.bytes?.byteLength ?? p.size ?? 0), 0);
    let up = 0;
    for (const [i, p] of parts.entries()) {
      const what = `Copying ${label} to the phone${parts.length > 1 ? ` (part ${i + 1} of ${parts.length})` : ""}`;
      progress(what, up, upTotal);
      const path = `${dir}/${i}.apk`;
      await withSync((s) => s.write({ filename: path, file: countBytes(new Blob([p.bytes]).stream(), (b) => { up += b; progress(what, up, upTotal); }), permission: 0o644 }));
      remote.push({ path, size: p.size, name: `${i}_${(p.split || "base").replace(/[^\w.-]/g, "_")}` });
    }
    progress(`Installing ${label}…`);
    if (remote.length === 1) {
      const out = (await sh(`pm install -r ${shQuote(remote[0].path)}`)).trim();
      if (!/Success/.test(out)) throw new Error(`Install failed: ${out}`);
    } else {
      // Split APKs go in one install session (the same thing `adb install-multiple` does).
      const total = remote.reduce((n, r) => n + r.size, 0);
      const created = await sh(`pm install-create -r -S ${total}`);
      const session = created.match(/\[(\d+)\]/)?.[1];
      if (!session) throw new Error(`Install failed: ${created.trim()}`);
      try {
        for (const r of remote) {
          const out = await sh(`pm install-write -S ${r.size} ${session} ${shQuote(r.name)} ${shQuote(r.path)}`);
          if (!/Success/i.test(out)) throw new Error(`Install failed while copying ${r.name}: ${out.trim()}`);
        }
        const out = (await sh(`pm install-commit ${session}`)).trim();
        if (!/Success/.test(out)) throw new Error(`Install failed: ${out}`);
      } catch (e) {
        sh(`pm install-abandon ${session}`).catch(() => {});
        throw e;
      }
    }
    // Game data that ships next to the app (.xapk): Android/obb/<package>/...
    const obbTotal = pkg.obb.reduce((n, o) => n + (o.bytes?.byteLength ?? 0), 0);
    let obbDone = 0;
    for (const [i, o] of pkg.obb.entries()) {
      const rel = o.path.split("/").filter((x) => x && x !== "." && x !== "..").join("/");
      if (!/^Android\/obb\//i.test(rel)) continue;
      const what = `Copying game data${pkg.obb.length > 1 ? ` (${i + 1} of ${pkg.obb.length})` : ""}`;
      progress(what, obbDone, obbTotal);
      const target = "/sdcard/" + rel;
      await sh(`mkdir -p ${shQuote(target.replace(/\/[^/]+$/, ""))}`);
      await withSync((s) => s.write({ filename: target, file: countBytes(new Blob([o.bytes]).stream(), (b) => { obbDone += b; progress(what, obbDone, obbTotal); }), permission: 0o660 }));
    }
    toast(`Installed ${label}`);
    loadApps().catch(showError);
  } finally {
    sh(`rm -rf ${shQuote(dir)}`).catch(() => {});
  }
}

// ---------- files ----------
// The Files page lives in ./files.js (set up at the end of this file).
let filesTab = null;

// ---------- controls (quick settings, sound, display, buttons, power) ----------
// The Controls page lives in ./controls.js (set up at the end of this file).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let controlsTab = null;
function loadControls() { return controlsTab?.load(); }

// ---------- companion app link ----------
// The companion (../android) runs a foreground service with an abstract Unix socket. We reach it
// through ADB with "localabstract:<name>" — over the USB cable only, nothing listens on Wi‑Fi.
// It only accepts connections from adbd (shell uid), so other apps on the phone can't use it.
const COMPANION_PKG = "dev.andromon.companion";
// The same app installed under the product's old name (Droid Desk Companion); replaced by the one above.
const LEGACY_COMPANION_PKG = "dev.droiddesk.companion";
const COMPANION_SOCKET = "andromon_companion";
const COMPANION_VERSION = 40; // keep in sync with versionCode in android/app/build.gradle.kts
let companionInfo = null;

class CompanionUnavailable extends Error {
  constructor(msg = "The companion app isn't running", cause) { super(msg, cause ? { cause } : undefined); }
}
// The person pressed Stop on the phone (PC link screen, its notification or tile). Andromon then
// doesn't start the link again by itself: it waits until they press Start on the phone.
class CompanionPaused extends CompanionUnavailable {
  constructor() { super("The PC link is stopped on the phone. To use it again, open Andromon Companion on the phone and tap Start on the PC link screen."); this.paused = true; }
}
// Asks the companion whether the person stopped the link (LinkStateReceiver, companion 33+; older
// ones don't answer, which reads as "not stopped").
async function companionPausedOnPhone() {
  const out = await sh(`am broadcast -n ${COMPANION_PKG}/.LinkStateReceiver 2>/dev/null`).catch(() => "");
  return /data="paused"/.test(out);
}

function companionCall(method, params = {}) { return track(() => companionCallRaw(method, params)); }
async function companionCallRaw(method, params) {
  let socket;
  try { socket = await adb.createSocket(`localabstract:${COMPANION_SOCKET}`); }
  catch (e) { throw new CompanionUnavailable(undefined, e); } // e: why adb couldn't open it (kept for the console)
  try {
    const writer = socket.writable.getWriter();
    await writer.write(new TextEncoder().encode(JSON.stringify({ id: 1, method, params }) + "\n"));
    writer.releaseLock();
    const text = await (await readAll(socket.readable)).text();
    if (!text.trim()) throw new CompanionUnavailable("The companion closed the connection");
    const resp = JSON.parse(text);
    if (resp.error) throw new Error(resp.error);
    return resp.result;
  } finally {
    try { await socket.close(); } catch {}
  }
}

// The companion's PC link screen names the computer it is linked to: told once per phone connection.
// Companions before version 32 answer "Unknown method", which is fine.
const helloSent = new WeakSet();
function sayHello() {
  const a = adb;
  if (!a || helloSent.has(a)) return;
  helloSent.add(a);
  const me = globalThis.andromon?.app?.computer?.() || Promise.resolve({ name: "", os: /Mac/.test(navigator.platform) ? "macOS" : /Win/.test(navigator.platform) ? "Windows" : "Linux", app: "web" });
  me.then((c) => companionCall("link.hello", { computer: c.name || "", os: c.os || "", app: `Andromon ${c.app || ""}`.trim(), ...phoneAccent() })).catch((e) => { if (e instanceof CompanionUnavailable) helloSent.delete(a); }); // not running yet: try again next call
}
// The colour theme (Settings › Appearance), so the companion can use the same colours. It follows it
// unless the person picked a theme on the phone. Older companions ignore it.
function phoneAccent() {
  let accent = "lime", accentColor = "";
  try { accent = localStorage.getItem("andromon.accent") || "lime"; accentColor = localStorage.getItem("andromon.accentColor") || ""; } catch {}
  if (accent === "custom" && !/^#[0-9a-f]{6}$/i.test(accentColor)) accent = "lime"; // what renderer/theme.js shows then
  return { accent, accentColor };
}
// Changed while a phone is connected (src/settings.js sends "andromon:accent"; the colour picker sends
// many while dragging): tell a running companion once it settles. Not running: the next hello tells it.
let accentTimer = 0;
addEventListener("andromon:accent", () => {
  clearTimeout(accentTimer);
  accentTimer = setTimeout(() => { if (adb && helloSent.has(adb)) companionCall("link.accent", phoneAccent()).catch(() => {}); }, 500);
});
// Call the companion, restarting it once if it stopped (it exits after 15 idle minutes).
async function cc(method, params) {
  sayHello();
  try { return await companionCall(method, params); }
  catch (e) {
    if (!(e instanceof CompanionUnavailable)) throw e;
    companionInfo = await startCompanion(() => {});
    return companionCall(method, params);
  }
}

async function companionStatus() {
  try {
    const info = await companionCall("info");
    if (info.version >= COMPANION_VERSION) sayHello();
    return { state: info.version >= COMPANION_VERSION ? "ready" : "outdated", info };
  } catch (e) { if (!(e instanceof CompanionUnavailable)) throw e; }
  const path = (await sh(`pm path ${COMPANION_PKG}`)).trim();
  if (!path.startsWith("package:")) return { state: "missing" };
  const v = Number((await sh(`dumpsys package ${COMPANION_PKG}`)).match(/versionCode=(\d+)/)?.[1] || 0);
  return { state: v >= COMPANION_VERSION ? "stopped" : "outdated" };
}

async function installCompanion(progress) {
  progress("Uploading companion app…");
  const res = await fetch("companion.apk");
  if (!res.ok) throw new Error("companion.apk is missing from this build of Andromon (run: npm run build:companion)");
  const apk = await res.blob();
  const tmp = "/data/local/tmp/andromon-companion.apk";
  await withSync((s) => s.write({ filename: tmp, file: apk.stream(), permission: 0o644 }));
  progress("Installing…");
  // -g grants the runtime permissions. Installing from adb also allow-lists the "restricted"
  // SMS / call-log permissions, which Android refuses for APKs installed by tapping.
  let out = await sh(`pm install -r -g ${tmp}`);
  if (/UPDATE_INCOMPATIBLE|signatures do not match/i.test(out)) {
    // Built with a different signing key (e.g. another PC): replace it. The companion stores no data.
    await sh(`pm uninstall ${COMPANION_PKG}`);
    out = await sh(`pm install -r -g ${tmp}`);
  }
  sh(`rm -f ${tmp}`).catch(() => {});
  if (!/Success/.test(out)) {
    throw new Error(`Couldn't install the companion: ${pmError(out)}. On Xiaomi/Oppo/Vivo, turn on "Install via USB" in Developer options.`);
  }
  // The companion's Cleaner needs two special accesses that -g doesn't cover: "All files access"
  // (to find junk on shared storage / SD cards) and "Usage access" (to size app caches). Without
  // them the phone screen asks the person instead, so failures here are fine.
  await sh(`appops set --uid ${COMPANION_PKG} MANAGE_EXTERNAL_STORAGE allow`).catch(() => {});
  await sh(`appops set ${COMPANION_PKG} GET_USAGE_STATS allow`).catch(() => {});
  // Battery health: Android 14's own wear figure is only given to apps holding BATTERY_STATS.
  await sh(`pm grant ${COMPANION_PKG} android.permission.BATTERY_STATS 2>/dev/null`).catch(() => {});
  await sh(`appops set ${COMPANION_PKG} WRITE_SMS allow`).catch(() => {}); // Messages › Restore: only the default SMS app may write otherwise
  // Find my phone: its "Found it" screen may open over the lock screen (an app-op on Android 14+).
  await sh(`appops set ${COMPANION_PKG} USE_FULL_SCREEN_INTENT allow 2>/dev/null`).catch(() => {});
}

async function waitForCompanion(tries, gap) {
  for (let i = 0; i < tries; i++) {
    await wait(gap);
    try { return await companionCall("info"); } catch (e) { if (!(e instanceof CompanionUnavailable)) throw e; }
  }
  return null;
}

async function startCompanion(progress) {
  if (await companionPausedOnPhone()) throw new CompanionPaused();
  progress("Starting companion…");
  await sh(`am start-foreground-service -n ${COMPANION_PKG}/.CompanionService`).catch(() => {});
  let info = await waitForCompanion(8, 300);
  if (!info) {
    // Fallback: open the companion's screen; it starts the service from the foreground and hides itself.
    await sh(`am start -n ${COMPANION_PKG}/.MainActivity --ez autostart true`);
    info = await waitForCompanion(15, 400);
  }
  if (!info) throw new Error("The companion app didn't start. Open “Andromon Companion” on the phone once, then try again.");
  return info;
}

async function ensureCompanion(progress = () => {}) {
  const st = await companionStatus();
  if (st.state !== "ready" && st.state !== "stopped") await installCompanion(progress);
  const info = st.state === "ready" ? st.info : await startCompanion(progress);
  await removeLegacyCompanion(progress);
  return info;
}

// Takes the old Droid Desk Companion off the phone once Andromon Companion is there, so the phone
// doesn't run two copies (two notification listeners, two services, two sets of tiles). Checked when a
// phone connects and after the companion is installed; never leaves a phone without a companion.
const legacyChecked = new WeakSet();
async function removeLegacyCompanion(progress = () => {}) {
  if (!adb || legacyChecked.has(adb)) return;
  const installed = async (pkg) => (await sh(`pm path ${pkg}`).catch(() => "")).trim().startsWith("package:");
  if (!(await installed(LEGACY_COMPANION_PKG))) { legacyChecked.add(adb); return; }
  if (!(await installed(COMPANION_PKG))) return; // not yet: the old one stays until the new one is installed
  legacyChecked.add(adb);
  progress("Removing the old Droid Desk Companion…");
  await sh(`pkill -f '${LEGACY_COMPANION_PKG}.ShellHelpe[r]'; pm uninstall ${LEGACY_COMPANION_PKG}`).catch(() => {});
  toast("Removed the old Droid Desk Companion. Andromon Companion replaces it.");
}

// For features outside the companion's own tabs (backup, automatic photo copy): is the companion
// usable right now? Starts it when it is only stopped; never installs or updates it.
async function companionAvailable() {
  if (!adb) return false;
  if (companionInfo) return true;
  const st = await companionStatus();
  if (st.state === "ready") companionInfo = st.info;
  else if (st.state === "stopped") companionInfo = await startCompanion(() => {});
  return !!companionInfo;
}


// Shows the panel's content once the companion is ready, or an install card if it isn't.
async function withCompanion(gate, main, load) {
  if (!adb) return;
  if (!companionInfo) {
    gate.hidden = false; main.hidden = true;
    gate.replaceChildren(loadingBox("Checking companion app…"));
    const st = await companionStatus();
    if (st.state === "ready") companionInfo = st.info;
    else if (st.state === "stopped") {
      gate.replaceChildren(loadingBox("Starting companion app on the phone…"));
      companionInfo = await startCompanion(() => {});
    } else return showCompanionGate(gate, main, st.state, load);
  }
  gate.hidden = true; main.hidden = false;
  await load();
}

function showCompanionGate(gate, main, state, load) {
  gate.hidden = false; main.hidden = true;
  const status = el("span", { className: "muted" });
  const btn = el("button", { className: "btn primary", type: "button", textContent: state === "outdated" ? "Update companion" : "Install companion" });
  btn.onclick = async () => {
    busy(btn, true, "Working…"); clearError();
    try {
      companionInfo = await ensureCompanion((m) => { status.textContent = m; });
      toast("Companion ready");
      await withCompanion(gate, main, load);
    } catch (e) { showError(e); status.textContent = ""; }
    finally { if (btn.isConnected) busy(btn, false); }
  };
  const li = (t) => el("li", { textContent: t });
  gate.replaceChildren(
    el("h2", { textContent: state === "outdated" ? "Update the Andromon Companion" : "This needs the Andromon Companion" }),
    el("p", { className: "muted", textContent: "Android only lets apps on the phone read messages, contacts, the call log and the photo/music library, so Andromon installs a small helper app (about 200 KB) over USB." }),
    el("ul", { className: "muted" },
      li("It talks to this computer over the USB cable only. No internet, no accounts. (Its optional Wi‑Fi receive is off unless you turn it on, on the phone.)"),
      li("It gets access to SMS, contacts, call log, calendar, photos, videos and music. You'll see a “Connected to Andromon” notification while it runs."),
      li("It stops by itself after 15 minutes without use. Remove it any time from the Apps tab.")),
    el("div", { className: "toolbar", style: "margin:12px 0 0" }, btn, status),
  );
}

function needPermission(key, what) {
  if (companionInfo?.permissions && companionInfo.permissions[key] === false) {
    throw new Error(`The companion doesn't have ${what} access. Remove “Andromon Companion” from the phone (Apps tab → dev.andromon.companion → Uninstall), then open this tab again so Andromon reinstalls it with access.`);
  }
}

// ---------- shared formatting / export helpers ----------
// csvCell, toCsv, xmlAttr, the vCard reader/writer and the backup file formats live in ./pdata.js
// (no DOM in there, so node can test them).

// ---------- contacts (shared by Messages for names) ----------
let contactsCache = null, contactNames = new Map();
function indexContactNames() {
  contactNames = new Map();
  for (const c of contactsCache || []) for (const p of c.phones) {
    const d = digits(p.number);
    if (d.length >= 6 && !contactNames.has(d)) contactNames.set(d, c.name);
  }
}
const nameFor = (addr) => contactNames.get(digits(addr)) || "";
async function fetchContacts() {
  contactsCache = await cc("contacts.list");
  indexContactNames();
}

// ---------- messages ----------
// SMS and MMS together, grouped by the phone's thread id. MMS (pictures, group texts) can be read
// and saved here; sending MMS is not supported, so a reply is always a plain SMS to one number.
let smsList = null, mmsList = [], mmsNote = "", threads = [], currentThread = null;
$("msgSearch").addEventListener("input", () => renderThreads());
$("msgReload").addEventListener("click", () => loadMessages(true).catch(showError));
$("msgNew").addEventListener("click", () => { currentThread = null; renderThreads(); renderNewMessage(); });
$("msgExportXml").addEventListener("click", () => {
  if (!smsList) return;
  const xml = buildSmsXml({ sms: smsList, mms: mmsList, nameFor, fmtDate: (d) => fmtDate(d, true) });
  download(new Blob([xml], { type: "application/xml" }), `sms-backup-${stamp()}.xml`);
  toast(`Exported ${smsList.length} text messages` + (mmsList.length ? ` and ${mmsList.length} MMS (text only, without attachments)` : ""));
});
$("msgExportCsv").addEventListener("click", () => {
  if (!smsList) return;
  const all = [...smsList, ...mmsList].sort((a, b) => b.date - a.date);
  const csv = toCsv(["Date", "Direction", "Number", "Contact", "Message"], all.map((m) => {
    const who = m.mms ? mmsPeople(m) : [m.address];
    const text = m.mms ? [m.subject, m.body, m.parts.length ? `[${m.parts.length} attachment${m.parts.length === 1 ? "" : "s"}]` : ""].filter(Boolean).join(" ") : m.body;
    return [new Date(m.date).toISOString(), m.type === 1 ? "received" : "sent", who.join("; "), who.map(nameFor).filter(Boolean).join("; "), text];
  }));
  download(new Blob(["﻿" + csv], { type: "text/csv" }), `sms-${stamp()}.csv`);
});
$("msgRestore").addEventListener("click", () => $("msgRestoreInput").click());
$("msgRestoreInput").addEventListener("change", async (e) => {
  const file = e.target.files[0]; e.target.value = "";
  if (file) showSmsRestore(file).catch(showError);
});

async function loadMessages(force = false) {
  await withCompanion($("msgGate"), $("msgMain"), async () => {
    needPermission("READ_SMS", "SMS");
    if (smsList && !force) { renderThreads(); return renderThread(); }
    $("threadList").replaceChildren(loadingBox("Loading messages…"));
    mmsNote = "";
    const [list, mms] = await Promise.all([
      cc("sms.list"),
      cc("mms.list").catch((e) => {
        console.warn("MMS:", e);
        mmsNote = /Unknown method/.test(e?.message) ? "update the companion to see pictures and group messages" : "pictures and group messages couldn't be read";
        return [];
      }),
      contactsCache ? null : fetchContacts().catch(() => {}),
    ]);
    smsList = list;
    mmsList = (Array.isArray(mms) ? mms : []).map((m) => ({ ...m, mms: true, body: m.text || "", subject: m.subject || "", parts: Array.isArray(m.parts) ? m.parts : [], to: Array.isArray(m.to) ? m.to : [], recipients: Array.isArray(m.recipients) ? m.recipients : [] }));
    const map = new Map();
    for (const m of [...smsList, ...mmsList]) {
      let t = map.get(m.thread);
      if (!t) map.set(m.thread, (t = { id: m.thread, address: "", people: [], group: false, msgs: [] }));
      t.msgs.push(m);
    }
    threads = [...map.values()];
    for (const t of threads) {
      t.msgs.sort((a, b) => b.date - a.date); // newest first
      t.people = threadPeople(t.msgs);
      t.group = t.people.length > 1;
      t.address = t.people[0] || t.msgs.find((m) => !m.mms)?.address || "";
    }
    threads.sort((a, b) => b.msgs[0].date - a.msgs[0].date);
    if (currentThread) currentThread = threads.find((t) => t.id === currentThread.id || (!t.group && digits(t.address) === digits(currentThread.address))) || null;
    renderThreads(); renderThread();
  });
}

const threadTitle = (t) => (t.people.length ? t.people : [t.address]).map((a) => nameFor(a) || a).filter(Boolean).join(", ") || "(unknown)";
const partsLabel = (m) => !m.parts?.length ? "" : m.parts.every((p) => /^image\//.test(p.mime)) ? (m.parts.length > 1 ? `${m.parts.length} pictures` : "Picture") : (m.parts.length > 1 ? `${m.parts.length} attachments` : "Attachment");
function msgPreview(t, m) {
  const who = m.type !== 1 ? "You: " : t.group && m.mms && m.from ? `${nameFor(m.from) || m.from}: ` : "";
  return who + (m.body || (m.mms ? m.subject || partsLabel(m) || "Multimedia message" : ""));
}

function renderThreads() {
  if (!smsList) return;
  const q = $("msgSearch").value.trim().toLowerCase();
  const has = (s) => String(s || "").toLowerCase().includes(q);
  const list = threads.filter((t) => !q || has(t.address) || t.people.some((a) => has(a) || has(nameFor(a))) ||
    t.msgs.some((m) => has(m.body) || (m.mms && (has(m.subject) || m.parts.some((p) => has(p.name))))));
  $("msgCount").textContent = `${smsList.length} text messages${mmsList.length ? ` · ${mmsList.length} MMS` : ""} · ${threads.length} conversations` + (mmsNote ? ` (${mmsNote})` : "");
  const items = list.slice(0, 500).map((t) => {
    const last = t.msgs[0];
    const b = el("button", { className: "thread-item" + (currentThread === t ? " on" : ""), type: "button" },
      el("div", { className: "t" }, el("span", { textContent: (t.group ? "👥 " : "") + threadTitle(t) }), el("span", { className: "muted small", textContent: fmtDate(last.date) })),
      el("div", { className: "s", textContent: msgPreview(t, last) }));
    b.onclick = () => { currentThread = t; renderThreads(); renderThread(); };
    return b;
  });
  $("threadList").replaceChildren(...(items.length ? items : [emptyBox(q ? "No matches" : "No messages")]));
}

function renderThread() {
  const t = currentThread, view = $("threadView");
  if (!t) return view.replaceChildren(emptyBox("Select a conversation, or start a new message"));
  if (!t.msgs) return; // a message was just sent to a new number; the list is reloading
  const name = nameFor(t.address);
  const head = el("div", { className: "thread-head" }, el("span", { textContent: threadTitle(t) }),
    t.group ? el("span", { className: "muted small", textContent: `  group · ${t.people.length} people`, title: t.people.join("\n") })
      : name ? el("span", { className: "muted small", textContent: "  " + t.address }) : "");
  const bubbles = el("div", { className: "bubbles" });
  for (const m of [...t.msgs].reverse()) {
    const note = m.type === 5 ? " · failed" : m.type === 3 ? " · draft" : m.type === 4 || m.type === 6 ? " · sending" : "";
    if (m.mms) bubbles.append(mmsBubble(t, m, note));
    else bubbles.append(el("div", { className: "bubble" + (m.type === 1 ? "" : " out") }, m.body, el("span", { className: "when", textContent: fmtDate(m.date, true) + note })));
  }
  view.replaceChildren(head, bubbles, t.group ? groupReply(t) : composer(() => t.address));
  bubbles.scrollTop = bubbles.scrollHeight;
}

// ---- MMS: pictures inline (small previews first), other attachments as a link to save ----
const MMS_IMAGE = /^image\/(jpeg|jpg|png|gif|webp|bmp|heic|heif)$/i;
const mmsThumbs = new Map(); // partId -> data URL ("" = no preview)
const mmsWant = [];
let mmsBusy = false;
const mmsObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    mmsObserver.unobserve(e.target);
    mmsWant.push(e.target);
  }
  pumpMmsThumbs();
}, { rootMargin: "300px" });
async function pumpMmsThumbs() {
  if (mmsBusy) return;
  mmsBusy = true;
  const phone = adb;
  try {
    while (mmsWant.length && adb && adb === phone) {
      const box = mmsWant.pop(); // newest (lowest on screen) first
      if (!box.isConnected) continue;
      const id = Number(box.dataset.part);
      let url = mmsThumbs.get(id);
      if (url === undefined) {
        url = "";
        try {
          const r = await cc("mms.part", { partId: id, thumb: 360 });
          if (r?.data && /^[A-Za-z0-9+/=]+$/.test(r.data)) url = `data:${/^image\/(png|gif|webp)$/.test(r.mime) ? r.mime : "image/jpeg"};base64,${r.data}`;
        } catch (e) { console.warn("MMS preview:", e); }
        if (adb !== phone) break;
        mmsThumbs.set(id, url);
        if (mmsThumbs.size > 400) mmsThumbs.delete(mmsThumbs.keys().next().value);
      }
      paintMmsThumb(box, url);
    }
  } finally { mmsBusy = false; }
}
function paintMmsThumb(box, url) {
  if (url) box.replaceChildren(el("img", { src: url, alt: "", draggable: false }));
  else box.classList.add("nopreview");
}
const partTitle = (p) => `${p.name || p.mime || "Attachment"}${p.size > 0 ? ` · ${fmtSize(p.size)}` : ""}`;
async function fetchMmsPart(p) {
  const r = await cc("mms.part", { partId: p.partId });
  if (!r?.data) throw new Error("The phone returned no data for this attachment.");
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(r.mime || p.mime || "") ? (r.mime || p.mime) : "application/octet-stream";
  return new Blob([base64ToBytes(r.data)], { type: mime });
}
async function saveMmsPart(p, btn) {
  if (btn) busy(btn, true, "Saving…");
  try { const blob = await fetchMmsPart(p); download(blob, attachmentName(p)); }
  catch (e) { showError(e); }
  finally { if (btn?.isConnected) busy(btn, false); }
}
function openMmsImage(p) {
  const img = el("img", { alt: "", className: "mms-full" });
  const status = el("div", { className: "empty" }, spinner(), " Loading picture…");
  const save = el("button", { className: "btn primary", type: "button", textContent: "Save…", disabled: true });
  const close = el("button", { className: "btn", type: "button", textContent: "Close" });
  const modal = el("div", { className: "modal" }, el("div", { className: "card mms-view" },
    el("div", { className: "toolbar", style: "justify-content:space-between" }, el("span", { className: "muted small", textContent: partTitle(p) }), el("span", {}, save, " ", close)), status, img));
  let url = "", blob = null;
  const done = () => { modal.remove(); if (url) URL.revokeObjectURL(url); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") done(); };
  close.onclick = done;
  modal.onclick = (e) => { if (e.target === modal) done(); };
  save.onclick = () => { if (blob) download(blob, attachmentName(p)); };
  document.addEventListener("keydown", onKey);
  document.body.append(modal);
  fetchMmsPart(p).then((b) => {
    if (!modal.isConnected) return;
    // Shown through <img> only, so even an SVG can't run scripts.
    blob = b; url = URL.createObjectURL(b); img.src = url; save.disabled = false; status.remove();
    img.onerror = () => { img.remove(); modal.querySelector(".card").append(emptyBox("This picture format can't be shown here. Use Save… to keep the file.")); };
  }).catch((e) => { status.replaceChildren(String(e?.message || e)); });
}
function mmsBubble(t, m, note) {
  const out = m.type !== 1;
  const b = el("div", { className: "bubble mms" + (out ? " out" : "") });
  if (t.group && !out && m.from) b.append(el("span", { className: "who", textContent: nameFor(m.from) || m.from }));
  if (m.subject) b.append(el("b", { className: "subj", textContent: m.subject }));
  for (const p of m.parts) {
    if (MMS_IMAGE.test(p.mime || "")) {
      const box = el("button", { className: "mms-img", type: "button", title: `${partTitle(p)}\nClick to open or save` });
      box.dataset.part = String(p.partId);
      box.onclick = () => openMmsImage(p);
      if (mmsThumbs.get(p.partId)) paintMmsThumb(box, mmsThumbs.get(p.partId)); else mmsObserver.observe(box);
      b.append(box);
    } else {
      const f = el("button", { className: "mms-file", type: "button", textContent: `📎 ${partTitle(p)} · Save…` });
      f.onclick = () => saveMmsPart(p, f);
      b.append(f);
    }
  }
  if (m.body) b.append(el("span", { textContent: m.body }));
  if (!m.body && !m.parts.length && !m.subject) b.append(el("span", { className: "muted", textContent: "(empty multimedia message)" }));
  b.append(el("span", { className: "when", textContent: `${fmtDate(m.date, true)}${note} · MMS` }));
  return b;
}
// Group conversations are MMS, which Andromon can't send: offer a normal SMS to one person instead.
function groupReply(t) {
  const sel = el("select", {}, ...t.people.map((a) => el("option", { value: a, textContent: nameFor(a) ? `${nameFor(a)} (${a})` : a })));
  return el("div", { className: "group-reply" },
    el("div", { className: "muted small" }, "Andromon can't send group messages (MMS). Reply to everyone on the phone, or send a normal SMS to just ", sel, " :"),
    composer(() => sel.value));
}

function renderNewMessage() {
  const to = el("input", { type: "text", placeholder: "Phone number", className: "to-input" });
  const head = el("div", { className: "thread-head" }, el("span", { textContent: "To: " }), to);
  $("threadView").replaceChildren(head, el("div", { className: "bubbles" }), composer(() => to.value.trim()));
  to.focus();
}

function composer(getTo) {
  const ta = el("textarea", { placeholder: "Text message (sent from the phone, normal SMS charges apply)" });
  const send = el("button", { className: "btn primary", textContent: "Send", type: "button" });
  armedClick(send, async () => {
    const to = getTo(), body = ta.value;
    if (!to || !body.trim()) return showError("Enter a phone number and a message.");
    needPermission("SEND_SMS", "send-SMS");
    busy(send, true, "Sending…");
    try {
      const r = await cc("sms.send", { to, body });
      ta.value = "";
      toast(`Sent${r.parts > 1 ? ` (${r.parts} parts)` : ""}`);
      if (!currentThread || currentThread.group) currentThread = { id: -1, address: to };
      await wait(1500); // give the phone a moment to store it in Sent
      await loadMessages(true);
    } catch (e) { showError(e); }
    finally { if (send.isConnected) busy(send, false); }
  }, () => ({ title: `Send this text${getTo() ? ` to ${nameFor(getTo()) || getTo()}` : ""}?`, details: [ta.value.trim().slice(0, 300)],
    body: "The phone sends it as a normal SMS, so your usual charges apply.", confirm: "Send", danger: false }));
  return el("div", { className: "composer" }, ta, send);
}

// ---- restoring from a backup file (shared by Messages, Call log and "Restore from a backup…") ----
// If the companion lacks a permission that was added after it was installed, grant it over adb.
async function ensurePerms(keys) {
  const missing = keys.filter((k) => companionInfo?.permissions && companionInfo.permissions[k] !== true);
  if (!missing.length) return;
  for (const k of missing) await sh(`pm grant ${COMPANION_PKG} android.permission.${k}`).catch(() => {});
  try { companionInfo = await cc("info"); } catch {}
}
const restoreSummary = (r, what) => `${r.added} ${what} added to the phone · ${r.skipped} already there${r.failed ? ` · ${r.failed} couldn't be stored` : ""}`;
/** Puts SMS back on the phone. list: [{address, body, date, dateSent, type, read}] → {added, skipped, failed}. */
async function restoreSms(list, onProgress = () => {}) {
  needPermission("READ_SMS", "SMS");
  // Android lets only the default SMS app write messages, unless the WRITE_SMS app-op is allowed
  // for the app, which a computer can do over adb. The companion reads back what it stored and
  // reports what really happened; some phones ignore the app-op, and then it says so.
  await sh(`appops set ${COMPANION_PKG} WRITE_SMS allow`).catch(() => {});
  const total = { added: 0, skipped: 0, failed: 0 };
  for (let i = 0; i < list.length; i += 1000) {
    const r = await cc("sms.restore", { messages: list.slice(i, i + 1000) });
    for (const k of Object.keys(total)) total[k] += Number(r?.[k]) || 0;
    onProgress(Math.min(i + 1000, list.length), list.length, total);
  }
  return total;
}
/** Puts call-log entries back. list: [{number, date, duration, type, name?}] → {added, skipped, failed}. */
async function restoreCalls(list, onProgress = () => {}) {
  await ensurePerms(["WRITE_CALL_LOG", "READ_CALL_LOG"]);
  needPermission("WRITE_CALL_LOG", "write-call-log");
  const total = { added: 0, skipped: 0, failed: 0 };
  for (let i = 0; i < list.length; i += 1000) {
    const r = await cc("calls.restore", { calls: list.slice(i, i + 1000) });
    for (const k of Object.keys(total)) total[k] += Number(r?.[k]) || 0;
    onProgress(Math.min(i + 1000, list.length), list.length, total);
  }
  return total;
}
// A card with what the file holds, and a button that does the restore: nothing is written before that click.
function restoreCard(box, { title, notes, okLabel, run }) {
  box.hidden = false;
  const closeBox = () => { box.hidden = true; box.replaceChildren(); };
  const status = el("span", { className: "muted" });
  const cancel = el("button", { className: "btn", type: "button", textContent: okLabel ? "Cancel" : "Close" });
  cancel.onclick = closeBox;
  const ok = el("button", { className: "btn primary", type: "button", textContent: okLabel || "" });
  ok.onclick = async () => {
    busy(ok, true, "Restoring…"); cancel.disabled = true; clearError();
    try {
      const summary = await run((text) => { status.textContent = text; });
      const done = el("button", { className: "btn", type: "button", textContent: "Close" });
      done.onclick = closeBox;
      box.replaceChildren(el("h2", { textContent: "Restore finished" }), el("p", { className: "muted", textContent: summary }), done);
    } catch (e) { showError(e); status.textContent = ""; }
    finally { if (ok.isConnected) { busy(ok, false); cancel.disabled = false; } }
  };
  box.replaceChildren(el("h2", { textContent: title }), ...notes.filter(Boolean).map((t) => el("p", { className: "muted", textContent: t })),
    el("div", { className: "toolbar", style: "margin:0" }, ...(okLabel ? [ok] : []), cancel, status));
  box.scrollIntoView({ block: "nearest" });
}
async function showSmsRestore(file) {
  if (file.size > 1024 ** 3) throw new Error("That file is larger than 1 GB, too large to read here.");
  const { sms, mmsCount, bad } = parseSmsXml(await file.text());
  const n = (x) => x.toLocaleString();
  restoreCard($("msgRestoreBox"), {
    title: sms.length ? `Restore ${n(sms.length)} text messages from ${file.name}?` : `Nothing to restore in ${file.name}`,
    notes: [
      sms.length ? `${n(sms.filter((m) => m.type === 1).length)} received and ${n(sms.filter((m) => m.type !== 1).length)} sent or other messages. Messages that are already on the phone (same number, time and text) are skipped.` : "No text messages were found. The file should be an XML export from Andromon or from the “SMS Backup & Restore” app.",
      mmsCount ? `${n(mmsCount)} MMS (pictures and group messages) in the file will be skipped: Android doesn't let Andromon write MMS.` : "",
      bad ? `${n(bad)} entries couldn't be read and will be skipped.` : "",
      sms.length ? "Andromon first allows the companion to write messages (an Android setting only a computer can change). A few phones ignore it; you'll be told if nothing could be stored." : "",
    ],
    okLabel: sms.length ? `Restore ${n(sms.length)} messages` : "",
    run: async (say) => {
      const r = await restoreSms(sms, (done, total) => say(`${n(done)} of ${n(total)}…`));
      loadMessages(true).catch(showError);
      return restoreSummary(r, "messages") + (mmsCount ? ` · ${n(mmsCount)} MMS skipped` : "");
    },
  });
}

// ---------- contacts tab ----------
$("ctSearch").addEventListener("input", () => renderContacts());
$("ctReload").addEventListener("click", () => loadContacts(true).catch(showError));
$("ctExport").addEventListener("click", async () => {
  if (!contactsCache) return;
  const btn = $("ctExport"); busy(btn, true, "Exporting…");
  try {
    const { text, photos } = await contactsVcf(contactsCache, (i, n) => { $("ctCount").textContent = `Reading photos… ${i} of ${n}`; });
    download(new Blob([text], { type: "text/vcard" }), `contacts-${stamp()}.vcf`);
    toast(`Exported ${contactsCache.length} contacts${photos ? ` (${photos} with a photo)` : ""}`);
  } catch (e) { showError(e); }
  finally { busy(btn, false); renderContacts(); }
});
/** vCard text for these contacts, photos included (PHOTO, base64). */
async function contactsVcf(list, onProgress = () => {}) {
  const cards = []; let photos = 0;
  for (const [i, c] of list.entries()) {
    let photo = "";
    if (c.hasPhoto) {
      try { photo = (await cc("contacts.photo", { id: c.id, size: 720 })) || ""; } catch (e) { console.warn("Contact photo:", e); }
      if (photo) photos++;
      onProgress(i + 1, list.length);
    }
    cards.push(toVcard(c, photo));
  }
  return { text: cards.join("\r\n") + "\r\n", photos };
}
/** Adds contacts (photos included) in requests small enough for the companion. Returns how many were added. */
async function addContacts(list, onProgress = () => {}) {
  needPermission("WRITE_CONTACTS", "write-contacts");
  let done = 0, i = 0;
  while (i < list.length) {
    const batch = []; let bytes = 0;
    while (i < list.length && batch.length < 200 && (bytes < 3_000_000 || !batch.length)) { bytes += list[i].photo?.length || 0; batch.push(list[i++]); }
    const r = await cc("contacts.add", { contacts: batch });
    done += Number(r?.added) || 0; onProgress(done, list.length);
  }
  return done;
}
$("ctImportBtn").addEventListener("click", () => $("ctImportInput").click());
$("ctImportInput").addEventListener("change", async (e) => {
  const file = e.target.files[0]; e.target.value = "";
  if (file) showImport(file.name, parseVcf(await file.text()));
});

async function loadContacts(force = false) {
  await withCompanion($("ctGate"), $("ctMain"), async () => {
    needPermission("READ_CONTACTS", "contacts");
    if (!contactsCache || force) {
      $("ctRows").replaceChildren(loadingRow(3, "Loading contacts…"));
      await fetchContacts();
    }
    renderContacts();
  });
}

// Icon button beside a contact's number: opens Messages with a new message addressed to it.
function textButton(number, name) {
  const raw = String(number || "").trim();
  if (!/^[+\d][\d\s().-]*$/.test(raw)) return "";
  const title = `Text ${String(name || "").trim() || raw}`;
  const b = el("button", { className: "lk-icon", type: "button", title },
    document.querySelector('#nav button[data-view="messages"] svg')?.cloneNode(true) || "");
  b.setAttribute("aria-label", title);
  b.addEventListener("click", async () => {
    show("messages");
    await loadMessages().catch(() => {});
    renderNewMessage();
    const to = document.querySelector(".to-input"); if (to) to.value = raw;
    document.querySelector(".composer textarea")?.focus();
  });
  return b;
}

function renderContacts() {
  if (!contactsCache) return;
  const q = $("ctSearch").value.trim().toLowerCase();
  const list = contactsCache.filter((c) => !q || (c.name || "").toLowerCase().includes(q) ||
    c.phones.some((p) => p.number.includes(q) || digits(p.number).includes(q.replace(/\D/g, "") || "\u0000")) ||
    c.emails.some((m) => m.address.toLowerCase().includes(q)));
  $("ctCount").textContent = `${list.length} of ${contactsCache.length} contacts` + (list.length > 1000 ? " · showing the first 1000" : "") + " · click a name to edit";
  const lines = (arr, f) => el("div", {}, ...arr.map((x) => el("div", { textContent: f(x) })));
  const rows = list.slice(0, 1000).map((c) => el("tr", {},
    el("td", {}, people ? people.nameCell(c) : el("span", { textContent: (c.starred ? "★ " : "") + (c.name || "(no name)") })),
    el("td", { className: "mono" }, el("div", {}, ...c.phones.map((p) => el("div", { className: "lk-tel" }, el("span", { textContent: `${p.number}  ·  ${p.type}` }),
      el("span", { className: "lk-acts" }, textButton(p.number, c.name), links?.callButton(p.number, c.name) || ""))))),
    el("td", { className: "hide-sm" }, lines(c.emails, (m) => m.address))));
  $("ctRows").replaceChildren(...(rows.length ? rows : [el("tr", {}, el("td", { colSpan: 3, className: "empty", textContent: q ? "No matches" : "No contacts" }))]));
  people?.renderSelection();
}

function showImport(fileName, list) {
  const box = $("ctImport");
  box.hidden = false;
  const cancel = el("button", { className: "btn", type: "button", textContent: "Cancel" });
  cancel.onclick = () => { box.hidden = true; };
  if (!list.length) {
    box.replaceChildren(el("h2", { textContent: "Nothing to import" }), el("p", { className: "muted", textContent: `No contacts found in ${fileName}.` }), cancel);
    return;
  }
  const status = el("span", { className: "muted" });
  const isKnown = makeContactMatcher(contactsCache || []);
  const fresh = list.filter((c) => !isKnown(c));
  const known = list.length - fresh.length;
  const skip = el("input", { type: "checkbox", checked: true });
  const chosen = () => (skip.checked ? fresh : list);
  const add = el("button", { className: "btn primary", type: "button" });
  const label = () => { add.textContent = `Add ${chosen().length} contacts to phone`; add.disabled = !chosen().length; };
  skip.onchange = label; label();
  add.onclick = async () => {
    try {
      const todo = chosen();
      busy(add, true, "Adding…"); cancel.disabled = true;
      const done = await addContacts(todo, (n, total) => { status.textContent = `${n} of ${total}…`; });
      toast(`Added ${done} contacts`); box.hidden = true;
      await loadContacts(true);
    } catch (e) { showError(e); }
    finally { if (add.isConnected) { busy(add, false); cancel.disabled = false; } }
  };
  const preview = list.slice(0, 5).map((c) => c.name || c.phones[0]?.number || c.emails[0]?.address).join(", ");
  const photos = list.filter((c) => c.photo).length;
  box.replaceChildren(
    el("h2", { textContent: `Import ${list.length} contacts from ${fileName}?` }),
    el("p", { className: "muted", textContent: `${preview}${list.length > 5 ? ", …" : ""}. They're added to the phone's local contacts${photos ? `, ${photos} with a photo` : ""}.` }),
    known ? el("label", { className: "muted", style: "display:block;margin-bottom:12px" }, skip, ` Skip ${known} that ${known === 1 ? "is" : "are"} already on the phone (same name with the same numbers and addresses)`) : "",
    el("div", { className: "toolbar", style: "margin:0" }, add, cancel, status));
}

// ---------- call log ----------
let callsCache = null, callFilter = "";
const CALL_TYPES = { 1: ["↙", "Incoming"], 2: ["↗", "Outgoing"], 3: ["✕", "Missed"], 4: ["●", "Voicemail"], 5: ["⊘", "Declined"], 6: ["⊘", "Blocked"], 7: ["↙", "Answered elsewhere"] };
const fmtDur = (s) => { s = Number(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
$("callSearch").addEventListener("input", () => renderCalls());
$("callReload").addEventListener("click", () => loadCalls(true).catch(showError));
$("callFilter").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  callFilter = b.dataset.f;
  for (const x of $("callFilter").children) x.classList.toggle("on", x === b);
  renderCalls();
});
$("callExport").addEventListener("click", () => {
  if (!callsCache) return;
  download(new Blob([buildCallsCsv(callsCache, nameFor)], { type: "text/csv" }), `call-log-${stamp()}.csv`);
});
$("callRestore").addEventListener("click", () => $("callRestoreInput").click());
$("callRestoreInput").addEventListener("change", async (e) => {
  const file = e.target.files[0]; e.target.value = "";
  if (file) showCallsRestore(file).catch(showError);
});
async function showCallsRestore(file) {
  if (file.size > 200 * 1024 * 1024) throw new Error("That file is too large to be a call log.");
  const { calls, bad } = parseCallsFile(await file.text());
  const n = (x) => x.toLocaleString();
  const count = (type) => calls.filter((c) => c.type === type).length;
  restoreCard($("callRestoreBox"), {
    title: calls.length ? `Restore ${n(calls.length)} calls from ${file.name}?` : `Nothing to restore in ${file.name}`,
    notes: [
      calls.length ? `${n(count(1))} incoming, ${n(count(2))} outgoing, ${n(count(3))} missed, ${n(calls.length - count(1) - count(2) - count(3))} other. Calls that are already in the phone's call log (same number, time, length and type) are skipped.`
        : "No calls were found. The file should be a call-log CSV exported by Andromon, or a calls XML file.",
      bad ? `${n(bad)} rows couldn't be read and will be skipped.` : "",
    ],
    okLabel: calls.length ? `Restore ${n(calls.length)} calls` : "",
    run: async (say) => {
      const r = await restoreCalls(calls, (done, total) => say(`${n(done)} of ${n(total)}…`));
      loadCalls(true).catch(showError);
      return restoreSummary(r, "calls");
    },
  });
}

async function loadCalls(force = false) {
  await withCompanion($("callGate"), $("callMain"), async () => {
    needPermission("READ_CALL_LOG", "call-log");
    if (!callsCache || force) {
      $("callRows").replaceChildren(loadingRow(4, "Loading call log…"));
      const [list] = await Promise.all([cc("calls.list"), contactsCache ? null : fetchContacts().catch(() => {})]);
      callsCache = list;
    }
    renderCalls();
  });
}

function renderCalls() {
  if (!callsCache) return;
  const q = $("callSearch").value.trim().toLowerCase();
  const list = callsCache.filter((c) => (!callFilter || String(c.type) === callFilter) &&
    (!q || c.number.includes(q) || (c.name || nameFor(c.number)).toLowerCase().includes(q)));
  $("callCount").textContent = `${list.length} of ${callsCache.length} calls` + (list.length > 1000 ? " · showing the first 1000" : "");
  const rows = list.slice(0, 1000).map((c) => {
    const [icon, label] = CALL_TYPES[c.type] || ["?", "Other"];
    const name = c.name || nameFor(c.number);
    return el("tr", {},
      el("td", { className: c.type === 3 || c.type === 5 ? "missed" : "" }, `${icon} ${label}`),
      el("td", {}, el("div", { textContent: name || c.number || "Private number" }), name ? el("div", { className: "sub mono", textContent: c.number }) : ""),
      el("td", { className: "muted hide-sm", textContent: fmtDate(c.date, true) }),
      el("td", { className: "num" }, c.duration ? fmtDur(c.duration) : "—", links?.callButton(c.number, name) || ""));
  });
  $("callRows").replaceChildren(...(rows.length ? rows : [el("tr", {}, el("td", { colSpan: 4, className: "empty", textContent: "No calls" }))]));
}

// ---------- call alerts ----------
// While a phone is connected (USB or Wi‑Fi), the companion streams call events over one long-lived
// "events" connection (see CallWatch.kt). Incoming calls pop up here with Answer / Decline /
// Silence, and as a system notification when Andromon isn't in front; missed calls stay until
// dismissed. Talking still happens on the phone: answering just picks up there.
const notifyApi = globalThis.andromon?.notify || null;
const CALL_PERMS = ["READ_PHONE_STATE", "ANSWER_PHONE_CALLS", "READ_CALL_LOG", "READ_CONTACTS"];
const callAlerts = {
  on: (() => { try { return localStorage.getItem("andromon.callAlerts") !== "off"; } catch { return true; } })(),
  gen: 0, socket: null, state: "off", detail: "", call: null, timer: 0,
};

function setCallAlertState(state, detail = "") {
  callAlerts.state = state; callAlerts.detail = detail;
  links?.onLinkState(state);
  renderCallAlertCard();
  if (typeof notifs !== "undefined") renderNotifCard();
}

function renderCallAlertCard() {
  const card = $("callAlertCard"); if (!card) return;
  const st = callAlerts.on ? callAlerts.state : "off";
  const text = {
    off: callAlerts.on ? "Connect a phone to get call alerts here." : "Off. Turn on in Settings to see incoming calls on this computer.",
    starting: "Starting…",
    on: "On. Incoming calls pop up here, and as a notification when Andromon is in the background.",
    reconnecting: "Lost the link to the phone. Reconnecting…",
    paused: "Stopped on the phone. Tap Start in Andromon Companion › PC link to turn it back on.",
    noperm: "The companion can't see calls yet. Allow “Phone” for Andromon Companion on the phone (Settings › Apps), then reconnect.",
    missing: "Needs the Andromon Companion app on the phone.",
    outdated: "Needs a newer Andromon Companion on the phone.",
    error: "Couldn't start call alerts.",
  }[st] || "";
  const kids = [el("div", { className: "grow" }, el("div", {}, el("b", { textContent: "Call alerts on this computer" })),
    el("div", { className: "sub", textContent: text + (callAlerts.detail ? ` ${callAlerts.detail}` : "") }))];
  if (adb && callAlerts.on && (callAlerts.state === "missing" || callAlerts.state === "outdated")) {
    const btn = el("button", { className: "btn sm primary", type: "button", textContent: callAlerts.state === "outdated" ? "Update companion" : "Install companion" });
    btn.onclick = async () => {
      busy(btn, true, "Installing…"); clearError();
      try { companionInfo = await ensureCompanion(() => {}); startCallAlerts(); }
      catch (e) { showError(e); if (btn.isConnected) busy(btn, false); }
    };
    kids.push(btn);
  }
  kids.push(settingsLink("phone"));
  card.replaceChildren(...kids);
}

function stopCallAlerts() {
  callAlerts.gen++;
  const s = callAlerts.socket; callAlerts.socket = null;
  if (s) s.close().catch(() => {});
  hideCallPop();
}

async function startCallAlerts() {
  stopCallAlerts();
  if (!adb || (!callAlerts.on && !notifs.on && !links?.wantsEvents())) return setCallAlertState("off");
  const gen = callAlerts.gen, phone = adb;
  const live = () => gen === callAlerts.gen && adb === phone;
  setCallAlertState("starting");
  try {
    const st = await companionStatus();
    if (!live()) return;
    if (st.state === "missing" || st.state === "outdated") return setCallAlertState(st.state);
    // Let the companion see and answer calls (pm grant is allowed from the adb shell).
    if (callAlerts.on) await sh(CALL_PERMS.map((p) => `pm grant ${COMPANION_PKG} android.permission.${p} 2>/dev/null`).join("; ")).catch(() => {});
    if (notifs.on) await grantNotifAccess();
    companionInfo = st.state === "ready" ? st.info : await startCompanion(() => {});
    for (let fails = 0; live(); ) {
      const opened = await streamCallEvents(gen).catch((e) => { if (e?.outdated) throw e; return false; });
      if (!live()) return;
      fails = opened ? 0 : fails + 1;
      if (callAlerts.state !== "paused") setCallAlertState("reconnecting");
      await wait(Math.min(30_000, 2000 * 2 ** fails));
      if (!live()) return;
      // Stopped on the phone: keep checking (at most every 30 s) and pick up again once they press Start.
      try { companionInfo = await startCompanion(() => {}); if (callAlerts.state === "paused") setCallAlertState("reconnecting"); }
      catch (e) { if (e instanceof CompanionPaused) setCallAlertState("paused"); }
    }
  } catch (e) {
    if (!live()) return;
    if (e?.outdated) setCallAlertState("outdated");
    else if (e instanceof CompanionPaused) {
      setCallAlertState("paused");
      setTimeout(() => { if (live() && callAlerts.state === "paused") startCallAlerts(); }, 15_000);
    } else {
      setCallAlertState("error", e?.message || String(e));
      // Often the companion was just stopping or starting: try again a little later, as long as
      // this phone is still the one connected and nothing else restarted the alerts meanwhile.
      setTimeout(() => { if (live() && callAlerts.state === "error") startCallAlerts(); }, 15_000);
    }
  }
}

// Reads the event stream until it closes. Resolves true if it got as far as the "hello".
async function streamCallEvents(gen) {
  let socket;
  try { socket = await adb.createSocket(`localabstract:${COMPANION_SOCKET}`); }
  catch { throw new CompanionUnavailable(); }
  if (gen !== callAlerts.gen) { socket.close().catch(() => {}); return false; }
  callAlerts.socket = socket;
  let hello = false;
  // The companion writes a ping every 20 s. If nothing arrives for 50 s, check the link: a Wi‑Fi
  // connection can die silently (phone out of range or asleep), and then nothing else notices.
  const phone = adb;
  let lastSeen = Date.now(), checking = false;
  const watchdog = setInterval(async () => {
    if (checking || Date.now() - lastSeen < 50_000) return;
    checking = true;
    // Two tries: a phone with its screen off can take a while to wake its Wi‑Fi for the first one.
    const ask = (ms) => Promise.race([sh("echo ok").then((o) => /ok/.test(o), () => false), wait(ms).then(() => false)]);
    const ok = (await ask(8000)) || (adb === phone && await ask(15_000));
    checking = false;
    if (adb !== phone || gen !== callAlerts.gen) return;
    if (ok) { lastSeen = Date.now(); socket.close().catch(() => {}); return; } // link fine, stream stuck: reopen it
    if (connectedVia === "wifi") killWifiLink?.(); else socket.close().catch(() => {});
  }, 10_000);
  try {
    const writer = socket.writable.getWriter();
    await writer.write(new TextEncoder().encode(JSON.stringify({ id: 1, method: "events", params: { calls: callAlerts.on, notifications: notifs.on, media: !!links?.wantsMedia() } }) + "\n"));
    writer.releaseLock();
    const reader = socket.readable.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done || gen !== callAlerts.gen) break;
      lastSeen = Date.now();
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        // Companions before 0.13 answer {"error":"Unknown method: events"}.
        if (ev.error) throw Object.assign(new Error(ev.error), { outdated: /Unknown method/.test(ev.error) });
        if (ev.type === "hello") {
          hello = true;
          setCallAlertState(callAlerts.on && ev.permissions?.READ_PHONE_STATE === false ? "noperm" : "on");
          if (notifs.on) onNotifHello(ev.notifications);
          links?.onHello(ev);
        } else if (ev.type === "call") onCallEvent(ev);
        else if (ev.type === "notif" && notifs.on) onNotifEvent(ev);
        else if (ev.type === "clip" || ev.type === "ring" || ev.type === "media") links?.onEvent(ev);
      }
    }
  } finally {
    clearInterval(watchdog);
    if (callAlerts.socket === socket) callAlerts.socket = null;
    socket.close().catch(() => {});
  }
  return hello;
}

const callerName = (ev) => ev.name || nameFor(ev.number) || "";
const callerLabel = (ev) => callerName(ev) || ev.number || "Unknown number";

function onCallEvent(ev) {
  const cur = callAlerts.call;
  const same = cur && cur.id === ev.id;
  switch (ev.state) {
    case "ringing":
      callAlerts.call = { ...ev, phase: "ringing", byUs: false };
      showCallPop();
      if (!document.hasFocus()) notifyApi?.show({ id: "call", title: "Incoming call", body: callerLabel(ev) + (callerName(ev) && ev.number ? ` · ${ev.number}` : ""), urgent: true, actions: ["Answer", "Decline"] }).catch(() => {});
      break;
    case "answered":
      notifyApi?.close("call").catch(() => {});
      if (same) { cur.phase = "active"; cur.since = Date.now(); showCallPop(); }
      break;
    case "ended":
      if (same) hideCallPop();
      break;
    default: { // missed / declined / blocked
      notifyApi?.close("call").catch(() => {});
      const byUs = same && cur.byUs;
      if (same || !cur) hideCallPop();
      callsCache = null;
      if (current === "calls") loadCalls(true).catch(() => {});
      if (ev.state === "missed" && !byUs) {
        callAlerts.call = { ...ev, phase: "missed" };
        showCallPop();
        if (!document.hasFocus()) notifyApi?.show({ id: "missed", title: "Missed call", body: callerLabel(ev) + " · " + fmtDate(ev.time) }).catch(() => {});
      }
    }
  }
}

renderCallAlertCard();
notifyApi?.onEvent((ev) => {
  if (ev.id === "missed" && ev.kind === "click") show("calls");
  const key = notifs.sysIds.get(ev.id);
  if (key) {
    const n = notifs.items.get(key), reply = n?.actions?.find((a) => a.reply);
    if (ev.kind === "reply" && n && reply && ev.text) cc("notif.reply", { key, action: reply.i, text: ev.text }).then((r) => toast(replyToast(n, r)), showError);
    else if (ev.kind === "click") { show("notifs"); notifs.toasts.get(key)?.el.openReply?.(); }
  }
  if (ev.id === "call" && ev.kind === "action") callAction(ev.index === 0 ? "answer" : "decline").catch(showError);
});

function hideCallPop() {
  clearInterval(callAlerts.timer);
  callAlerts.call = null;
  $("callPop").hidden = true;
  notifyApi?.close("call").catch(() => {});
}

function showCallPop() {
  const c = callAlerts.call; if (!c) return;
  clearInterval(callAlerts.timer);
  const pop = $("callPop");
  pop.className = `callpop ${c.phase}`;
  const name = callerName(c);
  const initial = (name.match(/\p{L}/u)?.[0] || "#").toUpperCase();
  const kind = el("div", { className: "kind", textContent: { ringing: "Incoming call", active: "On a call", missed: "Missed call" }[c.phase] });
  const who = el("div", { className: "who" }, el("div", { className: "av", textContent: initial }),
    el("div", { style: "min-width:0" }, el("div", { className: "name", textContent: name || c.number || "Unknown number" }),
      name && c.number ? el("div", { className: "num", textContent: c.number }) : ""));
  const btn = (label, cls, action) => {
    const b = el("button", { className: `btn ${cls}`, type: "button", textContent: label });
    b.onclick = async () => { busy(b, true, "…"); try { await action(); } catch (e) { showError(e); } finally { if (b.isConnected) busy(b, false); } };
    return b;
  };
  const kids = [kind, who];
  if (c.phase === "ringing") {
    kids.push(el("div", { className: "acts" },
      btn("Decline", "decline", () => callAction("decline")),
      btn("Silence", "", () => callAction("silence")),
      btn("Answer", "answer", () => callAction("answer"))),
      el("div", { className: "note", textContent: "Answering picks up on the phone; talk there or on its speaker." }));
  } else if (c.phase === "active") {
    const t = el("div", { className: "note" });
    const tick = () => { t.textContent = `${fmtDur(Math.round((Date.now() - c.since) / 1000))} · on the phone`; };
    tick(); callAlerts.timer = setInterval(tick, 1000);
    kids.push(t, el("div", { className: "acts" }, btn("Hang up", "decline", () => callAction("decline"))));
  } else {
    kids.push(el("div", { className: "note", textContent: fmtDate(c.time, true) }));
    const acts = el("div", { className: "acts" });
    if (/^[+\d*#][\d*#\s()-]*$/.test(c.number || "")) {
      acts.append(btn("Call back", "answer", () => callAction("callback")), btn("Message", "", async () => {
        const num = c.number; hideCallPop(); show("messages");
        await loadMessages().catch(() => {});
        renderNewMessage(); const to = document.querySelector(".to-input"); if (to) to.value = num;
        document.querySelector(".composer textarea")?.focus();
      }));
    }
    kids.push(acts);
    const x = el("button", { className: "x", type: "button", textContent: "✕", title: "Dismiss" }); x.onclick = hideCallPop;
    kids.push(x);
  }
  pop.replaceChildren(...kids);
  pop.hidden = false;
}

// Answer / decline go through the companion (Android's call API, needs "Phone" permission);
// if that fails, the same keys a headset would press. Silence = a volume key, as on the phone.
async function callAction(what) {
  if (!adb) return;
  const c = callAlerts.call;
  if (what === "silence") { await sh("input keyevent KEYCODE_VOLUME_DOWN"); toast("Ringer silenced"); return; }
  if (what === "callback") {
    const num = String(c?.number || "").replace(/[^\d+*#]/g, "");
    if (!num) return;
    hideCallPop();
    await sh(`am start -a android.intent.action.CALL -d ${shQuote("tel:" + num)}`);
    toast(`Calling ${callerLabel(c)} on the phone`);
    return;
  }
  if (c) c.byUs = what === "decline";
  const method = what === "answer" ? "call.answer" : "call.end";
  try { await cc(method); }
  catch { await sh(`input keyevent ${what === "answer" ? "KEYCODE_CALL" : "KEYCODE_ENDCALL"}`); }
  if (what === "decline" && c?.phase === "ringing") toast("Call declined");
}

// ---------- phone notifications ----------
// WhatsApp, SMS, email… everything the phone shows, mirrored live over the same "events" stream
// (NotifListener.kt). Each one can be answered (the app's own Reply, as on a smartwatch), its
// buttons pressed ("Mark as read"…), or dismissed on the phone. Needs "Notification access" for the
// companion, which Andromon turns on over adb the first time the person switches this on.
const NOTIF_LISTENER = `${COMPANION_PKG}/${COMPANION_PKG}.NotifListener`;
const DEFAULT_QUICK = ["OK", "On my way", "Can't talk now, I'll call you later", "Thanks!", "👍"];
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const notifs = {
  on: lsGet("andromon.notifs", false), popups: lsGet("andromon.notifPopups", true),
  muted: new Set(lsGet("andromon.notifMuted", [])), quick: lsGet("andromon.quickReplies", DEFAULT_QUICK),
  items: new Map(), icons: new Map(), status: null, toasts: new Map(), sysIds: new Map(), seq: 0,
};

function resetNotifs() {
  notifs.items.clear(); notifs.status = null;
  for (const t of notifs.toasts.values()) t.el.remove();
  notifs.toasts.clear();
  updateNotifBadge(); renderNotifs(); renderNotifCard();
}

async function grantNotifAccess() {
  await sh(`cmd notification allow_listener ${NOTIF_LISTENER}`).catch(() => {});
}

function renderNotifCard() {
  const card = $("ntCard"); if (!card) return;
  const sw = (on, title, fn) => {
    const b = el("button", { className: "switch", type: "button", title });
    b.setAttribute("role", "switch"); b.setAttribute("aria-checked", String(on)); b.onclick = fn;
    return b;
  };
  const st = notifs.status;
  let text;
  if (!notifs.on) text = "Off. Turn on in Settings to see the phone's notifications here (WhatsApp, SMS, email…) and answer them from this computer. This gives Andromon Companion “Notification access” on the phone.";
  else if (!adb) text = "Connect a phone to see its notifications.";
  else if (callAlerts.state === "missing" || callAlerts.state === "outdated") text = callAlerts.state === "missing" ? "Needs the Andromon Companion app on the phone." : "Needs a newer Andromon Companion on the phone.";
  else if (callAlerts.state === "paused") text = "The PC link is stopped on the phone. Tap Start in Andromon Companion › PC link to turn it back on.";
  else if (!st && callAlerts.state === "error") text = `Couldn't reach Andromon Companion on the phone${callAlerts.detail ? ` (${callAlerts.detail})` : ""}. Trying again shortly…`;
  else if (!st) text = "Starting…";
  else if (!st.access) text = "The phone hasn't given Andromon Companion “Notification access” yet.";
  else text = "On. New notifications pop up here; reply, use their buttons or dismiss them on the phone.";
  // Working as it should: nothing to say (Settings is the sliders button in the list's tools).
  card.hidden = !!(notifs.on && adb && st?.access && !["missing", "outdated", "paused"].includes(callAlerts.state));
  if (card.hidden) return card.replaceChildren();
  const main = el("div", { className: "ctl" }, el("div", {}, el("div", {}, el("b", { textContent: "Phone notifications on this computer" })), el("div", { className: "sub", textContent: text })),
    settingsLink("notifications"));
  const rows = [main];
  if (adb && notifs.on && st && !st.access) {
    const allow = el("button", { className: "btn sm primary", type: "button", textContent: "Allow again" });
    allow.onclick = async () => { busy(allow, true, "…"); await grantNotifAccess(); startCallAlerts(); };
    const open = el("button", { className: "btn sm", type: "button", textContent: "Open the setting on the phone" });
    open.onclick = () => sh("am start -a android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS").then(() => toast("Turn on Andromon Companion on the phone"), showError);
    rows.push(el("div", { className: "toolbar", style: "margin:0" }, allow, open));
  }
  if (adb && notifs.on && (callAlerts.state === "missing" || callAlerts.state === "outdated")) {
    const btn = el("button", { className: "btn sm primary", type: "button", textContent: callAlerts.state === "outdated" ? "Update companion" : "Install companion" });
    btn.onclick = async () => {
      busy(btn, true, "Installing…"); clearError();
      try { companionInfo = await ensureCompanion(() => {}); startCallAlerts(); }
      catch (e) { showError(e); if (btn.isConnected) busy(btn, false); }
    };
    rows.push(el("div", { className: "toolbar", style: "margin:0" }, btn));
  }
  card.replaceChildren(el("div", { className: "rows" }, ...rows));
}

async function loadNotifList() {
  try {
    let list = await cc("notif.list");
    notifs.items.clear();
    for (const n of list) notifs.items.set(n.key, n);
  } catch (e) {
    if (/Notification access/.test(e.message)) {
      // Allowed a moment ago: Android connects the listener shortly after.
      await wait(1500);
      try { const list = await cc("notif.list"); notifs.items.clear(); for (const n of list) notifs.items.set(n.key, n); notifs.status = { ...notifs.status, connected: true }; }
      catch { /* stays empty; events still arrive once connected */ }
    } else showError(e);
  }
  updateNotifBadge(); renderNotifs();
}

async function loadNotifs() {
  $("ntGate").hidden = true;
  renderNotifCard(); renderNotifs();
}

function onNotifHello(status) {
  notifs.status = status || { access: false };
  renderNotifCard();
  $("ntBar").hidden = !(notifs.on && notifs.status.access);
  if (notifs.status.access) loadNotifList(); else recheckNotifAccess();
}
// Android applies "Notification access" a moment after it's allowed, so look again for a few seconds.
async function recheckNotifAccess() {
  const phone = adb;
  for (let i = 0; i < 5; i++) {
    await wait(1500);
    if (adb !== phone || !notifs.on || notifs.status?.access) return;
    try {
      const st = await cc("notif.status");
      if (st.access) { notifs.status = st; renderNotifCard(); return loadNotifList(); }
    } catch {}
  }
}

function onNotifEvent(ev) {
  if (ev.op === "removed") {
    notifs.items.delete(ev.key);
    closeNotifToast(ev.key);
  } else {
    notifs.items.set(ev.key, ev);
    if (smsDefaultPkg() === ev.pkg) smsList = null; // Messages tab reloads with the new SMS
    if (ev.alert !== false) automations?.onNotification(ev); // rules "A phone notification arrives" (./automations.js)
    if (ev.alert !== false && (ev.importance == null || ev.importance >= 3) && notifs.popups && !notifs.muted.has(ev.pkg)) popNotif(ev);
    else if (notifs.toasts.has(ev.key)) popNotif(ev, true);
  }
  updateNotifBadge();
  if (current === "notifs") renderNotifs();
}
const smsDefaultPkg = () => companionInfo?.defaultSmsApp || "";

function updateNotifBadge() {
  const b = $("ntBadge"); const n = notifs.items.size;
  b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n);
}

function appIcon(pkg) {
  const c = notifs.icons.get(pkg);
  if (c) return c.promise;
  const entry = { promise: cc("notif.icon", { pkg }).then((r) => { entry.app = r.app; entry.url = r.icon ? `data:image/png;base64,${r.icon}` : ""; return entry; }).catch(() => entry) };
  notifs.icons.set(pkg, entry);
  return entry.promise;
}

// ---- the Notifications page: tools, app chips, and the list grouped by app or by day ----
const ntView = { app: "", kind: "", group: lsGet("andromon.notifGroup", true) };
const isChat = (n) => !!(n.messages?.length || n.actions?.some((a) => a.reply));
/** "now", "5 min", "14:05" today, "Yesterday 09:12", or the date. */
function notifWhen(t) {
  const d = Date.now() - t;
  if (d < 60_000) return "now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min`;
  const day = (x) => new Date(x).toDateString(), time = new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (day(t) === day(Date.now())) return time;
  if (day(t) === day(Date.now() - 86_400_000)) return `Yesterday ${time}`;
  return fmtDate(t, true);
}
const ntIconBtn = (name, title, fn, cls = "") => {
  const b = el("button", { type: "button", className: "nib" + (cls ? " " + cls : "") }, icon(name));
  tipFor(b, title);
  b.onclick = (e) => { e.stopPropagation(); Promise.resolve(fn(b)).catch(showError); };
  return b;
};
const toggleMute = (pkg) => {
  notifs.muted.has(pkg) ? notifs.muted.delete(pkg) : notifs.muted.add(pkg);
  lsSet("andromon.notifMuted", [...notifs.muted]); renderNotifs(); renderNotifCard();
  toast(notifs.muted.has(pkg) ? `No more pop-ups from ${notifs.icons.get(pkg)?.app || "this app"}` : "Pop-ups back on");
};
async function dismissMany(list, what) {
  const keys = list.filter((n) => n.clearable).map((n) => n.key);
  if (!keys.length) return toast("These can't be cleared (ongoing ones, like music or calls)");
  if (keys.length > 1 && !(await confirmDialog({ title: `Clear ${nThings(keys.length, "notification")}${what ? ` from ${what}` : ""}?`, body: "They are dismissed on the phone too. Ongoing ones (music players, calls) stay.", confirm: "Clear", danger: true }))) return;
  await cc("notif.dismiss", { keys });
  toast(`Cleared ${nThings(keys.length, "notification")} on the phone`);
}
// The tools: group by app, pop-ups, reload, settings (built once).
const ntTools = {
  group: ntIconBtn("layers", "Group by app: or show them by day", () => { ntView.group = !ntView.group; lsSet("andromon.notifGroup", ntView.group); renderNotifs(); }),
  pops: ntIconBtn("bell", "Pop-ups", () => { notifs.popups = !notifs.popups; lsSet("andromon.notifPopups", notifs.popups); renderNotifs(); toast(notifs.popups ? "Pop-ups on" : "Pop-ups off: notifications still arrive here"); }),
  reload: ntIconBtn("refresh-cw", "Reload: read the phone's notifications again", () => loadNotifList()),
  settings: ntIconBtn("sliders-horizontal", "Settings: pop-ups, muted apps and quick replies", () => show("settings/notifications")),
};
for (const b of Object.values(ntTools)) b.className = "fx-gb";
$("ntTools").replaceChildren(ntTools.group, ntTools.pops, ntTools.reload, ntTools.settings);
function paintNtTools() {
  ntTools.group.classList.toggle("on", ntView.group); ntTools.group.setAttribute("aria-pressed", String(ntView.group));
  ntTools.pops.replaceChildren(icon(notifs.popups ? "bell" : "bell-off"));
  tipFor(ntTools.pops, notifs.popups ? "Pop-ups: on. Click to stop them; notifications still arrive here" : "Pop-ups: off. Click to show new notifications in a corner of the screen");
  ntTools.pops.classList.toggle("on", notifs.popups);
  for (const b of $("ntKind").children) { const on = b.dataset.k === ntView.kind; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); }
}
function appChip(pkg, label, count, on) {
  const img = el("span", { className: "ph" });
  if (pkg) appIcon(pkg).then((e) => { if (e.url) img.replaceWith(el("img", { src: e.url, alt: "" })); });
  const c = el("button", { type: "button", className: "nt-chip" + (on ? " on" : "") + (pkg && notifs.muted.has(pkg) ? " muted" : ""), role: "radio" },
    pkg ? img : icon("layers"), el("span", { textContent: label }), el("b", { textContent: String(count) }), pkg && notifs.muted.has(pkg) ? icon("bell-off") : "");
  c.setAttribute("aria-checked", String(on));
  if (pkg && notifs.muted.has(pkg)) c.title = "Muted: no pop-ups from this app";
  c.onclick = () => { ntView.app = on && pkg ? "" : pkg; renderNotifs(); };
  return c;
}

function renderNotifs() {
  const list = $("ntList"); if (!list) return;
  if (!adb || !notifs.on || !notifs.status?.access) { list.replaceChildren(); $("ntBar").hidden = true; return; }
  $("ntBar").hidden = false;
  paintNtTools();
  const q = $("ntSearch").value.trim().toLowerCase();
  const all = [...notifs.items.values()].sort((a, b) => b.time - a.time);
  const apps = [...new Map(all.map((n) => [n.pkg, n.app])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  if (ntView.app && !apps.some(([p]) => p === ntView.app)) ntView.app = "";
  $("ntApps").replaceChildren(appChip("", "All apps", all.length, !ntView.app), ...apps.map(([pkg, app]) => appChip(pkg, app, all.filter((n) => n.pkg === pkg).length, ntView.app === pkg)));
  $("ntApps").hidden = apps.length < 2;
  const shown = all.filter((n) => (!ntView.app || n.pkg === ntView.app) && (!ntView.kind || (ntView.kind === "chat") === isChat(n)) &&
    (!q || [n.app, n.title, n.text, ...(n.lines || []), ...(n.messages || []).map((m) => m.text)].join(" ").toLowerCase().includes(q)));
  $("ntCount").textContent = !all.length ? "" : shown.length !== all.length ? `${shown.length} of ${all.length}` : nThings(all.length, "notification");
  $("ntClear").disabled = !all.some((n) => n.clearable);
  if (!shown.length) {
    list.className = "ntlist";
    list.replaceChildren(el("div", { className: "card empty", textContent: all.length ? "Nothing matches." : "No notifications on the phone. New ones appear here as they arrive." }));
    return;
  }
  if (ntView.group) {
    // One card per app, newest app first, its notifications under it.
    const groups = new Map();
    for (const n of shown) { if (!groups.has(n.pkg)) groups.set(n.pkg, []); groups.get(n.pkg).push(n); }
    list.className = "ntgroups";
    list.replaceChildren(...[...groups].map(([pkg, items]) => {
      const img = el("span", { className: "ph" });
      appIcon(pkg).then((e) => { if (e.url) img.replaceWith(el("img", { src: e.url, alt: "" })); });
      const isMuted = notifs.muted.has(pkg);
      const head = el("div", { className: "ntg-head" }, img, el("b", { textContent: items[0].app }), el("span", { className: "muted small", textContent: `${items.length} · ${notifWhen(items[0].time)}` }), el("span", { className: "nt-gap" }),
        ntIconBtn(isMuted ? "bell-off" : "bell", isMuted ? `Unmute ${items[0].app}: show its pop-ups again` : `Mute ${items[0].app}: no pop-ups from it; its notifications still arrive here`, () => toggleMute(pkg), isMuted ? "on" : ""),
        items.some((n) => n.clearable) ? ntIconBtn("trash-2", `Clear ${items[0].app}'s notifications on the phone`, () => dismissMany(items, items[0].app)) : "");
      return el("section", { className: "card ntg" + (isMuted ? " muted" : "") }, head, el("div", { className: "ntg-list" }, ...items.map((n) => notifCard(n, false, true))));
    }));
  } else {
    // By day: Today, Yesterday, Earlier.
    const day = (t) => { const d = new Date(t).toDateString(); return d === new Date().toDateString() ? "Today" : d === new Date(Date.now() - 86_400_000).toDateString() ? "Yesterday" : "Earlier"; };
    // One card per day, its notifications as rows (newest first).
    const days = new Map();
    for (const n of shown) { const d = day(n.time); if (!days.has(d)) days.set(d, []); days.get(d).push(n); }
    list.className = "ntdays";
    list.replaceChildren(...[...days].map(([d, items]) => el("section", { className: "card ntg ntday" },
      el("div", { className: "ntg-head" }, el("b", { textContent: d }), el("span", { className: "muted small", textContent: String(items.length) })),
      el("div", { className: "ntg-list" }, ...items.map((n) => notifCard(n, false))))));
  }
}
$("ntSearch").addEventListener("input", renderNotifs);
$("ntSearch").addEventListener("keydown", (e) => { if (e.key === "Escape" && $("ntSearch").value) { e.stopPropagation(); $("ntSearch").value = ""; renderNotifs(); } });
$("ntKind").addEventListener("click", (e) => { const b = e.target.closest("button[data-k]"); if (!b) return; ntView.kind = b.dataset.k; renderNotifs(); });
tipFor($("ntClear"), "Clear all: dismiss every notification on the phone");
armedClick($("ntClear"), async () => {
  const keys = [...notifs.items.values()].filter((n) => n.clearable).map((n) => n.key);
  if (!keys.length) return;
  await cc("notif.dismiss", { keys });
  toast(`Cleared ${keys.length} notifications on the phone`);
}, () => {
  const n = [...notifs.items.values()].filter((x) => x.clearable).length;
  return { title: `Clear ${nThings(n, "notification")}?`, body: "They are dismissed on the phone too. Notifications that can't be cleared (music players, ongoing calls) stay.", confirm: "Clear all" };
});

function notifCard(n, popup, inGroup = false) {
  const icon_ = el("span", { className: "ph" });
  appIcon(n.pkg).then((e) => { if (e.url) icon_.replaceWith(el("img", { src: e.url, alt: "" })); });
  // In a group the app is in the group's heading, so the card starts with the time.
  // (and its title, so title, time and buttons share one line).
  const head = el("div", { className: "nh" }, ...(inGroup ? (n.title ? [el("span", { className: "nt", textContent: n.title })] : []) : [icon_, el("span", { className: "an", textContent: n.app }), el("span", { textContent: "·" })]),
    el("span", { className: "nwhen", textContent: popup ? fmtDate(n.time) : notifWhen(n.time), title: new Date(n.time).toLocaleString() }), el("span", { className: "sp" }));
  if (!popup) {
    const text = [n.title, ...(n.messages?.length ? n.messages.map((m) => `${m.me ? "You" : m.sender || ""}${m.me || m.sender ? ": " : ""}${m.text}`) : n.lines?.length ? n.lines : [n.text])].filter(Boolean).join("\n");
    head.append(ntIconBtn("copy", "Copy the text", () => navigator.clipboard.writeText(text).then(() => toast("Copied"))));
    if (!inGroup) head.append(ntIconBtn(notifs.muted.has(n.pkg) ? "bell-off" : "bell", notifs.muted.has(n.pkg) ? `Unmute ${n.app}: show its pop-ups again` : `Mute ${n.app}: no pop-ups from it`, () => toggleMute(n.pkg), notifs.muted.has(n.pkg) ? "on" : ""));
  }
  if (n.clearable || popup) head.append(ntIconBtn("x", popup ? "Close" : "Dismiss on the phone", () => (popup ? closeNotifToast(n.key) : cc("notif.dismiss", { keys: [n.key] }))));
  const body = el("div", { style: "min-width:0;flex:1" });
  if (n.title && !inGroup) body.append(el("div", { className: "nt", textContent: n.title }));
  if (n.messages?.length) {
    const msgs = n.messages.slice(popup ? -3 : -6);
    body.append(el("div", { className: "msgs" }, ...msgs.map((m) => el("div", { className: m.me ? "me" : "" },
      n.conversation || m.me || (m.sender && m.sender !== n.title) ? el("b", { textContent: `${m.me ? "You" : m.sender}: ` }) : "", m.text))));
  } else if (n.lines?.length) {
    body.append(el("div", { className: "msgs" }, ...n.lines.slice(popup ? -3 : -8).map((l) => el("div", { textContent: l }))));
  } else if (n.text) body.append(el("div", { className: "nx", textContent: n.text }));
  const b = el("div", { className: "nb" });
  if (n.largeIcon) b.append(el("img", { className: "av", src: `data:image/png;base64,${n.largeIcon}`, alt: "" }));
  b.append(body);
  const card = el("div", { className: "ncard" }, head, b);
  const acts = el("div", { className: "na" });
  const reply = n.actions?.find((a) => a.reply);
  let rbox = null;
  const openReply = () => {
    if (rbox) { rbox.querySelector("input")?.focus(); return; }
    rbox = replyBox(n, reply, () => { if (popup) closeNotifToast(n.key); });
    card.append(rbox); rbox.querySelector("input").focus();
    if (popup) notifs.toasts.get(n.key)?.hold();
  };
  if (reply) { const r = el("button", { className: "btn sm primary", type: "button", textContent: reply.title || "Reply" }); r.onclick = openReply; acts.append(r); }
  for (const a of (n.actions || []).filter((a) => !a.reply).slice(0, 3)) {
    const btn = el("button", { className: "btn sm", type: "button", textContent: a.title });
    btn.onclick = async () => {
      busy(btn, true, "…");
      try { await cc("notif.action", { key: n.key, action: a.i }); toast(`${a.title} · ${n.app}`); if (popup) closeNotifToast(n.key); }
      catch (e) { showError(e); } finally { if (btn.isConnected) busy(btn, false); }
    };
    acts.append(btn);
  }
  if (acts.childElementCount) card.append(acts);
  card.openReply = openReply;
  return card;
}

const replyToast = (n, r) => r?.via === "sms" ? `SMS sent to ${r.to}`
  : r?.opensScreen ? `Sent to ${n.app}. It finishes on the phone's screen, so unlock the phone if it doesn't go.` : `Replied in ${n.app}`;

function replyBox(n, action, done) {
  const input = el("input", { type: "text", placeholder: `Reply to ${n.title || n.app}…`, maxLength: 2000 });
  const send = el("button", { className: "btn sm primary", type: "submit", textContent: "Send" });
  const go = async (text) => {
    text = text.trim(); if (!text) return;
    busy(send, true, "…");
    try {
      toast(replyToast(n, await cc("notif.reply", { key: n.key, action: action.i, text }))); input.value = ""; done?.();
    } catch (e) { showError(e); }
    finally { if (send.isConnected) busy(send, false); }
  };
  const form = el("form", {}, input, send);
  form.onsubmit = (e) => { e.preventDefault(); go(input.value); };
  const chips = el("div", { className: "chips" }, ...notifs.quick.map((q) => {
    const c = el("button", { className: "chip", type: "button", textContent: q, title: "Send this reply" });
    c.onclick = () => go(q);
    return c;
  }));
  return el("div", { className: "rbox" }, chips, form);
}

// Pop-ups: newest at the bottom of the stack (above a call card), at most three, each for 8 s
// unless the pointer is on it or a reply is being written.
function popNotif(n, updateOnly = false) {
  const old = notifs.toasts.get(n.key);
  // The same message can arrive twice in a row (its own alert, then its group's): don't notify twice.
  if (old && Date.now() - old.shownAt < 3000) updateOnly = true;
  const card = notifCard(n, true);
  if (old) { clearTimeout(old.timer); old.el.replaceWith(card); }
  else if (updateOnly) return;
  else $("popStack").insertBefore(card, $("callPop"));
  const t = { el: card, timer: 0, held: false, shownAt: updateOnly && old ? old.shownAt : Date.now() };
  t.arm = () => { clearTimeout(t.timer); if (!t.held) t.timer = setTimeout(() => closeNotifToast(n.key), 8000); };
  t.hold = () => { t.held = true; clearTimeout(t.timer); };
  card.addEventListener("mouseenter", () => clearTimeout(t.timer));
  card.addEventListener("mouseleave", () => t.arm());
  notifs.toasts.set(n.key, t); t.arm();
  while (notifs.toasts.size > 3) closeNotifToast(notifs.toasts.keys().next().value);
  if (!updateOnly && !document.hasFocus()) {
    const id = `n${++notifs.seq}`; notifs.sysIds.set(id, n.key);
    if (notifs.sysIds.size > 50) notifs.sysIds.delete(notifs.sysIds.keys().next().value);
    const last = n.messages?.at(-1);
    notifyApi?.show({ id, title: n.title ? `${n.title} · ${n.app}` : n.app, body: last ? (!last.me && last.sender && last.sender !== n.title ? `${last.sender}: ${last.text}` : last.text) : n.text || "",
      reply: !!n.actions?.some((a) => a.reply), icon: n.largeIcon ? `data:image/png;base64,${n.largeIcon}` : notifs.icons.get(n.pkg)?.url || "" }).catch(() => {});
  }
}

function closeNotifToast(key) {
  const t = notifs.toasts.get(key); if (!t) return;
  clearTimeout(t.timer); t.el.remove(); notifs.toasts.delete(key);
}

// ---------- screen mirror (./mirror.js) ----------
mirrorTab = initMirror({
  cc, getDeviceFacts, runInstall, sh, show, withSync,
  adb: () => adb, autotest: () => autotest, connectedVia: () => connectedVia, current: () => current,
});
const { SCRCPY_VERSION, mirrorPrefs, shotBlur, startMirror, stopMirror } = mirrorTab;

// The Screenshot page lives in ./screenshot.js (set up at the end of this file).
let shotTab = null;

// The ADB shell page lives in ./shell.js (set up at the end of this file).

// ---------- debloat (community package list from Universal Android Debloater Next Generation) ----------
// The list (GPL-3.0) is not bundled: it's downloaded from the UAD-ng GitHub repository when the user
// asks for it and cached locally. Each entry says what a package does and how safe it is to remove.
// "Remove" uninstalls the package for the current user only (pm uninstall -k --user 0): the APK stays
// on the system partition, so it can always be restored here, and a factory reset brings it back.
const UAD_URL = "https://raw.githubusercontent.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/main/resources/assets/uad_lists.json";
const UAD_CACHE = "andromon-uad-v1";
const SAFETY = {
  Recommended: { rank: 1, hint: "Safe to remove for most people." },
  Advanced: { rank: 2, hint: "Removes a feature you may use. Read the description." },
  Expert: { rank: 3, hint: "Can break things. Only if you know what it does." },
  Unsafe: { rank: 4, hint: "Can break the phone or make it bootloop. Don't remove." },
  Unlisted: { rank: 5, hint: "Not reviewed yet." },
};
const STATUS_LABEL = { installed: "Installed", disabled: "Disabled", removed: "Removed" };
let debloat = { list: null, fetchedAt: null, phone: null, safety: "Recommended", group: "", status: "present", q: "", selected: new Set() };

async function readUadCache() {
  try {
    const cache = await caches.open(UAD_CACHE);
    const res = await cache.match(UAD_URL);
    if (!res) return null;
    return { list: await res.json(), fetchedAt: Number(res.headers.get("x-fetched-at")) || null };
  } catch { return null; }
}
const downloadUadList = () => downloads.track("uad", "Debloat list", "raw.githubusercontent.com", (report, signal) => fetchUadList(report, signal));
async function fetchUadList(report, signal) {
  const res = await fetch(UAD_URL, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`Couldn't download the debloat list (HTTP ${res.status}).`);
  // Read in pieces so the download manager can show how much has arrived.
  const parts = []; let got = 0;
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read(); if (done) break;
    parts.push(value); got += value.length; report(got, 0);
  }
  const text = await new Blob(parts).text();
  const list = JSON.parse(text);
  if (!list || typeof list !== "object" || Array.isArray(list)) throw new Error("The debloat list has an unexpected format.");
  const fetchedAt = Date.now();
  try {
    const cache = await caches.open(UAD_CACHE);
    await cache.put(UAD_URL, new Response(text, { headers: { "content-type": "application/json", "x-fetched-at": String(fetchedAt) } }));
  } catch {}
  return { list, fetchedAt };
}

async function loadDebloat(force = false) {
  if (!debloat.list) {
    const cached = await readUadCache();
    if (cached) Object.assign(debloat, cached);
  }
  if (!debloat.list) { showDebloatIntro(); return; }
  $("dbIntro").hidden = true; $("dbMain").hidden = false;
  if (adb && (force || !debloat.phone || debloat.phone.serial !== adb.serial)) {
    $("dbRows").replaceChildren(loadingRow(5, "Reading packages on the phone…"));
    const [all, installed, disabled] = await Promise.all([
      sh("pm list packages --user 0 -u"), sh("pm list packages --user 0"), sh("pm list packages --user 0 -d").catch(() => ""),
    ]);
    const inst = new Set(pkgLines(installed)), dis = new Set(pkgLines(disabled));
    const status = new Map();
    for (const p of pkgLines(all)) status.set(p, !inst.has(p) ? "removed" : dis.has(p) ? "disabled" : "installed");
    debloat.phone = { serial: adb.serial, status };
    debloat.selected = new Set([...debloat.selected].filter((p) => status.has(p)));
  }
  renderDebloat();
}

function showDebloatIntro() {
  $("dbMain").hidden = true;
  const box = $("dbIntro"); box.hidden = false;
  const btn = el("button", { className: "btn primary", textContent: "Download the list", type: "button" });
  btn.onclick = async () => {
    busy(btn, true, "Downloading…");
    try { Object.assign(debloat, await downloadUadList()); await loadDebloat(true); }
    catch (e) { showError(e); }
    finally { if (btn.isConnected) busy(btn, false); }
  };
  box.replaceChildren(
    el("h2", { textContent: "Remove pre-installed apps you don't use" }),
    el("p", { className: "muted", textContent: "Andromon uses the package list from Universal Android Debloater Next Generation (UAD-ng), a community project. For thousands of pre-installed Google, manufacturer and carrier packages, it says what each one does and how safe it is to remove." }),
    el("ul", { className: "muted" },
      el("li", { textContent: "Removal is for your user only. Nothing is deleted from the system partition, so you can restore any package here, and a factory reset brings everything back." }),
      el("li", { textContent: "The list (about 2 MB) is downloaded from GitHub once and kept on this computer. It's GPL-3.0 licensed and isn't bundled with Andromon." }),
    ),
    btn,
  );
}

function debloatRows() {
  const st = debloat.phone?.status || new Map();
  const q = debloat.q.toLowerCase();
  const rows = [];
  for (const [pkg, e] of Object.entries(debloat.list)) {
    const status = st.get(pkg);
    if (!status) continue; // only packages that exist on this phone
    if (debloat.status === "present" && status === "removed") continue;
    if (debloat.status === "removed" && status !== "removed") continue;
    const safety = SAFETY[e?.removal] ? e.removal : "Unlisted";
    if (debloat.safety !== "all" && safety !== debloat.safety) continue;
    if (debloat.group && e?.list !== debloat.group) continue;
    const desc = typeof e?.description === "string" ? e.description : "";
    if (q && !pkg.toLowerCase().includes(q) && !desc.toLowerCase().includes(q)) continue;
    rows.push({ pkg, safety, group: typeof e?.list === "string" ? e.list : "", desc, status });
  }
  return rows.sort((a, b) => SAFETY[a.safety].rank - SAFETY[b.safety].rank || a.pkg.localeCompare(b.pkg));
}

function renderDebloat() {
  if (!debloat.list) return;
  // Icons need the companion; find out once, then draw again so the rows can ask for them.
  if (!iconSource && adb) checkIconSource().then((s) => { if (s === "ready" && current === "debloat") renderDebloat(); }, () => {});
  const rows = debloatRows();
  const st = debloat.phone?.status || new Map();
  const onPhone = Object.keys(debloat.list).filter((p) => st.has(p));
  $("dbCount").textContent = `${rows.length} shown · ${onPhone.length} listed packages on this phone · ${onPhone.filter((p) => st.get(p) === "removed").length} removed`
    + (debloat.fetchedAt ? ` · list from ${new Date(debloat.fetchedAt).toLocaleDateString()}` : "");
  $("dbSafetyHint").textContent = debloat.safety === "all" ? "" : SAFETY[debloat.safety].hint;
  const groups = [...new Set(Object.values(debloat.list).map((e) => e?.list).filter((x) => typeof x === "string"))].sort();
  const sel = $("dbGroup");
  if (sel.options.length !== groups.length + 1) {
    sel.replaceChildren(el("option", { value: "", textContent: "All sources" }), ...groups.map((g) => el("option", { value: g, textContent: g === "Oem" ? "Manufacturer" : g })));
    sel.value = debloat.group;
  }

  const trs = rows.slice(0, 600).map((r) => {
    const cb = el("input", { type: "checkbox", checked: debloat.selected.has(r.pkg) });
    cb.onchange = () => { cb.checked ? debloat.selected.add(r.pkg) : debloat.selected.delete(r.pkg); updateDebloatSelection(); };
    const desc = el("div", { className: "desc", textContent: r.desc || "No description." });
    desc.onclick = () => desc.classList.toggle("open");
    return el("tr", {},
      el("td", { style: "width:28px" }, cb),
      el("td", {}, appIdent(r.pkg), desc),
      el("td", { className: "hide-sm muted small", textContent: r.group === "Oem" ? "Manufacturer" : r.group }),
      el("td", {}, el("span", { className: `badge safety-${r.safety.toLowerCase()}`, textContent: r.safety, title: SAFETY[r.safety].hint })),
      el("td", { className: "small" + (r.status === "installed" ? " muted" : ""), textContent: STATUS_LABEL[r.status] }));
  });
  if (rows.length > 600) trs.push(el("tr", {}, el("td", { colSpan: 5, className: "empty no-art", textContent: `Showing the first 600 of ${rows.length}. Search to narrow it down.` })));
  $("dbRows").replaceChildren(...(trs.length ? trs : [el("tr", {}, el("td", { colSpan: 5, className: "empty", textContent: "Nothing matches on this phone." }))]));
  updateDebloatSelection();
}

function updateDebloatSelection() {
  const n = debloat.selected.size;
  const st = debloat.phone?.status || new Map();
  const risky = [...debloat.selected].filter((p) => ["Expert", "Unsafe"].includes(debloat.list[p]?.removal));
  $("dbSelCount").textContent = n ? `${n} selected` : "";
  for (const id of ["dbRemove", "dbDisable", "dbRestore"]) $(id).disabled = !n || !adb;
  $("dbRestore").disabled = ![...debloat.selected].some((p) => st.get(p) !== "installed") || !adb;
  const warn = $("dbWarn");
  warn.hidden = !risky.length;
  warn.textContent = risky.length ? `Your selection includes ${risky.length} Expert/Unsafe package${risky.length > 1 ? "s" : ""} (${risky.slice(0, 3).join(", ")}${risky.length > 3 ? "…" : ""}). Removing these can break features or stop the phone from starting.` : "";
}

async function debloatApply(action) {
  if (!adb) return;
  const pkgs = [...debloat.selected];
  const failed = [];
  let done = 0;
  const btn = $({ remove: "dbRemove", disable: "dbDisable", restore: "dbRestore" }[action]);
  busy(btn, true, "Working…");
  try {
    for (const p of pkgs) {
      btn.textContent = `${++done}/${pkgs.length}…`;
      const q = shQuote(p);
      let out = "";
      if (action === "remove") {
        out = await sh(`pm uninstall -k --user 0 ${q}`);
        if (!/Success/.test(out)) { failed.push(`${p}: ${pmError(out)}`); continue; }
      } else if (action === "disable") {
        out = await sh(`pm disable-user --user 0 ${q}`);
        if (!/new state/i.test(out)) { failed.push(`${p}: ${pmError(out)}`); continue; }
      } else {
        const status = debloat.phone?.status.get(p);
        if (status === "removed") {
          out = await sh(`cmd package install-existing --user 0 ${q} 2>&1 || pm install-existing --user 0 ${q}`);
          if (!/installed for user|Success/i.test(out)) { failed.push(`${p}: ${pmError(out)}`); continue; }
        }
        out = await sh(`pm enable --user 0 ${q}`);
      }
    }
  } finally { busy(btn, false); }
  debloat.selected.clear();
  await loadDebloat(true);
  if (failed.length) showError(`${failed.length} of ${pkgs.length} didn't work:\n${failed.slice(0, 8).join("\n")}${failed.length > 8 ? "\n…" : ""}`);
  else toast(`${{ remove: "Removed", disable: "Disabled", restore: "Restored" }[action]} ${pkgs.length} package${pkgs.length > 1 ? "s" : ""}`);
}

$("dbSearch").addEventListener("input", (e) => { debloat.q = e.target.value; renderDebloat(); });
$("dbSafety").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  debloat.safety = b.dataset.s;
  for (const x of $("dbSafety").children) x.classList.toggle("on", x === b);
  renderDebloat();
});
$("dbStatus").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  debloat.status = b.dataset.s;
  for (const x of $("dbStatus").children) x.classList.toggle("on", x === b);
  renderDebloat();
});
$("dbGroup").addEventListener("change", (e) => { debloat.group = e.target.value; renderDebloat(); });
$("dbSelectAll").addEventListener("click", () => {
  const rows = debloatRows();
  const all = rows.length && rows.every((r) => debloat.selected.has(r.pkg));
  for (const r of rows) all ? debloat.selected.delete(r.pkg) : debloat.selected.add(r.pkg);
  renderDebloat();
});
$("dbUpdate").addEventListener("click", async () => {
  const btn = $("dbUpdate"); busy(btn, true, "Downloading…");
  try { Object.assign(debloat, await downloadUadList()); await loadDebloat(true); toast("Debloat list updated"); }
  catch (e) { showError(e); } finally { busy(btn, false); }
});
const debloatNames = () => [...debloat.selected].map((pkg) => appMeta.get(pkg)?.label ? `${appMeta.get(pkg).label} (${pkg})` : pkg);
armedClick($("dbRemove"), () => debloatApply("remove"), () => ({
  title: `Remove ${nThings(debloat.selected.size, "app")} for this user?`, details: debloatNames(), confirm: `Remove ${debloat.selected.size}`,
  body: "They are uninstalled for you, but the phone keeps their built-in copies, so they can be put back from this page later. Removing the wrong system app can break a feature until it is restored.",
}));
armedClick($("dbDisable"), () => debloatApply("disable"), () => ({
  title: `Disable ${nThings(debloat.selected.size, "app")}?`, details: debloatNames(), confirm: `Disable ${debloat.selected.size}`,
  body: "They stay installed, but can't run and are hidden until you enable them again.",
}));
$("dbRestore").addEventListener("click", () => debloatApply("restore").catch(showError));

// ---------- Photos & Music (./media.js) ----------
mediaTab = initMedia({
  cc, sh, show, withCompanion, withSync,
  adb: () => adb, companionInfo: () => companionInfo, current: () => current, storageTab: () => storageTab,
});
const { closeViewer, loadMusic, loadPhotos, resetMedia, thumbObserver } = mediaTab;
// ---------- Wi‑Fi transfer (./wifitransfer.js) ----------
wifiTransfer = initWifiTransfer({ current: () => current });

// ---------- test automation (record & replay; see ./autotest.js) ----------
// The floating "Recording" badge on the phone (companion's RecOverlay). The badge lives as long as the
// connection opened here, so it disappears by itself if this app or the link goes away.
// Returns { update(steps, last), close() }, or { missing: "missing" | "outdated" } when the companion
// has to be installed first (pass install = true after the tester agreed to that).
async function openRecBadge({ steps = 0, last = "", install = false, onClose = null } = {}) {
  const phone = adb;
  if (!companionInfo) {
    const st = await companionStatus();
    if (st.state === "ready") companionInfo = st.info;
    else if (st.state === "stopped") companionInfo = await startCompanion(() => {});
    else if (install) companionInfo = await ensureCompanion(() => {});
    else return { missing: st.state };
  }
  // "Display over other apps": only the computer can switch it on without a trip to Settings.
  // Both the app-wide and the per-package setting: a Galaxy S20 kept refusing with only the second.
  await sh(`appops set --uid ${COMPANION_PKG} SYSTEM_ALERT_WINDOW allow; appops set ${COMPANION_PKG} SYSTEM_ALERT_WINDOW allow`).catch(() => {});
  const open = () => adb.createSocket(`localabstract:${COMPANION_SOCKET}`);
  let socket;
  try { socket = await open(); }
  catch { companionInfo = await startCompanion(() => {}); socket = await open(); }
  const enc = new TextEncoder();
  const writer = socket.writable.getWriter();
  const send = (o) => writer.write(enc.encode(JSON.stringify(o) + "\n"));
  let closed = false, timer = null, opened = false;
  // byUs = we closed it; otherwise the phone side went away (e.g. the companion was stopped).
  const close = (byUs = false) => {
    if (closed) return;
    closed = true; clearInterval(timer);
    Promise.resolve(socket.close()).catch(() => {});
    if (!byUs && opened) onClose?.();
  };
  try {
    await send({ id: 1, method: "rec.session", params: { steps, last } });
    const reader = socket.readable.getReader(), dec = new TextDecoder();
    let buf = "";
    while (!buf.includes("\n")) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
    }
    // Nothing more is expected, but the stream must keep draining; its end means the badge is gone.
    (async () => { try { for (;;) { const { done } = await reader.read(); if (done) break; } } catch {} close(); })();
    const reply = JSON.parse(buf.split("\n")[0] || "{}");
    if (reply.error) throw new Error(reply.error);
    if (!reply.result?.overlay) throw new Error("The phone didn't allow the recording badge to be shown over other apps");
  } catch (e) { close(true); throw e; }
  opened = true;
  timer = setInterval(() => { if (adb !== phone) close(true); else send({ ping: true }).catch(() => close()); }, 20_000);
  return { update: (n, text) => { if (!closed) send({ steps: n, last: text }).catch(() => close()); }, close: () => close(true) };
}

autotest = initAutotest({
  $, el, toast, showError, sh, shBytes, shQuote, withSync, download, armedClick,
  getAdb: () => adb, getMirror: () => mirrorTab.active(), startMirror, stopMirror,
  openRecBadge, companionPkg: COMPANION_PKG,
});
try { if (localStorage.getItem("andromon.debug")) { window.ddAutotest = autotest._debug; window.ddPhotoEditor = openPhotoEditor; window.ddEq = { attach: eqAttach, eq: eqState }; window.ddNotifs = { notifs, renderNotifs, popNotif }; } } catch {}

// ---------- developer tab (see ./devtools.js and ./dev/*.js) ----------
// ---------- ADB shell page (see ./shell.js); before the developer tools, which add saved snippets and history to it ----------
const shellTab = initShell({ $, el, toast, showError, sh, download, show, getAdb: () => adb });
// ---------- knowledge drawer: how each page works, and a tour of it (see ./knowledge.js) ----------
const knowledge = initKnowledge({ $, el, extras: { shell: () => ({ title: "Command guide", node: shellTab.guidePanel }) } });
shellTab.setOnPick(() => knowledge.close());
devtools = initDevtools({
  $, el, toast, showError, clearError, sh, shBytes, shQuote, withSync, download, armedClick, busy, makeSwitch, fmtSize,
  spinner, readAll, track, getAdb: () => adb,
  openExtraUsbPhone, swapMainPhone, phoneVia: (a) => phoneVia.get(a) || "usb",
});
apptesting = initAppTesting({
  $, el, toast, showError, clearError, sh, shBytes, shQuote, withSync, download, armedClick, busy, makeSwitch, fmtSize,
  spinner, readAll, track, getAdb: () => adb,
});

// ---------- the Shizuku page (see ./shizuku.js) ----------
shizukuCard = initShizuku({ $, el, toast, sh, shQuote, actionBtn, getAdb: () => adb });

// ---------- ReVanced page (see ./revanced.js) ----------
revancedTab = initRevanced({ $, el, toast, showError, clearError, sh, shQuote, withSync, busy, fmtSize, spinner, actionBtn, appIdent, getAdb: () => adb });
try { if (localStorage.getItem("andromon.debug")) window.ddRevanced = revancedTab._debug; } catch {}

// ---------- F-Droid page (see ./fdroid.js) ----------
recoveryTab = initRecovery({ $, el, toast, showError, clearError, fmtSize });
storageTab = initStorageMap({ $, el, sh, shQuote, fmtSize, toast, showError, armedClick, spinner });
batteryTab = initBattery({ $, el, sh, cc, companionReady: companionAvailable, showError, spinner });
memoryTab = initMemory({ $, el, sh, shQuote, fmtSize, toast, showError, spinner, actionBtn, appIdent, checkIcons: checkIconSource, getAdb: () => adb, appLabel: (pkg) => appMeta.get(pkg)?.label || "" });
repairTab = !REPAIR_ENABLED ? null : initRepair({
  $, el, toast, showError, clearError, armedClick, fmtSize, busy, makeSwitch, sh, shQuote, withSync, download, track, cc,
  getAdb: () => adb, companionReady: companionAvailable, allPhones, phoneName: (a) => a.banner?.model || a.serial, showView: (v) => show(v),
  qrImage: (text) => { const img = qrImage(text); img.alt = "QR code"; return img; },
  shopName: () => { try { return localStorage.getItem("andromon.repair.shop") || ""; } catch { return ""; } },
  privacy: { get: privacyOn, set: setPrivacy },
});
folderSync = initFolderSync({ $, el, sh, shQuote, withSync, getSerial: () => adb?.serial || "", fmtSize, fmtDate, toast, showError, armedClick, makeSwitch });
fdroidTab = initFdroid({ $, el, toast, showError, clearError, sh, shQuote, withSync, busy, fmtSize, spinner, actionBtn, getAdb: () => adb });

// ---------- phone links (see ./links.js) ----------
links = initLinks({
  $, el, toast, showError, clearError, sh, shQuote, busy, armedClick, cc, getAdb: () => adb,
  companionPkg: COMPANION_PKG, ensureCompanion, grantNotifAccess, restartEvents: () => startCallAlerts(),
});

// ---------- personal data: contacts extras, calendar, backup and restore (./people.js, ./calendar.js, ./backup.js) ----------
people = initPeople({
  $, el, toast, showError, clearError, busy, armedClick, cc, spinner, needPermission, getAdb: () => adb,
  getContacts: () => contactsCache, render: () => renderContacts(), reload: () => loadContacts(true),
});
calendarTab = initCalendar({
  $, el, toast, showError, clearError, busy, cc, download, spinner, withCompanion, needPermission, ensurePerms,
});
backup = initBackup({
  $, el, toast, showError, clearError, busy, armedClick, makeSwitch, cc, sh, shQuote, withSync, fmtSize, fmtDate, spinner, nameFor,
  getAdb: () => adb, companionInfo: () => companionInfo, companionAvailable, showSettings: () => show("settings/phone"),
  showAutomations: () => show("automations"), autoPhotosOn: () => !!automations?.uses("copyPhotos"),
  contactsVcf, addContacts, restoreSms, restoreCalls, calendar: () => calendarTab,
  contactsChanged: () => { contactsCache = null; },
  installApk: (parts, label, pkgName, progress) => runInstall({ pkg: { info: { label, package: pkgName }, obb: [] }, pick: { chosen: parts } }, progress),
});
try { if (localStorage.getItem("andromon.debug")) window.ddBackup = backup._debug; } catch {}

// The header stays in place while a page scrolls; its height tells sticky parts of a page where to stop.
new ResizeObserver(([e]) => document.querySelector(".app").style.setProperty("--head-h", `${Math.round(e.target.offsetHeight)}px`)).observe(document.querySelector("header.top"));
// ---------- screenshot page (see ./screenshot.js) ----------
shotTab = initScreenshot({ $, el, toast, showError, clearError, sh, shBytes, fmtSize, download, show, getAdb: () => adb, shotBlur });
// ---------- files page (see ./files.js) ----------
filesTab = initFiles({ $, el, toast, showError, clearError, busy, sh, shQuote, withSync, fmtSize, fmtDate, download, saveStream, getAdb: () => adb, LinuxFileType, cc });
// ---------- dropdown menus: every <select> gets the app's own menu (see ./dropdown.js) ----------
initDropdowns();
// ---------- download manager: the Downloads button in the page header (see ./downloads.js) ----------
downloads = initDownloads({ $, el, fmtSize, fmtDate, show });
// ---------- update check (updater.js): a pill in the header when a newer build is published ----------
{
  const updates = globalThis.andromon?.updates, pill = $("updBtn");
  const offer = (s) => { if (s?.last?.available) { pill.textContent = `Update to ${s.last.version}`; pill.hidden = false; } };
  pill.addEventListener("click", () => show("settings/about"));
  updates?.onEvent((ev) => { if (ev.kind === "available") { offer(ev.status); toast(`Andromon ${ev.status.last.version} is available`); } });
  updates?.status().then(offer).catch(() => {});
}
// ---------- settings tab: appearance, sidebar and a few switches (see ./settings.js) ----------
// With "Ask where to save each file" off, the main process saves downloads itself and says so here.
globalThis.andromon?.app?.onEvent((ev) => { if (ev.kind === "saved") toast(ev.ok ? `Saved ${ev.name}` : `Couldn't save ${ev.name}`); });
document.querySelector(".app").classList.toggle("privacy", privacyOn()); // technician mode, as left last time
const privacyBlur = initPrivacyBlur({ toast }); // Settings › Accessibility › Blur personal data
// ---------- Feedback: report a bug or send feedback on GitHub (see ./feedback.js) ----------
// The versions a bug report needs; no names, serials or anything else from the phone.
async function feedbackDetails() {
  const api = globalThis.andromon;
  const [upd, info, pc] = await Promise.all([api?.updates?.status(), api?.app?.info(), api?.app?.computer?.()].map((p) => Promise.resolve(p).catch(() => null)));
  const browser = navigator.userAgent.match(/(Edg|Chrome)\/(\d+)/);
  const computer = pc
    ? `${pc.os} ${pc.osVersion || ""}`.trim() + (pc.arch ? ` (${pc.arch})` : "") + (info?.versions?.electron ? ` · Electron ${info.versions.electron}` : "")
    : `${/Mac/.test(navigator.platform) ? "macOS" : /Win/.test(navigator.platform) ? "Windows" : "Linux"}, web version in ${browser ? `${browser[1] === "Edg" ? "Edge" : "Chrome"} ${browser[2]}` : "a browser"}`;
  let phone = "not connected", companion = "";
  if (adb) {
    const [maker, model, release, sdk] = await Promise.all(["ro.product.manufacturer", "ro.product.model", "ro.build.version.release", "ro.build.version.sdk"]
      .map((p) => sh(`getprop ${p}`).then((v) => v.trim()).catch(() => "")));
    phone = `${maker} ${model}`.trim() + `, Android ${release || "?"} (API ${sdk || "?"})`;
    companion = companionInfo ? `${companionInfo.versionName || "?"} (${companionInfo.version})` : "not running";
  }
  return [["Andromon", versionLabel(upd?.current, pkg.version)], ["Computer", computer], ["Phone", phone], ["Companion", companion]];
}
const feedback = initFeedback({ el, toast, details: feedbackDetails }); // opened from Settings › Feedback and Search

// ---------- Settings › AI features: the tools the MCP server offers to AI apps (see ./mcp.js and ../mcp.js) ----------
const mcpUi = globalThis.andromon?.mcp ? initMcp({
  el, sh, shBytes, shQuote, cc, toast, fmtSize, withSync, LinuxFileType, getAdb: () => adb, nameFor,
  appLabel: (pkg) => appMeta.get(pkg)?.label || "", sensitive: SENSITIVE_PERMISSIONS, companionPkg: COMPANION_PKG,
  notifsOn: () => notifs.on, notifications: () => [...notifs.items.values()],
}) : null;
// ---------- AI features (./ai.js): off until the person opts in, in Settings › AI features ----------
// AI access (the MCP server) left on from before, while AI features are off, is stopped.
if (!ai.on()) globalThis.andromon?.mcp?.status().then((st) => { if (st?.enabled) globalThis.andromon.mcp.setEnabled(false); }).catch(() => {});
ai.onChange((on) => { if (!on && globalThis.andromon?.mcp) globalThis.andromon.mcp.setEnabled(false).catch(() => {}); });
// Voice typing and Ask your phone were removed: forget their settings, and the speech model voice typing
// may have downloaded.
try { localStorage.removeItem("andromon.voice"); localStorage.removeItem("andromon.assistant"); } catch {}
globalThis.caches?.delete("transformers-cache").catch(() => {});
let searchUi = null; // Search everything (set up below), for the tray menu
settingsUi = initSettings({
  mcp: mcpUi,
  privacyBlur, feedback,
  $, el, makeSwitch, fmtSize, fmtDate, busy, showError, toast, armedClick, companionVersion: COMPANION_VERSION, scrcpyVersion: SCRCPY_VERSION,
  mirror: mirrorPrefs, shot: shotPrefs, shell: shellPrefs,
  downloads,
  notifs: {
    get: () => notifs.on,
    set: (on) => { notifs.on = !!on; lsSet("andromon.notifs", notifs.on); if (!notifs.on) resetNotifs(); startCallAlerts(); renderNotifCard(); },
    muted: () => [...notifs.muted].map((pkg) => ({ pkg, label: notifs.icons.get(pkg)?.app || pkg })),
    unmute: (pkg) => { notifs.muted.delete(pkg); lsSet("andromon.notifMuted", [...notifs.muted]); renderNotifCard(); },
    quick: () => notifs.quick,
    setQuick: (lines) => { notifs.quick = lines.map((l) => l.trim()).filter(Boolean).slice(0, 12); lsSet("andromon.quickReplies", notifs.quick); return notifs.quick; },
  },
  showAutomations: () => show("automations"),
  photoCopy: () => backup?.auto,
  wifiMethod: { NAMES: wifiTransfer.METHOD_NAMES, NOTES: wifiTransfer.METHOD_NOTES },
  uad: { read: readUadCache, update: async () => { Object.assign(debloat, await downloadUadList()); } },
  callAlerts: {
    get: () => callAlerts.on,
    set: (on) => {
      callAlerts.on = !!on;
      try { localStorage.setItem("andromon.callAlerts", on ? "on" : "off"); } catch {}
      if (!on) hideCallPop();
      startCallAlerts();
    },
  },
  notifPopups: { get: () => notifs.popups, set: (on) => { notifs.popups = !!on; lsSet("andromon.notifPopups", notifs.popups); renderNotifCard(); } },
  wifiAuto: wadbApi ? { get: () => !!wadbUi.auto, set: async (on) => { wadbUi.auto = await wadbApi.setAuto(on); if (wadbUi.auto) maybeAutoConnect(); return wadbUi.auto; } } : null,
  usbAuto: navigator.usb ? { get: () => flagOn(USB_AUTO_KEY), set: (on) => { setFlag(USB_AUTO_KEY, on); if (on) autoConnectUsb().catch(console.warn); return !!on; } } : null,
  clipShare: clipSync.available ? { get: () => localStorage.getItem(CLIP_KEY) === "1", set: (on) => { setFlag(CLIP_KEY, on); clipSync.sync(); return !!on; } } : null,
  devMode: { get: devModeOn, set: setDevMode },
  adbTakeover: adbRelease?.guard ? { get: () => takeoverWanted(), set: (on) => { setFlag(TAKEOVER_KEY, on); syncTakeover(); return !!on; } } : null,
});
// ---------- Controls page (see ./controls.js) ----------
controlsTab = initControls({ $, el, sh, shQuote, toast, showError, clearError, confirmDialog, getAdb: () => adb, show });
controlsTab.bindQuick($("qaBtn"), $("qaPanel")); // Quick actions at the top of every page

// ---------- Wallpapers & tones page (see ./wallpapers.js) ----------
wallpapersTab = initWallpapers({
  $, el, cc, sh, shQuote, withSync, toast, showError, busy, fmtSize, download, spinner, getAdb: () => adb,
  companionState: () => companionStatus(),
  ensureCompanion: async () => { companionInfo = await ensureCompanion(() => {}); },
});

// ---------- Automations page (see ./automations.js) ----------
automations = initAutomations({
  $, el, makeSwitch, toast, showError, armedClick, sh, shQuote, fmtDate, fmtSize, getAdb: () => adb,
  notify: notifyApi, appLabel: (pkg) => appMeta.get(pkg)?.label || "",
  notifsOn: () => notifs.on, showSettings: (page) => show(`settings/${page}`),
  run: {
    copyPhotos: () => backup.auto.run(),
    backup: () => backup.backupNow(),
    syncFolders: () => folderSync.syncAll(),
    ramManager: () => ramManagerNow(),
  },
  // The two Settings switches this page replaces; their state becomes rules once.
  legacy: {
    photos: { on: () => backup?.auto.legacyOn(), off: () => backup?.auto.retire() },
    ram: { on: ramAuto, off: () => { try { localStorage.setItem(RAM_AUTO_KEY, "0"); } catch {} } },
  },
});

// ---------- Search everything: Ctrl/⌘ + K (see ./search.js) ----------
{
  // The phone's app list for search, when the Apps page hasn't loaded it.
  let searchApps = { phone: null, list: null };
  const prefersDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = () => (settingsUi.mode() === "system" ? prefersDark() : settingsUi.mode() === "dark");
  const search = initSearch({
    el, sh, shQuote, toast, show, getAdb: () => adb,
    pages: () => [...$("nav").querySelectorAll("button[data-view]")].map((b) => ({
      view: b.dataset.view, title: b.querySelector("span")?.textContent || b.dataset.view,
      icon: () => { const s = b.querySelector("svg")?.cloneNode(true); s?.classList.add("sp-svg"); return el("span", { className: "sp-ic" }, s || ""); },
      disabled: b.disabled, why: `Connect a phone to open ${b.querySelector("span")?.textContent || "this page"}`,
      sub: b.disabled ? "Needs a phone" : "", keywords: b.title,
    })),
    settings: () => [
      ...settingsUi.pageList().map((p) => ({ page: p.id, title: p.title, sub: `Settings · ${p.sub}`, pageTitle: "Settings" })),
      ...settingsUi.index(),
    ],
    actions: () => [
      adb ? { title: "Disconnect the phone", sub: "Ends the connection", run: () => $("disconnectBtn").click(), keywords: "unplug stop" }
        : { title: "Connect a phone", sub: "USB cable", run: () => $("connectBtn").click(), keywords: "plug usb add" },
      { title: isDark() ? "Switch to light mode" : "Switch to dark mode", sub: "Appearance", run: () => settingsUi.setMode(isDark() ? "light" : "dark"), keywords: "theme dark light night" },
      { title: "New automation", sub: "Automations", run: () => { automations.newRule(); show("automations"); }, keywords: "rule when trigger automate" },
      { title: adb ? "Take a screenshot" : "Take a screenshot (needs a phone)", sub: "Screenshot page", run: () => show("screen"), disabled: !adb, why: "Connect a phone first", keywords: "capture screen picture" },
      { title: privacyBlur.get() ? "Stop blurring personal data" : "Blur personal data", sub: "Ctrl/⌘ + Shift + P", run: () => privacyBlur.set(!privacyBlur.get()), keywords: "privacy hide pii" },
      { title: settingsUi.isRail() ? "Expand the sidebar" : "Collapse the sidebar", sub: "Ctrl/⌘ + B", run: () => settingsUi.setRail(!settingsUi.isRail()), keywords: "sidebar rail menu" },
      { title: "Check for updates", sub: "About and updates", run: () => show("settings/about"), keywords: "update version new" },
      { title: "Report a bug", sub: "Opens GitHub", run: () => feedback.open("bug"), keywords: "feedback issue problem" },
    ],
    apps: () => {
      if (apps.length) return apps.map((a) => ({ pkg: a.pkg, label: appMeta.get(a.pkg)?.label || "" }));
      return searchApps.phone === adb ? searchApps.list : null;
    },
    warmUp: () => {
      if (!adb || apps.length || searchApps.phone === adb) return;
      const phone = adb; searchApps = { phone, list: null };
      sh("pm list packages --user 0").then((out) => {
        if (adb !== phone) return;
        searchApps.list = pkgLines(out).map((pkg) => ({ pkg, label: appMeta.get(pkg)?.label || "" }));
      }).catch(() => {});
    },
    contacts: () => contactsCache,
    threads: () => (smsList ? threads.map((t) => ({ name: (t.people.length ? t.people : [t.address]).map((a) => nameFor(a) || a).join(", "), address: t.address, msgs: t.msgs })) : null),
    openIn: (view, inputId, text) => { $(inputId).value = text; show(view); $(inputId).dispatchEvent(new Event("input")); },
    openSetting: (page, title) => { settingsUi.open(page, title); show("settings"); },
    revealFile: (path) => { filesTab.reveal(path); show("files"); },
  });
  const btn = $("searchBtn");
  if (btn) {
    const keys = /Mac/.test(navigator.platform) ? "⌘K" : "Ctrl+K";
    btn.title = `Search everything (${keys}): pages, settings, apps, contacts, messages and files`;
    btn.setAttribute("aria-keyshortcuts", /Mac/.test(navigator.platform) ? "Meta+K" : "Control+K");
    btn.addEventListener("click", () => search.open());
  }
  searchUi = search;
}

// ---------- the menu bar / tray icon (see ../tray.js): what its menu shows, and what is picked in it ----------
{
  const trayApi = globalThis.andromon?.tray;
  if (trayApi) {
    let phoneOf = null, phoneName = "";
    const push = async () => {
      if (!adb) { phoneOf = null; phoneName = ""; }
      else if (phoneOf !== adb) { phoneOf = adb; phoneName = (await sh("getprop ro.product.model").catch(() => "")).trim() || adb.serial; }
      trayApi.status({ phone: phoneName, rules: automations?.activeCount() || 0, mcp: !!mcpUi?.status()?.running, mcpAvailable: !!mcpUi }).catch(() => {});
    };
    push(); setInterval(() => push().catch(() => {}), 5000);
    trayApi.onAction((a) => {
      if (a === "search") searchUi?.open();
      else if (a === "automations") show("automations");
      else if (a === "settings") show("settings");
      else if (a === "toggle-mcp") globalThis.andromon.mcp.setEnabled(!mcpUi?.status()?.running).then((st) => { toast(st.running ? "AI access is on" : "AI access is off"); push(); }).catch(showError);
    });
  }
}

// A phone already plugged in when the app opens is connected straight away.
autoConnectUsb().catch(console.warn);
