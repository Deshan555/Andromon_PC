// "Ask your phone": a private assistant in a drawer on the right, run by a model in Ollama on this
// computer (through ../ollama.js). It uses the same tools as AI access (./mcp.js), with the same
// permissions (Settings › AI features › What AI apps may do) and the same confirmations before changes.
// Open it from the button at the top, Ctrl/⌘ + J, Search everything or the tray menu.
//
// One question can take several rounds: the model asks for tools, Andromon runs them on the phone and
// hands back what they found, until the model answers in words (at most "steps" rounds).
// Its settings (Ollama address, model, cloud models, conversation memory, steps) are in
// Settings › AI features › Ask your phone (src/settings.js), through config below.
// The conversation stays in this window only; nothing is saved, and nothing leaves this computer
// unless the Ollama address is changed to another computer's.

import { ai } from "./ai.js";

const PREFS_KEY = "andromon.assistant";
const CLIENT = "the assistant";
const SUGGEST = [
  "How full is my phone's storage, and how is the battery?",
  "Which apps did I install? Which can use my location?",
  "What's on my phone's screen right now?",
  "Do I have any notifications?",
];
const STEP = {
  get_phone_info: "Phone info", list_apps: "Listing apps", get_app_details: "App details", take_screenshot: "Screenshot", read_screen: "Reading the screen",
  get_notifications: "Notifications", search_messages: "Searching messages", search_contacts: "Searching contacts", get_call_log: "Call log",
  get_calendar_events: "Calendar", search_files: "Searching files", list_folder: "Listing a folder", read_text_file: "Reading a file",
  tap: "Tap", swipe: "Swipe", type_text: "Typing", press_key: "Key", open_app: "Opening an app", open_url: "Opening a page",
  set_do_not_disturb: "Do Not Disturb", send_sms: "Sending a text", run_shell_command: "Shell command",
};

