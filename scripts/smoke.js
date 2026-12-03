// Smoke tests: start the desktop app from source and check that the basics work, through Chrome's
// debugging protocol. `npm run smoke` (builds the page first). Needs nothing extra: Node 22's built-in
// WebSocket talks to the window.
//
// The app runs on a throwaway profile (ANDROMON_TEST_PROFILE, see main.js), never your own settings,
// adb key or phones, and is closed at the end.
//
// With a phone or emulator that `adb devices` lists, two more tests run:
//  - sharing: Andromon reaches it through the adb server already running here (src/adbserver.js);
//  - an emulator is also connected by address over its adb port, like "Connect by address", and the
//    Overview has to show it. An emulator needs no "Allow USB debugging?" tap (ro.adb.secure=0).
// Pick one with ANDROID_SERIAL; without adb these are skipped, not failed.
//
// Exit code 0 when every test passed.

const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.env.SMOKE_PORT) || 9339;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- adb on this computer (optional) ----------
function adbCli(...args) {
  try { return execFileSync("adb", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000 }).trim(); } catch { return null; }
}
function pickDevice() {
  const out = adbCli("devices");
  if (out == null) return null;
  const ready = out.split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p[1] === "device").map((p) => p[0]);
  const want = process.env.ANDROID_SERIAL;
  return want ? (ready.includes(want) ? want : null) : ready[0] || null;
}

// ---------- the app, and a debugging connection to its window ----------
async function launch(profile) {
  const electron = require("electron"); // the path to Electron's binary, from node_modules
  const child = spawn(electron, [".", "--hidden", `--remote-debugging-port=${PORT}`], {
    cwd: ROOT, env: { ...process.env, ANDROMON_TEST_PROFILE: profile }, stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => { log += d; });
  child.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 60; i++) {
    await wait(500);
    if (child.exitCode != null) throw new Error(`The app quit at start (code ${child.exitCode}):\n${log.slice(-2000)}`);
    try {
      const pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = pages.find((p) => p.type === "page" && p.url.startsWith("app://andromon/") && !/splash/.test(p.url));
      if (page) return { child, page, log: () => log };
    } catch {}
  }
  child.kill();
  throw new Error("The app's window didn't appear within 30 seconds");
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const calls = new Map(), handlers = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && calls.has(m.id)) {
      const { resolve, reject } = calls.get(m.id); calls.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    } else if (m.method) for (const h of handlers) h(m);
  };
  const ready = new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("Couldn't reach the window's debugger")); });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id; calls.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params }));
  });
  // Runs an expression (or async function body) in the page and returns its value.
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { ready, send, evaluate, on: (h) => handlers.push(h), close: () => ws.close() };
}

async function until(page, expression, what, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await page.evaluate(expression).catch(() => false)) return;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await wait(250);
  }
}

