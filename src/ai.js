// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 The Andromon authors

// The one switch over every AI feature: Ask your phone (./assistant.js), Voice typing (./voice.js) and
// AI access for other AI apps (./mcp.js). Off until the person turns it on in Settings › AI features
// (opt in): while it is off, none of them can be turned on, used or reached, and turning it off stops
// all of them. Each feature still has its own switch under it.
// Kept in localStorage "andromon.ai" ({ on, at }); "at" is when it was turned on.

const KEY = "andromon.ai";
const listeners = new Set();
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { return {}; } };

export const ai = {
  /** Whether the person opted in to AI features. */
  on: () => read().on === true,
  set(on) {
    try { localStorage.setItem(KEY, JSON.stringify(on ? { on: true, at: Date.now() } : { on: false })); } catch {}
    for (const f of listeners) { try { f(!!on); } catch (e) { console.warn(e); } }
  },
  /** Calls f(on) whenever the switch changes. */
  onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
};
