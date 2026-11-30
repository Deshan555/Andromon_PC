// Copies the speech engine's WebAssembly files (ONNX Runtime, as shipped with transformers.js) into
// renderer/ort/, where Voice typing's worker (src/voiceworker.js) loads them from: nothing comes from
// a website but the speech model itself. Run by "npm run build:renderer".
const fs = require("node:fs");
const path = require("node:path");

const from = path.join(__dirname, "..", "node_modules", "@huggingface", "transformers", "dist");
const to = path.join(__dirname, "..", "renderer", "ort");
fs.mkdirSync(to, { recursive: true });
for (const f of ["ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
  const src = path.join(from, f), dst = path.join(to, f);
  if (!fs.existsSync(src)) { console.error(`copy-ort: ${f} is missing (npm install?)`); process.exit(1); }
  const a = fs.statSync(src);
  if (!fs.existsSync(dst) || fs.statSync(dst).size !== a.size) fs.copyFileSync(src, dst);
}