// ---------- the tests ----------
const results = [];
async function test(name, fn) {
  const t0 = Date.now();
  try {
    const skipped = await fn();
    results.push({ name, ok: true, skipped: typeof skipped === "string" ? skipped : null });
    console.log(`${skipped ? "○ skip" : "✓ pass"}  ${name}${typeof skipped === "string" ? ` (${skipped})` : ""}  ${Date.now() - t0} ms`);
  } catch (e) {
    results.push({ name, ok: false, error: e.message });
    console.log(`✗ FAIL  ${name}\n        ${e.message.split("\n").join("\n        ")}`);
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "andromon-smoke-"));
  const serial = pickDevice();
  console.log(`Andromon smoke tests · profile ${profile} · phone: ${serial || "none (adb tests skipped)"}`);
  const app = await launch(profile);
  const page = cdp(app.page.webSocketDebuggerUrl);
  await page.ready;
  const exceptions = [];
  let connected = false;
  page.on((m) => { if (m.method === "Runtime.exceptionThrown") exceptions.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
  await page.send("Runtime.enable");

  try {
    await test("The window opens with its sidebar", async () => {
      await until(page, `!!document.querySelector("#nav button[data-view=overview]")`, "the sidebar");
      await wait(1500); // let start-up work (update check, Wi‑Fi browse) run, so its errors are caught below
    });

    await test("Every stylesheet loads, and the page is styled", async () => {
      const r = await page.evaluate(`(() => {
        const links = [...document.querySelectorAll('link[rel="stylesheet"]')];
        const broken = links.filter((l) => !l.sheet || !l.sheet.cssRules.length).map((l) => l.getAttribute("href"));
        const nav = getComputedStyle(document.getElementById("nav"));
        return { count: links.length, broken, navStyled: nav.display !== "block" || nav.position !== "static" };
      })()`);
      expect(!r.broken.length, `Stylesheets that didn't load: ${r.broken.join(", ")}`);
      expect(r.navStyled, "The sidebar has no styles");
      if (process.env.SMOKE_SHOTS) {
        const shot = await page.send("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(path.join(process.env.SMOKE_SHOTS, "connect-screen.png"), Buffer.from(shot.data, "base64"));
      }
    });

    await test("Nothing throws while starting", async () => {
      expect(!exceptions.length, `Uncaught errors:\n${exceptions.join("\n")}`);
    });

    await test("The connect screen speaks to desktop users (no WebUSB or Chrome advice)", async () => {
      const text = await page.evaluate(`document.getElementById("intro").innerText`);
      expect(/Connect an Android phone/.test(text), `Unexpected intro: ${text.slice(0, 200)}`);
      expect(!/WebUSB|Chrome or Edge|kill-server/i.test(text), `The intro still mentions the web version: ${text}`);
    });

    await test("Sidebar: More tools holds the extras and starts folded; Developer is hidden", async () => {
      const r = await page.evaluate(`(() => {
        const more = document.querySelector('.ngroup[data-group="more"]'), dev = document.querySelector('.ngroup[data-group="dev"]');
        return { views: [...more.querySelectorAll("button[data-view]")].map((b) => b.dataset.view), folded: more.classList.contains("closed"),
          devHidden: dev.hidden, devVisible: dev.offsetParent !== null };
      })()`);
      expect(["revanced", "fdroid", "shizuku", "automations", "recovery", "wallpapers"].every((v) => r.views.includes(v)), `More tools has ${r.views}`);
      expect(r.folded, "More tools should start folded");
      expect(r.devHidden && !r.devVisible, "The Developer group should be hidden without Developer mode");
    });

    await test("Developer mode shows the Developer group, and the setting is there", async () => {
      await page.evaluate(`(async () => {
        document.querySelector('#nav button[data-view="settings"]').click();
        await new Promise((r) => setTimeout(r, 300));
      })()`);
      const found = await page.evaluate(`[...document.querySelectorAll(".set-row b, .set-row .set-text b")].some((b) => /Developer mode/.test(b.textContent)) || document.body.innerText.includes("Appearance")`);
      expect(found, "Settings didn't open");
      await page.evaluate(`localStorage.setItem("andromon.devMode", "1"); location.reload()`).catch(() => {});
      await wait(500);
      await until(page, `!!document.querySelector('.ngroup[data-group="dev"]') && !document.querySelector('.ngroup[data-group="dev"]').hidden`, "the Developer group after turning on Developer mode");
      await page.evaluate(`localStorage.setItem("andromon.devMode", "0"); location.reload()`).catch(() => {});
      await wait(500);
      await until(page, `!!document.querySelector('#nav button[data-view=overview]')`, "the page after reload");
    });

    await test("The version says which code this build was made from", async () => {
      const stamp = JSON.parse(fs.readFileSync(path.join(ROOT, "build-stamp.json"), "utf8"));
      const cur = await page.evaluate(`window.andromon.updates.status().then((s) => s.current)`);
      expect(cur && cur.version, "No version reported");
      if (!stamp.commit) return "not a git checkout";
      expect(cur.commit === stamp.commit, `The app reports commit "${cur.commit}", the build stamp says "${stamp.commit}"`);
      expect(cur.dirty === stamp.dirty, "The local-changes flag doesn't match the build stamp");
    });

    await test("Shares a phone with the adb server already running on this computer", async () => {
      if (!serial) return "no phone or emulator in adb devices";
      const model = adbCli("-s", serial, "shell", "getprop", "ro.product.model");
      // The sharing module and the adb library, bundled for the page on the fly.
      const bundle = require("esbuild").buildSync({
        stdin: { contents: 'export { openViaAdbServer } from "./src/adbserver.js"; export { Adb } from "@yume-chan/adb";', resolveDir: ROOT, loader: "js" },
        bundle: true, format: "iife", globalName: "__smokeAdb", write: false, target: "chrome120",
      }).outputFiles[0].text;
      await page.evaluate(bundle);
      const got = await page.evaluate(`(async () => {
        const t = await __smokeAdb.openViaAdbServer(window.andromon.devnet, ${JSON.stringify(serial)});
        if (!t) return { none: true };
        const adb = new __smokeAdb.Adb(t);
        try { return { model: (await adb.getProp("ro.product.model")).trim(), echo: (await adb.subprocess.noneProtocol.spawnWaitText("echo shared-ok")).trim() }; }
        finally { await adb.close(); }
      })()`);
      expect(!got.none, `The adb server didn't list ${serial}`);
      expect(got.model === model, `Read model "${got.model}" through the shared server, adb says "${model}"`);
      expect(got.echo === "shared-ok", `A shell command through the shared server answered "${got.echo}"`);
      expect(adbCli("-s", serial, "get-state") === "device", "The adb server lost the phone after sharing it");
    });

    await test("Connects an emulator by address and shows it on the Overview", async () => {
      const m = serial && serial.match(/^emulator-(\d+)$/);
      if (!m) return serial ? "the phone isn't an emulator" : "no emulator";
      if (adbCli("-s", serial, "shell", "getprop", "ro.adb.secure") !== "0") return "this emulator would ask to allow the computer";
      const address = `127.0.0.1:${Number(m[1]) + 1}`; // an emulator's adb port is its console port + 1
      await page.evaluate(`(async () => {
        document.getElementById("wifiConnectBtn").click();
        for (let i = 0; i < 40 && !document.querySelector('#wadbBox input[placeholder^="IP address"]'); i++) await new Promise((r) => setTimeout(r, 100));
        const input = document.querySelector('#wadbBox input[placeholder^="IP address"]');
        input.value = ${JSON.stringify(address)};
        input.parentElement.querySelector("button").click();
      })()`);
      await until(page, `!document.getElementById("overview").hidden && !document.getElementById("disconnectBtn").hidden`, `the Overview of ${address}`, 45000);
      const name = await page.evaluate(`document.getElementById("devName").textContent`);
      expect(name && name !== "Device", `The Overview shows "${name}"`);
      connected = true;
    });

    await test("Every page opens while the phone is connected, without uncaught errors", async () => {
      if (!connected) return "no phone connected";
      const before = exceptions.length;
      // Each page in the sidebar (Developer mode on, so its pages are swept too), opened in turn. A page
      // may show its own message (no companion, no Shizuku…): those are reported, not failed; an
      // uncaught error fails. SMOKE_PAGES=a,b limits the sweep.
      await page.evaluate(`localStorage.setItem("andromon.devMode", "1"); document.querySelector('.ngroup[data-group="dev"]').hidden = false`);
      const only = (process.env.SMOKE_PAGES || "").split(",").filter(Boolean);
      const views = (await page.evaluate(`[...document.querySelectorAll("#nav button[data-view]:not([disabled])")].map((b) => b.dataset.view)`))
        .filter((v) => !["settings", "overview"].includes(v) && (!only.length || only.includes(v)));
      const notes = [];
      for (const v of views) {
        await page.evaluate(`document.querySelector('#nav button[data-view="${v}"]').click()`);
        await wait(Number(process.env.SMOKE_PAGE_MS) || 2500);
        const r = await page.evaluate(`({ shown: !document.querySelector('[data-panel="${v}"]')?.hidden, err: document.getElementById("errBox").hidden ? "" : document.getElementById("errBox").textContent.trim().slice(0, 160) })`);
        if (!r.shown) notes.push(`${v}: its page didn't show`);
        if (r.err) console.log(`        · ${v}: shows "${r.err}"`);
      }
      await page.evaluate(`document.querySelector('#nav button[data-view="overview"]').click()`);
      console.log(`        · opened ${views.length} pages: ${views.join(", ")}`);
      expect(!notes.length, notes.join("\n"));
      expect(exceptions.length === before, `Uncaught errors while opening pages:\n${exceptions.slice(before).join("\n")}`);
    });

    await test("Screen mirror starts and draws the phone's screen", async () => {
      if (!connected) return "no phone connected";
      const before = exceptions.length;
      await page.evaluate(`document.querySelector('#nav button[data-view="mirror"]').click()`);
      await wait(300);
      await page.evaluate(`document.getElementById("mirrorStart").click()`);
      // A canvas starts at 300×150; the decoder resizes it to the phone's screen with the first frame.
      await until(page, `(() => { const c = document.getElementById("mirrorCanvas"); return !document.getElementById("mirrorStage").hidden && c.width > 0 && !(c.width === 300 && c.height === 150); })()`, "the first video frame", 30000);
      const size = await page.evaluate(`(() => { const c = document.getElementById("mirrorCanvas"); return c.width + "×" + c.height; })()`);
      console.log(`        · mirroring at ${size}`);
      await page.evaluate(`document.getElementById("mirrorStop").click()`);
      await until(page, `!document.getElementById("mirrorStart").hidden`, "mirroring to stop", 10000);
      const err = await page.evaluate(`document.getElementById("errBox").hidden ? "" : document.getElementById("errBox").textContent`);
      expect(!err, `Mirroring showed an error: ${err}`);
      expect(exceptions.length === before, `Uncaught errors while mirroring:\n${exceptions.slice(before).join("\n")}`);
    });

    await test("Disconnects, and adb keeps the phone", async () => {
      if (!connected) return "no phone connected";
      await page.evaluate(`document.getElementById("disconnectBtn").click()`);
      await until(page, `!document.getElementById("connectBtn").hidden`, "the disconnect", 15000);
      expect(adbCli("-s", serial, "get-state") === "device", "The emulator dropped off adb after Andromon connected (was adb stopped?)");
    });

    await test("Still no uncaught errors at the end", async () => {
      expect(!exceptions.length, `Uncaught errors:\n${exceptions.join("\n")}`);
    });
  } finally {
    page.close();
    app.child.kill();
    await wait(800);
    if (app.child.exitCode == null) app.child.kill("SIGKILL");
    fs.rmSync(profile, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} passed${failed.length ? `, ${failed.length} failed` : ""}.`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