export function initAssistant(ctx) {
  const { el, toast, show, mcp } = ctx;
  const api = globalThis.andromon?.ollama;
  if (!api || !mcp) return null;
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  // ctx: how much of the conversation the model keeps in mind (tokens); steps: tool rounds per question;
  // cloud: list Ollama's cloud models too (they run on ollama.com).
  const prefs = () => ({ base: "http://127.0.0.1:11434", model: "", ctx: 8192, steps: 8, cloud: false, ...lsGet(PREFS_KEY, {}) });
  const setPrefs = (patch) => lsSet(PREFS_KEY, { ...prefs(), ...patch });
  const svg = (inner) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.innerHTML = inner; return s; };
  const ICON = {
    close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    gear: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  };
  const iconBtn = (name, label, onClick) => { const b = el("button", { type: "button", className: "as-ib", title: label }, svg(ICON[name])); b.setAttribute("aria-label", label); b.onclick = onClick; return b; };

  // ---------- state ----------
  let models = [], caps = { tools: false, vision: false, known: false }, reach = { ok: null, error: "" };
  let history = [];   // the conversation sent to Ollama (system message added per request)
  let busy = null;    // { id } while a question is being answered

  // ---------- the drawer ----------
  const list = el("div", { className: "as-list", role: "log" });
  list.setAttribute("aria-live", "polite");
  const input = el("textarea", { className: "as-input", rows: 2, placeholder: "Ask about your phone… (Enter to send, Shift + Enter for a new line)" });
  input.setAttribute("aria-label", "Your question");
  const send = el("button", { type: "button", className: "btn primary", textContent: "Send" });
  const modelSel = el("select", { className: "as-model" });
  modelSel.setAttribute("aria-label", "Model");
  const subtitle = el("span", { className: "sub", textContent: "Private: runs on this computer with Ollama" });
  const note = el("div", { className: "as-note" });
  const drawer = el("aside", { className: "as-drawer", hidden: true },
    el("div", { className: "as-head" },
      el("div", { className: "as-title" }, el("b", { textContent: "Ask your phone" }), subtitle),
      iconBtn("plus", "New chat", () => newChat()), iconBtn("gear", "Settings", () => { close(); show("settings/ai"); }), iconBtn("close", "Close (Esc)", () => close())),
    el("div", { className: "as-bar" }, modelSel),
    note, list,
    el("div", { className: "as-foot" }, input, ctx.voice ? ctx.voice.micFor(input, "as-mic") : "", send));
  drawer.setAttribute("role", "complementary");
  drawer.setAttribute("aria-label", "Ask your phone");
  document.body.append(drawer);

  modelSel.onchange = () => { setPrefs({ model: modelSel.value }); checkModel(); };
  send.onclick = () => (busy ? stop() : ask(input.value));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busy) ask(input.value); } });
  drawer.addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.querySelector(".cf-modal")) { e.stopPropagation(); close(); } });

  // Settings › AI features › Ask your phone. Nothing until the person opts in to AI features (./ai.js);
  // then on, unless switched off. Off, it can't be opened, and its button, shortcut, Search entry and
  // tray menu item are gone (app.js listens through onChange).
  const isOn = () => ai.on() && prefs().enabled !== false;
  const listeners = new Set();
  ai.onChange(() => { const on = isOn(); if (!on) { if (busy) stop(); close(); } for (const f of listeners) f(on); });
  function setEnabled(on) {
    setPrefs({ enabled: !!on });
    if (!on) { if (busy) stop(); close(); history = []; view = []; drawList(); }
    for (const f of listeners) f(!!on);
    return !!on;
  }

  function open() {
    if (!isOn()) { toast(ai.on() ? "Ask your phone is off. Turn it on in Settings › AI features" : "AI features are off. Turn them on in Settings › AI features"); return; }
    drawer.hidden = false;
    document.body.classList.add("as-open");
    input.focus();
    refreshModels();
  }
  function close() { drawer.hidden = true; document.body.classList.remove("as-open"); }
  const toggle = () => (drawer.hidden ? open() : close());

  // ---------- Ollama: is it there, which models, what can the chosen one do ----------
  const label = (m) => `${m.name}${m.params && m.params !== "0" ? ` · ${m.params}` : ""}${m.caps?.known ? (m.caps.tools ? " · uses tools" : " · can't use tools") : ""}${m.remote ? " · cloud (leaves this computer)" : ""}`;
  // Several callers may ask at once (the panel, Settings): each works on its own list, and only the
  // newest answer is used.
  let loadGen = 0;
  async function refreshModels() {
    const mine = ++loadGen;
    modelSel.replaceChildren(el("option", { value: "", textContent: "Looking for models…" })); modelSel.disabled = true;
    const r = await api.models(prefs().base);
    // Models on this computer first; Ollama's cloud models (run on ollama.com) only when allowed, last.
    let list = r.ok ? [...r.models.filter((m) => !m.remote), ...(prefs().cloud ? r.models.filter((m) => m.remote) : [])] : [];
    // What each one can do: models that can't chat (picture generators) are left out; the others say
    // whether they can use tools. The first one on this computer that can is chosen at first.
    const shown = await Promise.all(list.map((m) => api.show(prefs().base, m.name).catch(() => ({ ok: false }))));
    if (mine !== loadGen) return; // a newer look is under way
    list = list.map((m, i) => ({ ...m, caps: shown[i].ok ? shown[i] : null })).filter((m) => !m.caps || m.caps.chat);
    reach = { ok: r.ok, error: r.error || "" };
    models = list;
    const want = prefs().model;
    modelSel.replaceChildren(...(models.length ? models.map((m) => el("option", { value: m.name, textContent: label(m) })) : [el("option", { value: "", textContent: r.ok ? "No models yet" : "Ollama not found" })]));
    modelSel.disabled = !models.length;
    if (models.length) modelSel.value = models.some((m) => m.name === want) ? want
      : (models.find((m) => !m.remote && m.caps?.tools) || models.find((m) => !m.remote) || models[0]).name;
    await checkModel();
  }
  async function checkModel() {
    caps = { tools: false, vision: false, known: false };
    if (models.length) {
      const r = await api.show(prefs().base, modelSel.value);
      if (r.ok) caps = r;
    }
    drawNote(); drawList();
  }

  const cloud = () => !!models.find((m) => m.name === modelSel.value)?.remote;
  function drawNote() {
    const kids = [];
    const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/i.test(prefs().base);
    subtitle.textContent = cloud() ? "Cloud model: what you ask leaves this computer" : local ? "Private: runs on this computer with Ollama" : "Runs on another computer's Ollama";
    if (cloud()) kids.push(el("b", { textContent: "This is a cloud model" }),
      el("p", {}, "Ollama runs it on ollama.com, so your questions and what the tools find on the phone (messages, screenshots and the rest, if allowed) are sent there. Pick a model without “cloud” to keep everything on this computer."));
    if (reach.ok === false) {
      kids.push(el("b", { textContent: "Ollama isn't running on this computer" }),
        el("ol", {}, el("li", {}, "Install it from ollama.com (free)."),
          el("li", {}, "Download a model that can use tools, in a terminal: ", copyCode("ollama pull qwen3:8b")),
          el("li", {}, "Come back here and click Check again.")),
        btn("Check again", refreshModels));
    } else if (reach.ok && !models.length) {
      kids.push(el("b", { textContent: "Ollama has no models yet" }),
        el("p", {}, "In a terminal, download one that can use tools: ", copyCode("ollama pull qwen3:8b"), " (about 5 GB). Smaller: ", copyCode("ollama pull qwen3:4b"), "."), btn("Check again", refreshModels));
    } else if (models.length && caps.known && !caps.tools) {
      kids.push(el("b", { textContent: "This model can't use Andromon's tools" }),
        el("p", {}, "It can only chat, without seeing the phone. Pick a model that supports tools, such as qwen3, llama3.1 or mistral."));
    }
    const p = mcp.allowedKinds();
    if (models.length) kids.push(el("p", { className: "sub as-perm" },
      `It may ${p.mode === "read" ? "only read" : p.mode === "confirm" ? "read, and make changes after you OK them" : "read and make changes"}`,
      p.data.length ? `; personal data: ${p.data.join(", ")}` : "; no personal data",
      ". ", link("Change in Settings › AI features", () => { close(); show("settings/ai"); })));
    note.replaceChildren(...kids);
    note.hidden = !kids.length;
    note.classList.toggle("warn", reach.ok === false || (reach.ok && !models.length) || (caps.known && !caps.tools) || cloud());
  }
  const btn = (text, fn) => { const b = el("button", { type: "button", className: "btn sm", textContent: text }); b.onclick = fn; return b; };
  const link = (text, fn) => { const a = el("button", { type: "button", className: "link", textContent: text }); a.onclick = fn; return a; };
  function copyCode(text) {
    const c = el("button", { type: "button", className: "as-code", textContent: text, title: "Copy" });
    c.onclick = () => navigator.clipboard.writeText(text).then(() => toast("Copied"), () => {});
    return c;
  }

  // ---------- the conversation on screen ----------
  // A small, safe Markdown: paragraphs, lists, **bold**, `code` and ``` blocks. Built from text nodes only.
  function md(text) {
    const out = el("div", { className: "as-md" });
    const inline = (s, into) => {
      for (const part of s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)) {
        if (/^\*\*[^*]+\*\*$/.test(part)) into.append(el("b", { textContent: part.slice(2, -2) }));
        else if (/^`[^`]+`$/.test(part)) into.append(el("code", { textContent: part.slice(1, -1) }));
        else if (part) into.append(part);
      }
    };
    const blocks = text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim().split(/```/);
    blocks.forEach((b, i) => {
      if (i % 2) { out.append(el("pre", { textContent: b.replace(/^\w*\n/, "") })); return; }
      for (const para of b.split(/\n{2,}/)) {
        const lines = para.split("\n").filter((l) => l.trim());
        if (!lines.length) continue;
        if (lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l))) {
          const ordered = /^\s*\d/.test(lines[0]);
          const listEl = el(ordered ? "ol" : "ul");
          for (const l of lines) { const li = el("li"); inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ""), li); listEl.append(li); }
          out.append(listEl);
        } else {
          const p = el("p");
          lines.forEach((l, j) => { if (j) p.append(el("br")); inline(l.replace(/^#{1,6}\s+/, ""), p); });
          out.append(p);
        }
      }
    });
    return out;
  }
  let view = []; // what is drawn: {kind: "you"|"ai"|"step", text, state, el}
  function drawList() {
    if (!view.length) {
      list.replaceChildren(el("div", { className: "as-empty" },
        el("p", { className: "sub", textContent: "Ask in your own words. The assistant looks things up on the connected phone with Andromon's tools, and asks you before it changes anything." }),
        ...SUGGEST.map((q) => { const b = el("button", { type: "button", className: "as-suggest", textContent: q }); b.onclick = () => ask(q); b.disabled = !models.length; return b; })));
      return;
    }
    list.replaceChildren(...view.map((v) => v.el || (v.el = paint(v))));
    list.scrollTop = list.scrollHeight;
  }
  function paint(v) {
    if (v.kind === "you") return el("div", { className: "as-msg you", textContent: v.text });
    if (v.kind === "step") return el("div", { className: `as-step ${v.state}` }, el("span", { className: "as-dot" }), el("span", { textContent: v.text }));
    const box = el("div", { className: "as-msg ai" });
    box.append(v.text ? md(v.text) : el("span", { className: "sub", textContent: "…" }));
    return box;
  }
  const add = (v) => { view.push(v); drawList(); return v; };
  const repaint = (v) => { const old = v.el; v.el = paint(v); old?.replaceWith(v.el); list.scrollTop = list.scrollHeight; };

  function newChat() {
    if (busy) stop();
    history = []; view = []; drawList(); input.focus();
  }

  // ---------- asking ----------
  const pending = new Map(); // chat id → (piece) => void
  api.onChunk((id, piece) => pending.get(id)?.(piece));
  // Small local models pick tools much better with a plain hint of which one answers what.
  const HINTS = [
    ["get_phone_info", "battery, charging, storage or free space, Wi‑Fi network, phone model, Android version, screen size"],
    ["read_screen", "what is on the screen now, and where to tap"], ["take_screenshot", "a picture of the screen"],
    ["list_apps", "which apps are installed"], ["get_app_details", "one app's version and permissions"],
    ["get_notifications", "notifications"], ["search_messages", "text messages"], ["search_contacts", "contacts"],
    ["get_call_log", "calls"], ["get_calendar_events", "the calendar"], ["search_files", "finding a file by name"], ["list_folder", "what is in a folder"],
  ];
  const systemPrompt = (names) => ({
    role: "system",
    content: "You are “Ask your phone”, a helper inside Andromon, a desktop app connected to the person's Android phone. "
      + "Use the tools to look things up on the phone or to act on it instead of guessing, and say so when a tool you'd need isn't available. "
      + (names?.size ? `Which tool answers what: ${HINTS.filter(([n]) => names.has(n)).map(([n, what]) => `${what} → ${n}`).join("; ")}. Only answer from what the tools return. ` : "")
      + "Screen positions are the phone's own pixels: read_screen gives the centre of each thing to tap. "
      + "Don't change anything the person didn't ask for. Andromon asks the person to confirm each change itself, so when a tool says it was done, just say it's done; don't ask again. "
      + "Keep answers short and plain, without jargon, in the person's language. "
      + `Today is ${new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}.`,
  });

  // A tool call written as text: {"name": "get_phone_info", "parameters": {...}} (or "arguments"), alone in the answer.
  function textCall(text) {
    const t = String(text || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
    if (!t.startsWith("{") || !t.endsWith("}")) return null;
    try {
      const o = JSON.parse(t);
      const name = o.name || o.function?.name, args = o.parameters ?? o.arguments ?? o.function?.arguments ?? {};
      return typeof name === "string" ? { function: { name, arguments: args } } : null;
    } catch { return null; }
  }

  function streamTurn(body, onText) {
    const id = Math.random().toString(36).slice(2);
    busy = { id };
    const msg = { role: "assistant", content: "", tool_calls: [] };
    pending.set(id, (piece) => {
      const m = piece.message || {};
      if (m.content) { msg.content += m.content; onText(msg.content); }
      if (Array.isArray(m.tool_calls)) msg.tool_calls.push(...m.tool_calls);
    });
    return api.chat(id, prefs().base, body).then((r) => {
      pending.delete(id);
      if (!r.ok && !r.stopped) throw new Error(r.error);
      return { msg, stopped: !!r.stopped };
    }, (e) => { pending.delete(id); throw e; });
  }

  async function ask(text) {
    const q = String(text || "").trim();
    if (!q || busy) return;
    if (!models.length) { toast("Set up Ollama first"); return; }
    input.value = "";
    add({ kind: "you", text: q });
    history.push({ role: "user", content: q });
    send.textContent = "Stop"; send.classList.remove("primary");
    const tools = caps.tools || !caps.known
      ? mcp.listTools().filter((t) => caps.vision || t.name !== "take_screenshot").map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }))
      : undefined;
    const names = new Set((tools || []).map((t) => t.function.name));
    try {
      const steps = prefs().steps;
      for (let round = 0; round < steps; round++) {
        const answer = add({ kind: "ai", text: "" });
        const { msg, stopped } = await streamTurn({ model: modelSel.value, messages: [systemPrompt(names), ...history.slice(-40)], tools, options: { num_ctx: prefs().ctx } },
          (t) => { answer.text = textCall(t) ? "" : t; repaint(answer); });
        let calls = msg.tool_calls.filter((c) => c?.function?.name);
        // Some models (Llama especially) write the tool call as JSON in their answer instead: run it the same way.
        if (!calls.length && textCall(msg.content)) { calls = [textCall(msg.content)]; msg.content = ""; answer.text = ""; }
        if (!msg.content.trim() && calls.length) { view.splice(view.indexOf(answer), 1); answer.el?.remove(); }
        history.push(calls.length ? { role: "assistant", content: msg.content, tool_calls: calls } : { role: "assistant", content: msg.content });
        if (stopped) { answer.text ||= "Stopped."; repaint(answer); break; }
        if (!calls.length) { if (!msg.content.trim()) { answer.text = "(No answer. Try asking another way, or another model.)"; repaint(answer); } break; }
        for (const c of calls) {
          const name = c.function.name;
          let args = c.function.arguments;
          if (typeof args === "string") { try { args = JSON.parse(args); } catch { args = {}; } }
          const step = add({ kind: "step", text: `${STEP[name] || name}…`, state: "run" });
          const r = names.has(name) ? await mcp.callTool(name, args || {}, CLIENT)
            : { isError: true, content: [{ type: "text", text: `There is no tool called ${name}. The tools are: ${[...names].join(", ")}.` }] };
          const textOut = r.content.filter((x) => x.type === "text").map((x) => x.text).join("\n");
          const images = r.content.filter((x) => x.type === "image").map((x) => x.data);
          step.text = `${STEP[name] || name}${r.isError ? `: ${textOut.split("\n")[0].slice(0, 120)}` : ""}`;
          step.state = r.isError ? "bad" : "ok"; repaint(step);
          history.push({ role: "tool", tool_name: name, content: (r.isError ? "Error: " : "") + textOut.slice(0, 12000), ...(images.length && caps.vision ? { images } : {}) });
          if (!busy) break;
        }
        if (!busy) break;
        if (round === steps - 1) add({ kind: "ai", text: "That took too many steps. Try asking for one thing at a time." });
      }
    } catch (e) {
      if (/does not support tools/i.test(String(e.message))) {
        caps = { ...caps, tools: false, known: true }; drawNote();
        add({ kind: "ai", text: "This model can't use Andromon's tools, so it can't see the phone. Pick another model above (qwen3, llama3.1 or mistral can), or ask something general." });
        return;
      }
      add({ kind: "ai", text: `Couldn't get an answer: ${e.message || e}` });
      if (/isn't answering/.test(String(e.message))) refreshModels();
    } finally {
      busy = null; send.textContent = "Send"; send.classList.add("primary");
      input.focus();
    }
  }
  function stop() {
    if (!busy) return;
    api.stop(busy.id); busy = null;
    send.textContent = "Send"; send.classList.add("primary");
  }

  // Ctrl/⌘ + J opens and closes it, anywhere in the app.
  addEventListener("keydown", (e) => {
    if (!isOn()) return; // off: the shortcut is free for nothing else, but doesn't open anything
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "j") { e.preventDefault(); toggle(); }
  }, true);
  drawList();

  return {
    open, close, toggle, isOn, setEnabled, onChange: (f) => listeners.add(f),
    // Settings › AI features › Ask your phone
    config: {
      get: prefs,
      set(patch) {
        setPrefs(patch);
        if ("base" in patch || "cloud" in patch) refreshModels();
        else if ("model" in patch && models.some((m) => m.name === patch.model)) { modelSel.value = patch.model; checkModel(); }
      },
      // Asks Ollama again: { ok, error, models: [{ name, label, remote, tools }], selected }
      async load() {
        await refreshModels();
        while (modelSel.disabled && /Looking/.test(modelSel.textContent)) await new Promise((r) => setTimeout(r, 100)); // a newer look still running
        return { ok: reach.ok, error: reach.error, models: models.map((m) => ({ name: m.name, label: label(m), remote: !!m.remote, tools: !!m.caps?.tools })), selected: modelSel.value };
      },
    },
  };
}
