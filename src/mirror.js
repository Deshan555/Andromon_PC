// Screen mirror page (moved out of ./app.js). Uses the open-source scrcpy server (Apache-2.0,
// renderer/scrcpy-server.jar, matching @yume-chan/scrcpy): it runs on the phone as a shell process via
// app_process (nothing is installed), captures the screen with MediaCodec and streams it over the ADB
// link. The page decodes it with WebCodecs and sends touches and keys back over the control socket.
import { $, busy, download, el, fmtSize, saveStream, shQuote, showError, toast } from "./core.js";
import { AdbScrcpyClient, AdbScrcpyExitedError, AdbScrcpyOptions3_3_3 } from "@yume-chan/adb-scrcpy";
import { AndroidKeyCode, AndroidKeyEventAction, AndroidMotionEventAction, AndroidScreenPowerMode, DefaultServerPath, ScrcpyPointerId, h264ParseConfiguration } from "@yume-chan/scrcpy";
import { BitmapVideoFrameRenderer, WebCodecsVideoDecoder, WebGLVideoFrameRenderer } from "@yume-chan/scrcpy-decoder-webcodecs";
import { BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output, StreamTarget } from "mediabunny";
import { comboLabel, comboOf, loadShortcuts, usableCombo } from "./shortcuts.js";
import { icon } from "./fileicons.js";
import { initMirrorDrop } from "./mirrordrop.js";
import { initShotBlur } from "./shotblur.js";
import { openPackageFiles, selectSplits } from "./apk.js";
import { shotPrefs } from "./screenshot.js";

/**
 * Sets up the Screen mirror page and returns what the rest of the app uses. ctx gives the app's state
 * as functions, read when needed: adb(), autotest(), connectedVia(), current() (the open page); and
 * its helpers: cc, getDeviceFacts, runInstall, sh, show, withSync. active() is the running mirror, or null.
 */
