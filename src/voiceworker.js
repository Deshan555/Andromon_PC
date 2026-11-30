// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 The Andromon authors

// Voice typing's speech model, in a worker so the window stays smooth while it works (built to
// renderer/voiceworker.js). Whisper (OpenAI's open speech model, ONNX versions from Hugging Face's
// onnx-community) runs here with transformers.js: on the graphics chip (WebGPU) when there is one,
// otherwise on the processor (WebAssembly). The model is downloaded once, then kept in the app's cache
// (Cache Storage "transformers-cache"); the recordings never leave this computer.
//
// Messages in:  { type: "load", model, device }            → progress events, then { type: "ready" }
//               { type: "transcribe", id, audio, language } → { type: "text", id, text }
// Messages out: { type: "progress", file, loaded, total, status } · { type: "error", id?, message }

import { pipeline, env } from "@huggingface/transformers";

env.allowLocalModels = false;
env.useBrowserCache = true;
// The engine's own files come with the app (renderer/ort/), not from a website.
env.backends.onnx.wasm.wasmPaths = new URL("./ort/", self.location.href).href;
env.backends.onnx.wasm.numThreads = 1; // the page isn't cross-origin isolated, so no shared memory for threads

let asr = null, loaded = "";

async function load(model, device) {
  const key = `${model}|${device}`;
  if (asr && loaded === key) return;
  asr = null; loaded = "";
  // On the graphics chip the encoder needs full precision; the decoder is fine at 4 bits.
  const dtype = device === "webgpu" ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8";
  asr = await pipeline("automatic-speech-recognition", model, {
    device, dtype,
    progress_callback: (p) => {
      if (p.status === "progress" || p.status === "initiate" || p.status === "done") {
        self.postMessage({ type: "progress", file: p.file || "", loaded: p.loaded || 0, total: p.total || 0, status: p.status });
      }
    },
  });
  loaded = key;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "load") {
      try { await load(data.model, data.device); }
      catch (e) {
        if (data.device !== "webgpu") throw e;
        await load(data.model, "wasm"); // no usable graphics chip after all: the processor does it
        self.postMessage({ type: "device", device: "wasm" });
      }
      self.postMessage({ type: "ready" });
    } else if (data.type === "transcribe") {
      if (!asr) throw new Error("The speech model isn't loaded.");
      const out = await asr(data.audio, {
        language: data.language || null, task: "transcribe",
        chunk_length_s: 30, stride_length_s: 5, return_timestamps: false,
      });
      const text = (Array.isArray(out) ? out.map((o) => o.text).join(" ") : out.text || "").trim();
      self.postMessage({ type: "text", id: data.id, text });
    }
  } catch (e) {
    self.postMessage({ type: "error", id: data.id, message: String(e?.message || e) });
  }
};
