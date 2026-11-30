// Andromon — MCP server (main process).
// Lets AI apps (Claude Code, Claude Desktop through a bridge, LM Studio, Open WebUI, Cursor, any
// Model Context Protocol client) use the phone connected to Andromon, through tools the page defines
// (src/mcp.js). Streamable HTTP transport, JSON responses (no server-sent events): POST /mcp.
//
// Safety: off until switched on in Settings › AI features. Listens on 127.0.0.1 only. Every request
// needs the secret token (Authorization: Bearer …), compared in constant time. Requests from web
// pages are refused: any Origin header, or a Host that isn't this computer (DNS rebinding).
// The page decides which tools exist and asks the person before changes (src/mcp.js); this file only
// carries requests to the page and answers back.
const http = require("node:http");
const crypto = require("node:crypto");

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"]; // newest first
const DEFAULT_PORT = 39737;
const BODY_MAX = 2 * 1024 * 1024;
const CALL_TIMEOUT = 5 * 60_000; // a tool can wait for the person to answer a confirmation
const LIST_TIMEOUT = 15_000;

function setupMcp(handle, { readSettings, writeSettings, getWindow, version, reveal }) {
  let server = null;
  let running = { port: 0, error: "" };
  const sessions = new Map(); // Mcp-Session-Id → { client, version, seen }
  const pending = new Map();
  let seq = 0;

  const validPort = (p) => Number.isInteger(p) && p >= 1024 && p < 65536;
  const cfg = () => {
    const s = readSettings().mcp || {};
    return { enabled: !!s.enabled, port: validPort(s.port) ? s.port : DEFAULT_PORT, token: typeof s.token === "string" && s.token.length >= 32 ? s.token : "" };
  };
  const save = (patch) => writeSettings({ mcp: { ...(readSettings().mcp || {}), ...patch } });
  const newToken = () => crypto.randomBytes(32).toString("base64url");
  const token = () => { let t = cfg().token; if (!t) { t = newToken(); save({ token: t }); } return t; };
  const status = () => {
    const c = cfg();
    return { enabled: c.enabled, running: !!running.port, port: running.port || c.port, url: `http://127.0.0.1:${running.port || c.port}/mcp`, token: token(), error: running.error, clients: [...sessions.values()].map((s) => ({ name: s.client, seen: s.seen })) };
  };
  const tell = () => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send("mcp:status", status()); };

  // ---------- asking the page ----------
  function ask(kind, payload, timeout) {
    return new Promise((resolve, reject) => {
      const win = getWindow();
      if (!win || win.isDestroyed()) return reject(new Error("Andromon's window is closed. Open Andromon and try again."));
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("Andromon didn't answer in time.")); }, timeout);
      pending.set(id, { resolve, reject, timer });
      win.webContents.send("mcp:request", { id, kind, ...payload });
    });
  }
  handle("mcp:reply", (_e, id, ok, value) => {
    const p = pending.get(Number(id));
    if (!p) return false;
    clearTimeout(p.timer); pending.delete(Number(id));
    if (ok) p.resolve(value); else p.reject(new Error(String(value || "failed")));
    return true;
  });

  // ---------- JSON-RPC ----------
  const reply = (id, result) => ({ jsonrpc: "2.0", id, result });
  const fail = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  async function dispatch(msg, session, headers) {
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(msg?.id, -32600, "Invalid request");
    const { id, method, params = {} } = msg;
    if (id === undefined) return null; // a notification (notifications/initialized and the like): nothing to answer
    switch (method) {
      case "initialize": {
        const asked = String(params.protocolVersion || "");
        const sid = crypto.randomUUID();
        const client = String(params.clientInfo?.title || params.clientInfo?.name || "An AI app").slice(0, 60);
        sessions.set(sid, { client, version: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], seen: Date.now() });
        while (sessions.size > 20) sessions.delete(sessions.keys().next().value);
        headers["Mcp-Session-Id"] = sid;
        tell();
        return reply(id, {
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "andromon", title: "Andromon", version },
          instructions: "Andromon is a desktop app connected to the person's Android phone over USB or Wi‑Fi. These tools read the phone and act on it. "
            + "Which tools exist depends on what the person allowed in Andromon › Settings › AI features; changes may wait for them to confirm in Andromon's window. "
            + "Screen coordinates for tap and swipe are the phone's own pixels (read_screen gives them; take_screenshot says the screen size).",
        });
      }
      case "ping": return reply(id, {});
      case "tools/list": {
        const tools = await ask("list", {}, LIST_TIMEOUT);
        return reply(id, { tools });
      }
      case "tools/call": {
        const name = String(params.name || ""), args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
        try {
          return reply(id, await ask("call", { name, args, client: session?.client || "An AI app" }, CALL_TIMEOUT));
        } catch (e) {
          return reply(id, { content: [{ type: "text", text: String(e?.message || e) }], isError: true });
        }
      }
      case "resources/list": return reply(id, { resources: [] });
      case "resources/templates/list": return reply(id, { resourceTemplates: [] });
      case "prompts/list": return reply(id, { prompts: [] });
      default: return fail(id, -32601, `Method not found: ${method}`);
    }
  }

  // ---------- HTTP ----------
  const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  function send(res, code, body, headers = {}) {
    const text = body == null ? "" : JSON.stringify(body);
    res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers, ...(text ? {} : { "Content-Length": 0 }) });
    res.end(text);
  }
  async function onRequest(req, res) {
    try {
      const port = running.port;
      const host = String(req.headers.host || "");
      // Only this computer, and never a web page (a page in a browser always sends Origin).
      if (req.headers.origin || !new RegExp(`^(127\\.0\\.0\\.1|localhost|\\[::1\\]):${port}$`).test(host)) return send(res, 403, fail(null, -32000, "Forbidden"));
      const url = new URL(req.url, `http://${host}`);
      if (url.pathname !== "/mcp") return send(res, 404, fail(null, -32000, "Not found. The MCP endpoint is /mcp"));
      const auth = String(req.headers.authorization || "");
      if (!auth.startsWith("Bearer ") || !same(auth.slice(7).trim(), token())) {
        return send(res, 401, fail(null, -32001, "Unauthorized: send the token from Andromon › Settings › AI features as “Authorization: Bearer <token>”."), { "WWW-Authenticate": 'Bearer realm="Andromon"' });
      }
      if (req.method === "DELETE") { sessions.delete(String(req.headers["mcp-session-id"] || "")); tell(); return send(res, 204, null); }
      if (req.method !== "POST") return send(res, 405, fail(null, -32000, "Use POST"), { Allow: "POST, DELETE" });
      const sid = String(req.headers["mcp-session-id"] || "");
      const session = sid ? sessions.get(sid) : null;
      if (sid && !session) return send(res, 404, fail(null, -32000, "Session expired: initialize again"));
      if (session) session.seen = Date.now();

      let size = 0; const chunks = [];
      for await (const c of req) { size += c.length; if (size > BODY_MAX) return send(res, 413, fail(null, -32000, "Request too large")); chunks.push(c); }
      let msg;
      try { msg = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(res, 400, fail(null, -32700, "Parse error")); }
      const headers = {};
      if (Array.isArray(msg)) {
        const out = (await Promise.all(msg.map((m) => dispatch(m, session, headers)))).filter(Boolean);
        return out.length ? send(res, 200, out, headers) : send(res, 202, null, headers);
      }
      const out = await dispatch(msg, session, headers);
      return out ? send(res, 200, out, headers) : send(res, 202, null, headers);
    } catch (e) {
      if (!res.headersSent) send(res, 500, fail(null, -32603, String(e?.message || e)));
    }
  }

  function start() {
    return new Promise((resolve) => {
      if (server) return resolve(status());
      const { port } = cfg();
      token(); // made on first start
      const s = http.createServer((req, res) => { onRequest(req, res); });
      s.on("error", (e) => {
        running = { port: 0, error: e.code === "EADDRINUSE" ? `Port ${port} is already used by another program. Choose another port.` : String(e.message || e) };
        server = null; tell(); resolve(status());
      });
      s.listen(port, "127.0.0.1", () => { server = s; running = { port, error: "" }; tell(); resolve(status()); });
    });
  }
  function stop() {
    return new Promise((resolve) => {
      sessions.clear();
      for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(new Error("The MCP server was switched off.")); pending.delete(id); }
      if (!server) { running = { port: 0, error: "" }; tell(); return resolve(status()); }
      server.close(() => resolve(status()));
      server.closeAllConnections?.();
      server = null; running = { port: 0, error: "" }; tell();
    });
  }

  handle("mcp:status", () => status());
  handle("mcp:setEnabled", async (_e, on) => { save({ enabled: !!on }); return on ? start() : stop(); });
  handle("mcp:newToken", async () => { save({ token: newToken() }); sessions.clear(); tell(); return status(); });
  handle("mcp:setPort", async (_e, port) => {
    if (!validPort(Number(port))) throw new Error("Choose a port from 1024 to 65535.");
    save({ port: Number(port) });
    if (server || cfg().enabled) { await stop(); return start(); }
    return status();
  });
  // A change needs the person's OK: bring the window to the front so they see the question.
  handle("mcp:focus", () => {
    const w = getWindow(); if (!w || w.isDestroyed()) return false;
    if (w.isMinimized()) w.restore();
    if (reveal) reveal(); else { w.show(); w.focus(); } // also out of the menu bar / tray (tray.js)
    w.flashFrame?.(true); setTimeout(() => { if (!w.isDestroyed()) w.flashFrame?.(false); }, 3000);
    return true;
  });

  return {
    // Called once the window exists: start the server if it was left on.
    resume: () => { if (cfg().enabled) start(); },
    stop,
  };
}

module.exports = { setupMcp };