export function initMirror(ctx) {
  const { cc, getDeviceFacts, runInstall, sh, show, withSync } = ctx;
  // ---------- screen mirror (scrcpy) ----------
  // Uses the open-source scrcpy server (Apache-2.0, renderer/scrcpy-server.jar, v3.3.3 to match
  // @yume-chan/scrcpy). It runs on the phone as a shell process via app_process (nothing is
  // installed), captures the screen with MediaCodec (H.264) and streams it over the ADB link.
  // We decode with WebCodecs (hardware) and send touches/keys back over the control socket.
  const SCRCPY_VERSION = "3.3.3";
  const MIRROR_QUALITY = {
    low: { maxSize: 960, videoBitRate: 2_000_000 },
    fast: { maxSize: 1280, videoBitRate: 4_000_000 },
    balanced: { maxSize: 1920, videoBitRate: 8_000_000 },
    sharp: { maxSize: 0, videoBitRate: 16_000_000 },
  };
  // "Auto" starts here for each kind of link, and steps down this ladder when the picture falls behind.
  const MIRROR_LADDER = ["balanced", "fast", "low"];
  const autoStart = () => (ctx.connectedVia() === "wifi" ? "fast" : "balanced");
  // Falling behind: the newest picture is this much older than the quickest one seen, for this many seconds in a row.
  const MIRROR_BEHIND_MS = 800, MIRROR_BEHIND_SECONDS = 3;
  let mirror = null; // { client, decoder, canvas, controller, screenOff, stopping }

  // The options on the mirror page, remembered between launches; Settings edits the same ones.
  const mirrorPrefs = {
    QUALITY: [["auto", "Auto (adjusts to the cable or Wi‑Fi)"], ["low", "Low (540p · 2 Mbps, weak Wi‑Fi)"], ["fast", "Fast (720p · 4 Mbps)"], ["balanced", "Balanced (1080p · 8 Mbps)"], ["sharp", "Sharp (full resolution · 16 Mbps)"]],
    SOURCE: [["screen", "Phone screen"], ["back", "Back camera"], ["front", "Front camera"]],
    FPS: [["60", "Up to 60 a second"], ["30", "Up to 30 a second"], ["15", "Up to 15 a second"]],
    CODEC: [["h264", "H.264 (works everywhere)"], ["h265", "H.265 (sharper at the same speed)"]],
    get() {
      let p = {}; try { p = JSON.parse(localStorage.getItem("andromon.mirror")) || {}; } catch {}
      const one = (list, v, d) => (list.some(([id]) => id === String(v)) ? v : d);
      return {
        quality: one(this.QUALITY, p.quality, "auto"), source: one(this.SOURCE, p.source, "screen"),
        audio: p.audio !== false, screenOff: p.screenOff === true, fps: Number(one(this.FPS, p.fps, 60)),
        codec: one(this.CODEC, p.codec, "h264"), touches: p.touches === true, awake: p.awake !== false,
        lockOnStop: p.lockOnStop === true, clipboard: p.clipboard !== false,
      };
    },
    set(patch) {
      try { localStorage.setItem("andromon.mirror", JSON.stringify({ ...this.get(), ...patch })); } catch {}
      this.show();
    },
    // The mirror page only says what is chosen; the options themselves are in Settings.
    show() {
      const p = this.get(), label = (list, v) => list.find(([id]) => id === String(v))?.[1] || "";
      $("mirrorSummary").replaceChildren(...[
        ["Quality", label(this.QUALITY, p.quality)], ["Show", label(this.SOURCE, p.source)],
        ["Sound", p.audio ? "Plays on this computer" : "Off"], ["Phone screen", p.screenOff ? "Turns off while mirroring" : "Stays on"],
        ["Frame rate", label(this.FPS, p.fps)], ["Video", p.codec === "h265" ? "H.265" : "H.264"],
      ].flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })]));
    },
  };
  mirrorPrefs.show();
  $("mirrorSettings").addEventListener("click", () => show("settings/mirror"));
  // The controls are icons only: a control's name is its tooltip and what screen readers say.
  // `shown` is short text next to the icon, used only by Record for its running time.
  const keyLabel = (btn, text, shown = "") => {
    btn.title = text; btn.setAttribute("aria-label", text);
    const s = btn.querySelector("span"); if (s) s.textContent = shown;
  };

  // The control grid: [key, label, tooltip, icon] in named groups. What each does is in KEY_BUTTONS below.
  const MIRROR_KEYS = [
    ["Navigation", [["back", "Back", "Back (Esc or right-click)", "arrow-left"], ["home", "Home", "Home", "circle"], ["recents", "Recents", "Recent apps", "square"],
      ["menu", "Menu", "Menu key", "menu"], ["notif", "Notifications", "Open the notification shade", "bell"], ["quick", "Quick settings", "Open the quick settings", "sliders-horizontal"],
      ["closepanels", "Close panels", "Close the notification shade and quick settings", "panel-top-close"]]],
    ["Sound and power", [["voldown", "Vol −", "Volume down", "volume-1"], ["volup", "Vol +", "Volume up", "volume-2"], ["mutephone", "Mute phone", "Mute or unmute the phone's own sound", "volume-x"],
      ["power", "Power", "Power button", "power"], ["lock", "Lock", "Lock the phone (screen off)", "lock"], ["screen", "Screen off", "Turn the phone's own display off or on; mirroring continues", "eye-off", "mirrorScreenToggle"]]],
    // In pairs, as the right-hand strip is two icons wide: Previous | Next, Play | Rotate, Dimmer | Brighter.
    ["Media and brightness", [["prev", "Previous", "Previous track", "skip-back"], ["next", "Next", "Next track", "skip-forward"], ["play", "Play / pause", "Play or pause", "play"],
      ["rotate", "Rotate", "Rotate the phone's screen", "rotate-ccw"], ["bdown", "Dimmer", "Brightness down", "sun-dim"], ["bup", "Brighter", "Brightness up", "sun"]]],
    ["View", [["full", "Full screen", "Fill this computer's screen", "maximize"], ["zoom", "Actual size", "Show the picture at its real size, or fit it to the window", "zoom-in"],
      ["ontop", "Keep on top", "Keep this window above other windows while mirroring", "pin"],
      ["blurshot", "Blur frames", "Blur personal data in saved and copied frames (on or off; the same as Settings › Screenshot)", "eye-off"]]],
    ["Capture", [["shot", "Save frame", "Save the current picture as a PNG file", "camera"], ["copyframe", "Copy frame", "Copy the current picture to this computer's clipboard", "copy"],
      ["paste", "Paste", "Paste this computer's clipboard text on the phone", "clipboard-paste"], ["audio", "Mute", "Mute or unmute the phone's sound on this computer", "headphones"]]],
  ];
  // Record sits at the end of the Capture row, two cells wide so its running time fits.
  const recordKey = (() => {
    const b = el("button", { className: "mr-key mr-rec", type: "button", id: "mirrorRecord", title: "Record the mirrored screen (and sound) to an MP4 file" }, icon("circle-dot"), el("span"));
    b.setAttribute("aria-label", "Record");
    b.dataset.k = "record"; return b;
  })();
  // Two vertical strips beside the phone: Navigation on the left, the other groups on the right,
  // with a thin line between groups instead of a heading.
  const mirrorKeyGroup = ([group, keys]) => {
    const row = el("div", { className: "mr-grp" }, ...keys.map(([k, label, title, ic, id]) => {
      const b = el("button", { className: "mr-key", type: "button", title }, icon(ic));
      b.setAttribute("aria-label", label);
      b.dataset.k = k; if (id) b.id = id;
      return b;
    }), ...(group === "Capture" ? [recordKey] : []));
    row.setAttribute("role", "group"); row.setAttribute("aria-label", group);
    return row;
  };
  $("mirrorNav").replaceChildren(...MIRROR_KEYS.filter(([g]) => g === "Navigation").map(mirrorKeyGroup));
  $("mirrorKeys").replaceChildren(...MIRROR_KEYS.filter(([g]) => g !== "Navigation").map(mirrorKeyGroup));
  const mirrorButtons = () => document.querySelectorAll("#mirrorNav button, #mirrorKeys button");

  function mirrorUi(on) {
    $("mirrorStart").hidden = on; $("mirrorStop").hidden = !on;
    if (on) labelShortcuts();
    $("mirrorText").disabled = !on; $("mirrorType").querySelector("button").disabled = !on;
    if (!on) { // the view options end with the mirroring
      $("mirrorStage").classList.remove("actual");
      for (const k of ["zoom", "ontop"]) $("mirrorKeys").querySelector(`[data-k="${k}"]`).classList.remove("on");
      globalThis.andromon?.win?.setOnTop(false).catch(() => {});
    }
    $("mirrorKeys").querySelector('[data-k="audio"]').hidden = true;
    recUi(null);
    for (const b of mirrorButtons()) b.disabled = !on && b.dataset.k !== "blurshot";
    $("mirrorIdle").hidden = on; $("mirrorStage").hidden = !on;
    $("mirrorRoot").classList.toggle("on", on);
    if (!on) { $("mirrorInfo").textContent = "Not mirroring"; keyLabel($("mirrorScreenToggle"), "Screen off"); $("mirrorScreenToggle").classList.remove("on"); }
    ctx.autotest()?.onMirror(on);
  }
  mirrorUi(false);

  // `level` (a MIRROR_QUALITY key) is only given when Auto restarts the mirroring at a lower quality.
  async function startMirror(level) {
    if (!ctx.adb() || mirror) return;
    if (!WebCodecsVideoDecoder.isSupported) throw new Error("This computer's browser engine can't decode video (WebCodecs missing).");
    const btn = $("mirrorStart"); busy(btn, true, "Starting…");
    const info = $("mirrorInfo"); info.textContent = "Uploading the mirroring server…";
    let client;
    try {
      const res = await fetch("scrcpy-server.jar");
      if (!res.ok) throw new Error("scrcpy-server.jar is missing from this build of Andromon.");
      const jar = await res.blob();
      await AdbScrcpyClient.pushServer(ctx.adb(), jar.stream(), DefaultServerPath);

      info.textContent = "Starting…";
      const prefs = mirrorPrefs.get(); // Settings › Screen mirror
      const auto = prefs.quality === "auto";
      level = level || (auto ? autoStart() : prefs.quality);
      const q = MIRROR_QUALITY[level] || MIRROR_QUALITY.balanced;
      const source = prefs.source; // screen | back | front
      // H.265 only when this computer can decode it; a phone that can't encode it falls back below.
      let codec = prefs.codec;
      if (codec === "h265" && !(await VideoDecoder.isConfigSupported({ codec: "hev1.1.6.L120.B0" }).then((r) => r.supported, () => false))) {
        codec = "h264"; toast("This computer can't play H.265; using H.264");
      }
      const options = (videoCodec) => new AdbScrcpyOptions3_3_3({
        ...q,
        maxFps: prefs.fps,
        videoCodec,
        // Camera mirroring needs Android 12+. The phone's audio needs Android 11+ (with a camera
        // source, scrcpy records the microphone instead).
        ...(source === "screen" ? {} : { videoSource: "camera", cameraFacing: source }),
        audio: prefs.audio,
        audioCodec: "opus",
        control: true,
        stayAwake: prefs.awake,            // keep the screen on while mirroring (USB powered)
        clipboardAutosync: prefs.clipboard, // phone → PC copy
        powerOffOnClose: prefs.lockOnStop,
        showTouches: prefs.touches,
        logLevel: "info",
      }, { version: SCRCPY_VERSION });
      try { client = await AdbScrcpyClient.start(ctx.adb(), DefaultServerPath, options(codec)); }
      catch (e) {
        if (codec === "h264" || !(e instanceof AdbScrcpyExitedError)) throw e;
        toast("This phone can't send H.265; using H.264");
        client = await AdbScrcpyClient.start(ctx.adb(), DefaultServerPath, options("h264"));
      }
    } catch (e) {
      busy(btn, false); info.textContent = "Not mirroring";
      if (e instanceof AdbScrcpyExitedError) {
        const tail = e.output.filter(Boolean).slice(-6).join("\n");
        throw new Error("The phone refused to start screen capture:\n" + (tail || "no output"));
      }
      throw e;
    }

    // Server log: must be read so the connection never stalls; keep the tail for errors.
    const log = [];
    client.output.pipeTo(new WritableStream({ write(line) { log.push(line); if (log.length > 40) log.shift(); console.debug("[scrcpy]", line); } })).catch(() => {});

    const canvas = $("mirrorCanvas");
    // One renderer for the canvas, kept across mirror starts: a new one would leave the old one's
    // program and texture (holding the last picture) in the canvas's graphics context.
    const renderer = mirrorRenderer ??= WebGLVideoFrameRenderer.isSupported ? new WebGLVideoFrameRenderer(canvas) : new BitmapVideoFrameRenderer(canvas);
    const video = await client.videoStream;
    const decoder = new WebCodecsVideoDecoder({ codec: video.metadata.codec, renderer });
    const controller = client.controller;
    const prefsNow = mirrorPrefs.get();
    const m = mirror = { client, decoder, canvas, controller, screenOff: false, stopping: false, log, videoConfig: null, rec: null, audio: null,
      level: MIRROR_QUALITY[level] ? level : "balanced", auto: prefsNow.quality === "auto", via: ctx.connectedVia(),
      stats: { frames: 0, fps: 0, lagMs: 0, minOffset: Infinity, lastPts: -1, behind: 0, hinted: false } };

    const showSize = () => {
      const st = m.stats;
      info.textContent = [
        `${video.metadata.deviceName || "Phone"} · ${decoder.width || video.width}×${decoder.height || video.height}`,
        st.fps ? `${st.fps} fps` : "",
        m.via === "wifi" ? "Wi‑Fi" : "USB",
        m.auto ? `Auto: ${{ low: "Low", fast: "Fast", balanced: "Balanced" }[m.level] || m.level}` : "",
        st.lagMs >= 300 ? `${(st.lagMs / 1000).toFixed(1)} s behind` : "",
      ].filter(Boolean).join(" · ");
    };
    decoder.sizeChanged(showSize);
    // How far behind the phone the picture is: each frame's arrival time minus the time the phone
    // captured it (pts), compared with the quickest frame so far. Clocks differ, but only the change counts.
    const measure = (packet) => {
      if (packet.type !== "data" || packet.pts === undefined) return;
      const st = m.stats, pts = Number(packet.pts);
      if (pts < st.lastPts) st.minOffset = Infinity; // the phone restarted its encoder (rotation): start over
      st.lastPts = pts; st.frames++;
      const offset = performance.now() * 1000 - pts;
      if (offset < st.minOffset) st.minOffset = offset;
      st.lagMs = Math.max(0, (offset - st.minOffset) / 1000);
    };
    m.statsTimer = setInterval(() => {
      const st = m.stats;
      st.fps = st.frames; st.frames = 0;
      if (!st.fps) st.lagMs = 0; // nothing moved on the phone: nothing to be behind on
      st.behind = st.lagMs > MIRROR_BEHIND_MS ? st.behind + 1 : 0;
      showSize();
      if (st.behind < MIRROR_BEHIND_SECONDS || m.stopping) return;
      st.behind = 0;
      const next = MIRROR_LADDER[MIRROR_LADDER.indexOf(m.level) + 1];
      if (m.auto && next && !m.rec) {
        // Waiting doesn't help: what is queued on the way has to be thrown away, so start again lighter.
        stopMirror().then(() => startMirror(next)).then(() => toast(`The connection couldn't keep up, so the picture quality was lowered (${next})`)).catch(showError);
      } else if (!st.hinted) {
        st.hinted = true;
        toast(m.auto ? "The picture is falling behind the phone. Move closer to the Wi‑Fi router or use the cable."
          : "The picture is falling behind the phone. Pick a lower quality (or Auto) in Settings › Screen mirror.");
      }
    }, 1000);
    // Every packet also passes by the recorder, which copies it into an MP4 while recording is on.
    const tap = new TransformStream({ transform(packet, ctl) { measure(packet); recordVideoPacket(m, packet); ctl.enqueue(packet); } });
    video.stream.pipeThrough(tap).pipeTo(decoder.writable).catch((e) => { if (mirror && !mirror.stopping) console.warn("video stream ended", e); });
    // The audio stream must always be consumed (or it stalls the connection), even if it fails to start.
    client.audioStream?.then((meta) => startAudio(m, meta)).catch((e) => console.warn("audio", e));

    if (client.clipboard) {
      // Text copied on the phone lands in the PC clipboard.
      client.clipboard.pipeTo(new WritableStream({
        write(text) { navigator.clipboard.writeText(text).then(() => toast("Copied from phone"), () => {}); },
      })).catch(() => {});
    }

    client.exited.then(() => {
      if (!mirror || mirror.stopping) return;
      const tail = mirror.log.filter((l) => /error|exception/i.test(l)).slice(-3).join("\n");
      stopMirror();
      showError("Screen mirroring ended" + (tail ? ":\n" + tail : ". The phone may have locked or disconnected."));
    });

    busy(btn, false);
    mirrorUi(true); showSize();
    canvas.focus();
    if (mirrorPrefs.get().screenOff) setPhoneScreen(false);
  }

  async function stopMirror(message) {
    const m = mirror; if (!m) return;
    m.stopping = true; mirror = null;
    clearInterval(m.statsTimer);
    await stopRecording(m); // save what was recorded so far
    try { if (m.screenOff) await m.controller?.setScreenPowerMode(AndroidScreenPowerMode.Normal); } catch {}
    try { await m.client.close(); } catch {}
    try { m.decoder.dispose(); } catch {}
    stopAudio(m);
    mirrorUi(false);
    if (message) toast(message);
  }

  // --- phone audio (scrcpy, Opus) -> WebCodecs AudioDecoder -> Web Audio ---
  let audioMuted = false;
  function startAudio(m, meta) {
    if (meta.type !== "success") {
      if (meta.type === "errored" && !m.stopping) toast("Phone audio isn't available: it needs Android 11+ and an unlocked phone when mirroring starts");
      return;
    }
    const sink = new WritableStream({ write(packet) { m.audio?.write(packet); } });
    if (m.stopping || typeof AudioDecoder === "undefined") { meta.stream.pipeTo(sink).catch(() => {}); return; }
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
    const gain = ctx.createGain(); gain.gain.value = audioMuted ? 0 : 1; gain.connect(ctx.destination);
    // Sound is scheduled a little ahead (the jitter buffer). Wi‑Fi delivers in bursts, so it starts
    // with more, and each gap in the sound adds a little more, up to a quarter of a second.
    let next = 0, ahead = m.via === "wifi" ? 0.12 : 0.06;
    const decoder = new AudioDecoder({
      output(data) {
        try {
          const buf = ctx.createBuffer(data.numberOfChannels, data.numberOfFrames, data.sampleRate);
          for (let c = 0; c < data.numberOfChannels; c++) data.copyTo(buf.getChannelData(c), { planeIndex: c, format: "f32-planar" });
          const now = ctx.currentTime;
          if (next < now + 0.01) { // ran dry: a gap was heard
            if (next) ahead = Math.min(0.25, ahead + 0.03);
            next = now + ahead;
          } else if (next > now + ahead + 0.3) next = now + ahead; // a backlog built up: catch up

          const src = ctx.createBufferSource(); src.buffer = buf; src.connect(gain); src.start(next);
          next += buf.duration;
        } finally { data.close(); }
      },
      error(e) { console.warn("audio decoder", e); },
    });
    decoder.configure({ codec: "opus", sampleRate: 48000, numberOfChannels: 2 });
    ctx.resume().catch(() => {});
    m.audio = {
      ctx, gain, decoder,
      write(packet) {
        if (packet.type !== "data") return;
        recordAudioPacket(m, packet);
        if (decoder.state === "configured") decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Number(packet.pts ?? 0n), data: packet.data }));
      },
    };
    $("mirrorKeys").querySelector('[data-k="audio"]').hidden = false;
    meta.stream.pipeTo(sink).catch(() => {});
  }
  function stopAudio(m) {
    const a = m.audio; if (!a) return;
    m.audio = null;
    try { a.decoder.close(); } catch {}
    a.ctx.close().catch(() => {});
  }
  function setMuted(on) {
    audioMuted = on;
    if (mirror?.audio) mirror.audio.gain.gain.value = on ? 0 : 1;
    const mute = $("mirrorKeys").querySelector('[data-k="audio"]');
    keyLabel(mute, on ? "Unmute" : "Mute"); mute.classList.toggle("on", on);
  }

  let mirrorRenderer = null; // see startMirror

  // --- recording to MP4 (Mediabunny muxes the phone's own H.264 + Opus packets; nothing is re-encoded) ---
  // The file is written to disk as it's recorded (the place is asked for at the start), so a long recording
  // costs no memory. Where saving straight to a file isn't possible, it's built in memory and capped.
  const REC_LIMIT = 1.5 * 1024 ** 3;
  const hex2 = (n) => n.toString(16).padStart(2, "0");
  const bytesEqual = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const fileStamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

  async function startRecording() {
    const m = mirror; if (!m || m.rec || m.recPicking) return;
    let file;
    m.recPicking = true;
    try { file = await saveStream(`recording-${fileStamp()}.mp4`, "MP4 video"); }
    finally { m.recPicking = false; }
    if (file === null) return; // cancelled
    if (mirror !== m || m.rec) { file?.abort(); return; } // the mirror stopped while the save window was open
    const output = file
      ? new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: new StreamTarget(file.writable, { chunked: true }) })
      : new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
    const video = new EncodedVideoPacketSource("avc");
    output.addVideoTrack(video);
    let audio = null;
    if (m.audio) { audio = new EncodedAudioPacketSource("opus"); output.addAudioTrack(audio); }
    await output.start();
    const rec = m.rec = { output, file, video, audio, t0: null, bytes: 0, started: 0, queue: Promise.resolve(), error: null, audioStarted: false, stopping: false };
    // Packets must reach the muxer in order, one at a time.
    rec.add = (source, packet, meta) => {
      rec.bytes += packet.data.byteLength;
      rec.queue = rec.queue.then(() => source.add(packet, meta)).catch((e) => { rec.error ||= e; });
      if (!rec.file && rec.bytes > REC_LIMIT) stopRecording(m, "Recording stopped at 1.5 GB and saved. Start a new one to keep going.");
    };
    // Ask the phone for a key frame now rather than waiting for the next one (up to 10 s).
    m.controller?.resetVideo?.().catch(() => {});
    rec.timer = setInterval(() => recUi(m), 500);
    recUi(m);
  }

  function recordVideoPacket(m, packet) {
    if (packet.type === "configuration") {
      const changed = m.rec?.t0 != null && m.videoConfig && !bytesEqual(m.videoConfig, packet.data);
      m.videoConfig = packet.data;
      if (changed) stopRecording(m, "Recording saved: the picture size changed (rotation). Start a new recording for the new size.");
      return;
    }
    const rec = m.rec; if (!rec || rec.stopping || packet.pts == null) return;
    if (rec.t0 == null) {
      // Start on a key frame, with the SPS/PPS in front so the file is self-contained.
      if (!packet.keyframe || !m.videoConfig) return;
      rec.t0 = packet.pts; rec.started = Date.now();
      const cfg = h264ParseConfiguration(m.videoConfig);
      const data = new Uint8Array(m.videoConfig.length + packet.data.length);
      data.set(m.videoConfig); data.set(packet.data, m.videoConfig.length);
      rec.add(rec.video, new EncodedPacket(data, "key", 0, 0), {
        decoderConfig: {
          codec: `avc1.${hex2(cfg.profileIndex)}${hex2(cfg.constraintSet)}${hex2(cfg.levelIndex)}`,
          codedWidth: cfg.croppedWidth, codedHeight: cfg.croppedHeight,
        },
      });
      return;
    }
    const ts = Number(packet.pts - rec.t0) / 1e6;
    if (ts < 0) return;
    rec.add(rec.video, new EncodedPacket(packet.data, packet.keyframe ? "key" : "delta", ts, 0));
  }

  function recordAudioPacket(m, packet) {
    const rec = m.rec;
    if (!rec || rec.stopping || !rec.audio || rec.t0 == null || packet.pts == null) return;
    const ts = Number(packet.pts - rec.t0) / 1e6;
    if (ts < 0) return;
    const meta = rec.audioStarted ? undefined : { decoderConfig: { codec: "opus", numberOfChannels: 2, sampleRate: 48000 } };
    rec.audioStarted = true;
    rec.add(rec.audio, new EncodedPacket(packet.data, "key", ts, 0.02), meta);
  }

  async function stopRecording(m, message) {
    const rec = m?.rec; if (!rec || rec.stopping) return;
    rec.stopping = true; m.rec = null;
    clearInterval(rec.timer);
    recUi(m);
    try {
      await rec.queue;
      if (rec.t0 == null) { await rec.file?.abort(); await rec.output.cancel(); toast("Nothing was recorded yet"); return; }
      if (rec.error) throw rec.error;
      await rec.output.finalize();
      if (rec.file) { toast(message || `Saved ${rec.file.name} (${fmtSize(rec.bytes)})`); return; }
      const buf = rec.output.target.buffer;
      download(new Blob([buf], { type: "video/mp4" }), `recording-${fileStamp()}.mp4`);
      toast(message || `Saved recording (${fmtSize(buf.byteLength)})`);
    } catch (e) {
      rec.file?.abort();
      showError(new Error("Couldn't save the recording: " + (e?.message || e)));
    }
  }

  function recUi(m) {
    const b = $("mirrorRecord");
    const rec = m === mirror ? m?.rec : null;
    b.classList.toggle("rec-on", !!rec);
    if (!rec) { keyLabel(b, "Record"); return; }
    if (rec.t0 == null) { keyLabel(b, "Waiting for picture…", "…"); return; }
    const s = Math.floor((Date.now() - rec.started) / 1000), time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    keyLabel(b, `Stop recording (${time}, ${fmtSize(rec.bytes)})`, time);
  }

  function setPhoneScreen(on) {
    if (!mirror?.controller) return;
    mirror.controller.setScreenPowerMode(on ? AndroidScreenPowerMode.Normal : AndroidScreenPowerMode.Off).catch(showError);
    mirror.screenOff = !on;
    keyLabel($("mirrorScreenToggle"), on ? "Screen off" : "Screen on"); $("mirrorScreenToggle").classList.toggle("on", !on);
  }

  // --- input: mouse / touch / pen -> Android touches ---
  function videoPoint(e) {
    const r = mirror.canvas.getBoundingClientRect();
    const w = mirror.decoder.width || mirror.canvas.width, h = mirror.decoder.height || mirror.canvas.height;
    return {
      pointerX: Math.max(0, Math.min(w, ((e.clientX - r.left) / r.width) * w)),
      pointerY: Math.max(0, Math.min(h, ((e.clientY - r.top) / r.height) * h)),
      videoWidth: w, videoHeight: h,
    };
  }
  // The same point as fractions of the screen (0..1), for test recording.
  function mirrorFrac(e) {
    const p = videoPoint(e);
    return { x: p.pointerX / p.videoWidth, y: p.pointerY / p.videoHeight };
  }
  function sendTouch(e, action) {
    if (!mirror?.controller) return;
    // Mouse clicks act as a finger (like scrcpy); real touch/pen keep their own pointer ids for multi-touch.
    const pointerId = e.pointerType === "mouse" ? ScrcpyPointerId.Finger : BigInt(e.pointerId);
    mirror.controller.injectTouch({
      action, pointerId, ...videoPoint(e),
      pressure: action === AndroidMotionEventAction.Up ? 0 : 1,
      actionButton: 0, buttons: 0,
    }).catch(() => {});
  }
  const mc = $("mirrorCanvas");
  mc.addEventListener("pointerdown", (e) => {
    if (!mirror) return;
    mc.focus();
    // While a test is being recorded, the gesture is recorded first and then performed (see autotest.js).
    if (ctx.autotest()?.capturePointer("down", e, mirrorFrac(e))) { e.preventDefault(); mc.setPointerCapture(e.pointerId); return; }
    if (e.pointerType === "mouse" && e.button === 2) { pressBack(); return; } // right-click = Back
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault(); mc.setPointerCapture(e.pointerId);
    sendTouch(e, AndroidMotionEventAction.Down);
  });
  mc.addEventListener("pointermove", (e) => {
    if (!mirror) return;
    if (ctx.autotest()?.capturePointer("move", e, mirrorFrac(e))) return;
    if (!mc.hasPointerCapture(e.pointerId)) return;
    sendTouch(e, AndroidMotionEventAction.Move);
  });
  for (const type of ["pointerup", "pointercancel"]) {
    mc.addEventListener(type, (e) => {
      if (!mirror) return;
      if (ctx.autotest()?.capturePointer(type === "pointerup" ? "up" : "cancel", e, mirrorFrac(e))) {
        if (mc.hasPointerCapture(e.pointerId)) mc.releasePointerCapture(e.pointerId);
        return;
      }
      if (!mc.hasPointerCapture(e.pointerId)) return;
      sendTouch(e, AndroidMotionEventAction.Up);
      mc.releasePointerCapture(e.pointerId);
    });
  }
  mc.addEventListener("contextmenu", (e) => e.preventDefault());
  mc.addEventListener("wheel", (e) => {
    if (!mirror?.controller) return;
    e.preventDefault();
    if (ctx.autotest()?.captureWheel(e, mirrorFrac(e))) return;
    const unit = e.deltaMode === 1 ? 3 : e.deltaMode === 2 ? 0.1 : 100; // lines / pages / pixels → notches
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    mirror.controller.injectScroll({
      ...videoPoint(e), scrollX: clamp(-e.deltaX / unit), scrollY: clamp(-e.deltaY / unit), buttons: 0,
    }).catch(() => {});
  }, { passive: false });

  // --- input: keyboard ---
  // Printable characters are sent as text (respects the PC keyboard layout); other keys as Android key codes.
  function sendKey(keyCode, action, metaState = 0) {
    return mirror?.controller?.injectKeyCode({ action, keyCode, repeat: 0, metaState }).catch(() => {});
  }
  async function pressKey(keyCode) {
    await sendKey(keyCode, AndroidKeyEventAction.Down);
    await sendKey(keyCode, AndroidKeyEventAction.Up);
  }
  async function pressBack() {
    // Back, or wake the screen if it is off.
    await mirror?.controller?.backOrScreenOn(AndroidKeyEventAction.Down).catch(() => {});
    await mirror?.controller?.backOrScreenOn(AndroidKeyEventAction.Up).catch(() => {});
  }
  const META = (e) => (e.shiftKey ? 1 : 0) | (e.altKey ? 2 : 0) | (e.ctrlKey ? 0x1000 : 0);
  // Keyboard shortcuts for the controls (Settings › Screen mirror; ./shortcuts.js). A key that is a
  // shortcut runs its control and doesn't reach the phone, its release included.
  const swallowedKeys = new Set();
  function runShortcut(e) {
    const combo = comboOf(e); if (!combo || !usableCombo(combo)) return false;
    const action = Object.entries(loadShortcuts()).find(([, c]) => c === combo)?.[0];
    if (!action || !KEY_BUTTONS[action]) return false;
    e.preventDefault(); e.stopPropagation(); swallowedKeys.add(e.code);
    if (!e.repeat || action === "volup" || action === "voldown") Promise.resolve(KEY_BUTTONS[action]()).catch(showError);
    return true;
  }
  // Elsewhere on the mirror page (not in a text box) the shortcuts work too.
  document.addEventListener("keydown", (e) => {
    if (ctx.current() !== "mirror" || !mirror || e.target === mc || e.isComposing || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || "") || e.target?.isContentEditable) return;
    runShortcut(e);
  });
  mc.addEventListener("keydown", (e) => {
    if (!mirror || e.isComposing) return;
    if (runShortcut(e)) return;
    if ((e.metaKey || e.ctrlKey) && (e.key === "v" || e.key === "V")) return; // handled by the paste event
    if (ctx.autotest()?.captureKey(e)) return;
    if (e.metaKey) return; // leave Cmd shortcuts to the PC
    if (e.key === "Escape") { e.preventDefault(); if (!e.repeat) pressBack(); return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey) {
      e.preventDefault(); mirror.controller?.injectText(e.key).catch(() => {}); return;
    }
    const code = AndroidKeyCode[e.code];
    if (code === undefined) return;
    e.preventDefault();
    mirror.controller?.injectKeyCode({ action: AndroidKeyEventAction.Down, keyCode: code, repeat: e.repeat ? 1 : 0, metaState: META(e) }).catch(() => {});
  });
  mc.addEventListener("keyup", (e) => {
    if (swallowedKeys.delete(e.code)) { e.preventDefault(); return; }
    if (!mirror || e.metaKey || e.key === "Escape" || (e.key.length === 1 && !e.ctrlKey && !e.altKey)) return;
    const code = AndroidKeyCode[e.code];
    if (code === undefined) return;
    e.preventDefault(); sendKey(code, AndroidKeyEventAction.Up, META(e));
  });
  document.addEventListener("paste", (e) => {
    if (!mirror?.controller || document.activeElement !== mc) return;
    const text = e.clipboardData?.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    if (ctx.autotest()?.capturePaste(text)) return;
    // Put the PC clipboard on the phone and paste it into the focused field.
    mirror.controller.setClipboard({ sequence: 0n, paste: true, content: text }).catch(showError);
  });

  // --- toolbar ---
  $("mirrorStart").addEventListener("click", () => startMirror().catch(showError));
  $("mirrorStop").addEventListener("click", () => stopMirror());
  // Settings › Screenshot › Blur personal data, for the Screenshot page and Save frame / Copy frame (./shotblur.js).
  // The phone's screen is read with Test automation's reader (set up at the end of this file).
  const shotBlur = initShotBlur({ el, toast, readScreen: () => ctx.autotest().readScreen(), helperUp: () => ctx.autotest().helperUp() });
  /** The mirrored picture as a PNG, blurred when asked (the camera is not the phone's screen); null = nothing to use. */
  async function mirrorFrame(verb) {
    const m = mirror; if (!m) return null;
    if (!shotPrefs.get().blur || mirrorPrefs.get().source !== "screen") return m.decoder.snapshot();
    return (await shotBlur.capture(() => m.decoder.snapshot(), { verb }))?.blob || null;
  }
  const KEY_BUTTONS = {
    back: pressBack,
    home: () => pressKey(AndroidKeyCode.AndroidHome),
    recents: () => pressKey(AndroidKeyCode.AndroidAppSwitch),
    voldown: () => pressKey(AndroidKeyCode.VolumeDown),
    volup: () => pressKey(AndroidKeyCode.VolumeUp),
    power: () => pressKey(AndroidKeyCode.Power),
    notif: () => mirror?.controller?.expandNotificationPanel(),
    rotate: () => mirror?.controller?.rotateDevice(),
    screen: () => setPhoneScreen(mirror?.screenOff),
    shot: async () => {
      const blob = await mirrorFrame("Save");
      if (blob) download(blob, `mirror-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
    },
    record: () => (mirror?.rec ? stopRecording(mirror) : startRecording()),
    audio: () => setMuted(!audioMuted),
    full: () => $("mirrorStage").requestFullscreen?.().catch(showError),
    // Keys the phone understands by number (Android's KeyEvent codes), sent as a shell command.
    menu: () => sh("input keyevent 82"), mutephone: () => sh("input keyevent 164"), lock: () => sh("input keyevent 223"),
    prev: () => sh("input keyevent 88"), play: () => sh("input keyevent 85"), next: () => sh("input keyevent 87"),
    bdown: () => sh("input keyevent 220"), bup: () => sh("input keyevent 221"),
    quick: () => mirror?.controller?.expandSettingPanel(),
    closepanels: () => mirror?.controller?.collapseNotificationPanel(),
    zoom: () => { const on = $("mirrorStage").classList.toggle("actual"); mirrorKey("zoom").classList.toggle("on", on); keyLabel(mirrorKey("zoom"), on ? "Fit window" : "Actual size"); },
    ontop: async () => {
      const b = mirrorKey("ontop"), on = !b.classList.contains("on");
      await globalThis.andromon?.win?.setOnTop(on);
      b.classList.toggle("on", on);
    },
    blurshot: () => { shotPrefs.set({ blur: !shotPrefs.get().blur }); toast(shotPrefs.get().blur ? "Saved and copied frames will be blurred" : "Saved and copied frames won't be blurred"); },
    copyframe: async () => {
      const blob = await mirrorFrame("Copy"); if (!blob) return;
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast("Picture copied");
    },
    paste: async () => {
      const text = await navigator.clipboard.readText();
      if (!text) return toast("This computer's clipboard has no text");
      await mirror?.controller?.setClipboard({ sequence: 0n, paste: true, content: text });
    },
  };
  const mirrorKey = (k) => $("mirrorKeys").querySelector(`[data-k="${k}"]`);
  // The Blur frames key shows whether Blur personal data is on, wherever it was switched.
  function renderBlurKey() {
    const b = mirrorKey("blurshot"), on = shotPrefs.get().blur;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
  }
  addEventListener("andromon:shotprefs", renderBlurKey);
  renderBlurKey();
  // Each control's tooltip names its shortcut, refreshed when mirroring starts (they may have changed).
  function labelShortcuts() {
    const map = loadShortcuts();
    for (const b of mirrorButtons()) {
      const base = (b.dataset.tip ??= b.title);
      b.title = map[b.dataset.k] ? `${base} (${comboLabel(map[b.dataset.k])})` : base;
    }
  }
  // Files dropped on the phone's screen: apps are installed, other files copied (./mirrordrop.js).
  initMirrorDrop({
    $, el, toast, showError, fmtSize, sh, shQuote, withSync, cc, isMirroring: () => !!mirror,
    openPackageFiles, selectSplits, getDeviceFacts, runInstall,
  });
  // The text box under the phone's screen: whatever is typed there is pasted on the phone, in any language.
  $("mirrorType").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("mirrorText").value; if (!text || !mirror?.controller) return;
    mirror.controller.setClipboard({ sequence: 0n, paste: true, content: text }).then(() => { $("mirrorText").value = ""; }, showError);
  });
  for (const strip of [$("mirrorNav"), $("mirrorKeys")]) strip.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-k]"); if (!b || (!mirror && b.dataset.k !== "blurshot")) return; // Blur frames can be set before mirroring
    Promise.resolve(KEY_BUTTONS[b.dataset.k]?.()).catch(showError);
    if (mirror && b.dataset.k !== "full" && b.dataset.k !== "paste") mc.focus();
  });
  return { SCRCPY_VERSION, mirrorPrefs, shotBlur, startMirror, stopMirror, active: () => mirror };
}
