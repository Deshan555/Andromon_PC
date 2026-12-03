// Sharing the phone with Android Studio, the Android SDK and scrcpy.
//
// Andromon normally talks to the phone itself over USB (WebUSB), and only one program can hold a
// phone's USB debugging connection at a time. When an adb server on this computer already holds it
// (Android Studio started one, or someone ran `adb`), Andromon goes through that server instead of
// stopping it: both programs then use the phone side by side. The adb server listens on
// 127.0.0.1:5037; main.js dials it for the page (preload `andromon.devnet`, the same plumbing as
// Developer › Network), one TCP connection per ADB socket.
//
// Limits while shared: reverse tunnels (phone → computer, Developer › Network's reverse rules) aren't
// offered; screen mirroring falls back to a forward tunnel by itself.

import { AdbServerClient, AdbReverseNotSupportedError } from "@yume-chan/adb";
import { MaybeConsumable } from "@yume-chan/stream-extra";
import { dialPc, closePort } from "./dev/tunnel.js";

export const ADB_SERVER_PORT = 5037;

// One TCP connection to the adb server, as the readable/writable pair AdbServerClient expects.
function portConnection(port) {
  let controller, done = false, markClosed;
  const closed = new Promise((r) => { markClosed = r; });
  const finish = (tellMain = true) => {
    if (done) return;
    done = true;
    port.onmessage = null;
    if (tellMain) closePort(port); else port.close();
    markClosed(undefined);
  };
  const readable = new ReadableStream({ start(c) { controller = c; }, cancel: () => finish() });
  port.onmessage = (e) => {
    const d = e.data;
    if (d instanceof Uint8Array || d instanceof ArrayBuffer) { try { controller.enqueue(new Uint8Array(d)); } catch {} }
    else if (d && d.closed) { try { controller.close(); } catch {} finish(false); }
  };
  const writable = new MaybeConsumable.WritableStream({
    // A copy: posting a view would send its whole underlying buffer.
    write(chunk) { if (!done) port.postMessage(chunk.slice()); },
    close: () => finish(),
    abort: () => finish(),
  });
  return { readable, writable, close: () => finish(), get closed() { return closed; } };
}

function connector(net) {
  return {
    async connect() { return portConnection(await dialPc(net, ADB_SERVER_PORT, 4000)); },
    // A reverse tunnel would need a listening port on this computer for every rule: not offered.
    addReverseTunnel() { throw new AdbReverseNotSupportedError(); },
    removeReverseTunnel() {},
    clearReverseTunnels() {},
  };
}

/**
 * The phone `serial` through the adb server on this computer, when one is running and has it.
 * Resolves to an AdbServerTransport, or null (no server, or it doesn't have this phone).
 * Throws when the server has the phone but the phone hasn't allowed this computer yet.
 */
export async function openViaAdbServer(net, serial) {
  if (!net) return null;
  const client = new AdbServerClient(connector(net));
  let devices;
  try { devices = await client.getDevices(["device", "unauthorized", "offline"]); }
  catch { return null; } // nothing listening on 5037: no adb server running
  const d = devices.find((x) => x.serial === serial);
  if (!d) return null;
  if (d.state === "unauthorized")
    throw new Error("The phone is connected to Android Studio's adb but hasn't allowed this computer yet. Tap Allow on the phone's “Allow USB debugging?” prompt, then connect again.");
  if (d.state !== "device") return null;
  return client.createTransport({ transportId: d.transportId });
}
