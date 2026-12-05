// Andromon — the phone's screen, live, in the drawing of the phone on the Overview.
// A small, silent scrcpy session of its own (its own scid and its own server file on the phone, so
// Screen mirror and the floating mirrors never collide with it): low resolution, low frame rate, view only. It runs only while the Overview
// is on screen and the window isn't hidden, and doesn't keep the phone awake. Click it to open
// Screen mirror. Until the first picture arrives, or if the phone can't stream, the drawn lock
// screen behind it stays.

import { AdbScrcpyClient, AdbScrcpyOptions3_3_3 } from "@yume-chan/adb-scrcpy";
import { WebCodecsVideoDecoder, WebGLVideoFrameRenderer, BitmapVideoFrameRenderer } from "@yume-chan/scrcpy-decoder-webcodecs";

const SCRCPY_VERSION = "3.3.3"; // the version of renderer/scrcpy-server.jar (as in mirror.js)
const SCID = "0a7d0e01"; // this session's id on the phone (8 hex digits, below 0x80000000)
// scrcpy's server deletes its own file as it starts, so a file shared with Screen mirror can vanish
// while the other session is starting ("could not find class com.genymobile.scrcpy.Server").
const SERVER_PATH = "/data/local/tmp/andromon-preview-server.jar";

/**
 * The live preview. `host` is the phone's screen element: the canvas goes in it, and it gets the
 * class "live" once pictures arrive. `onSize(w, h)` reports the picture's size (it can rotate).
 */
export function createLivePreview() {
  let session = null; // { adb, client, decoder, timer }
  let starting = null; // the adb being started, so a second start for it waits
  let token = 0;

  async function start(adb, host, { onSize } = {}) {
    if (!adb || !WebCodecsVideoDecoder.isSupported) return;
    if (session?.adb === adb && host.contains(session.canvas)) return;
    if (starting === adb) return;
    stop();
    const mine = ++token;
    starting = adb;
    try {
      const res = await fetch("scrcpy-server.jar");
      if (!res.ok) return;
      await AdbScrcpyClient.pushServer(adb, (await res.blob()).stream(), SERVER_PATH);
      if (mine !== token) return;
      const client = await AdbScrcpyClient.start(adb, SERVER_PATH, new AdbScrcpyOptions3_3_3({
        scid: SCID, maxSize: 560, videoBitRate: 1_000_000, maxFps: 15, videoCodec: "h264",
        audio: false, control: false, stayAwake: false, logLevel: "warn",
      }, { version: SCRCPY_VERSION }));
      client.output.pipeTo(new WritableStream({ write() {} })).catch(() => {}); // must be read, or the connection stalls
      if (mine !== token) { client.close().catch(() => {}); return; }

      const canvas = document.createElement("canvas");
      canvas.className = "ov-live";
      canvas.setAttribute("data-pii", ""); // blurred with Blur personal data, like messages and photos
      const renderer = WebGLVideoFrameRenderer.isSupported ? new WebGLVideoFrameRenderer(canvas) : new BitmapVideoFrameRenderer(canvas);
      const video = await client.videoStream;
      const decoder = new WebCodecsVideoDecoder({ codec: video.metadata.codec, renderer });
      video.stream.pipeTo(decoder.writable).catch(() => {});
      host.querySelector(".ov-live")?.remove();
      host.append(canvas);
      let w = 0, h = 0;
      const timer = setInterval(() => {
        if (!decoder.width) return;
        host.classList.add("live");
        if (decoder.width !== w || decoder.height !== h) { w = decoder.width; h = decoder.height; onSize?.(w, h); }
      }, 300);
      session = { adb, client, decoder, timer, canvas, host };
      client.exited?.then?.(() => { if (session?.client === client) stop(); }).catch?.(() => {});
      adb.disconnected?.then?.(() => { if (session?.adb === adb) stop(); }, () => {});
    } catch (e) {
      console.warn("live preview", e);
    } finally {
      if (starting === adb) starting = null;
    }
  }

  function stop() {
    token++;
    starting = null;
    const s = session; session = null;
    if (!s) return;
    clearInterval(s.timer);
    s.client.close().catch(() => {});
    try { s.decoder.dispose(); } catch {}
    s.canvas.remove();
    s.host.classList.remove("live");
  }

  return { start, stop, running: () => !!session };
}
