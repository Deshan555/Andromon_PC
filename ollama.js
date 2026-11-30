// Andromon — the bridge to Ollama for "Ask your phone" (src/assistant.js).
// The page can't reach other addresses (its Content-Security-Policy), so it asks here. Only Ollama's
// own API paths are used: /api/tags (installed models), /api/show (what a model can do) and
// /api/chat (streamed). The answer of /api/chat comes back in pieces as "ollama:chunk" events.
// The address is the person's choice (Ask your phone › settings), http://127.0.0.1:11434 at first:
// then nothing leaves this computer.

const DEFAULT = "http://127.0.0.1:11434";
const PATHS = new Set(["/api/tags", "/api/show", "/api/chat"]);

function setupOllama(handle) {
  const running = new Map(); // chat id → AbortController

  const urlFor = (base, p) => {
    if (!PATHS.has(p)) throw new Error("Not allowed");
    let u;
    try { u = new URL(String(base || DEFAULT)); } catch { throw new Error("That isn't an address. Use something like http://127.0.0.1:11434"); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("Use an http:// or https:// address");
    u.pathname = p; u.search = ""; u.hash = "";
    return u.toString();
  };
  const explain = (e, base) => {
    const m = String(e?.cause?.code || e?.code || e?.message || e);
    if (/ECONNREFUSED|fetch failed|ENOTFOUND|EHOSTUNREACH/i.test(m)) return `Ollama isn't answering at ${base || DEFAULT}. Is it installed and running?`;
    if (/abort/i.test(m)) return "Stopped";
    return String(e?.message || e);
  };

  async function call(base, p, body, signal) {
    const res = await fetch(urlFor(base, p), {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      let msg = t; try { msg = JSON.parse(t).error || t; } catch {}
      throw new Error(msg || `Ollama answered ${res.status}`);
    }
    return res;
  }

  handle("ollama:models", async (_e, base) => {
    try {
      const r = await (await call(base, "/api/tags", null, AbortSignal.timeout(5000))).json();
      // remote: an Ollama "cloud" model, which Ollama runs on ollama.com (what is sent to it leaves this computer)
      return { ok: true, models: (r.models || []).map((m) => ({ name: m.name, size: m.size, family: m.details?.family || "", params: m.details?.parameter_size || "", remote: !!m.remote_host || /:cloud$|-cloud$/.test(m.name) })) };
    } catch (e) { return { ok: false, error: explain(e, base) }; }
  });

  // What a model can do: "tools" (can call Andromon's tools) and "vision" (can look at screenshots).
  handle("ollama:show", async (_e, base, model) => {
    try {
      const r = await (await call(base, "/api/show", { model: String(model) }, AbortSignal.timeout(10000))).json();
      const caps = Array.isArray(r.capabilities) ? r.capabilities : [];
      const template = String(r.template || "");
      return { ok: true, tools: caps.includes("tools") || /\.Tools|tool_call|<tools>/i.test(template), vision: caps.includes("vision") || !!r.projector_info, chat: !caps.length || caps.includes("completion"), known: caps.length > 0 };
    } catch (e) { return { ok: false, error: explain(e, base) }; }
  });

  // One turn of the conversation, streamed. Resolves once Ollama is done (or stopped).
  handle("ollama:chat", async (event, id, base, body) => {
    const ctl = new AbortController();
    running.set(id, ctl);
    const send = (data) => { if (!event.sender.isDestroyed()) event.sender.send("ollama:chunk", id, data); };
    try {
      const res = await call(base, "/api/chat", { ...body, stream: true }, ctl.signal);
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line) continue;
          let obj; try { obj = JSON.parse(line); } catch { continue; }
          if (obj.error) throw new Error(obj.error);
          send(obj);
        }
      }
      if (buf.trim()) { try { send(JSON.parse(buf)); } catch {} }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: explain(e, base), stopped: ctl.signal.aborted };
    } finally { running.delete(id); }
  });
  handle("ollama:stop", (_e, id) => { running.get(id)?.abort(); return true; });

  return { stopAll: () => { for (const c of running.values()) c.abort(); } };
}

module.exports = { setupOllama };
