import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { statSync } from "node:fs";
import { CSP, CSP_HEADER } from "./src/csp.ts";
import { csp } from "./vite.csp.ts";

const ortWasm = (name: string) => statSync(fileURLToPath(new URL(`./node_modules/onnxruntime-web/dist/${name}`, import.meta.url))).size;

export default defineConfig({
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
  worker: { format: "es" },
  // The onnxruntime .wasm sizes, so the model's progress bar can count the runtime too (src/stt/ort.ts).
  define: { __ORT_BYTES__: JSON.stringify({ jspi: ortWasm("ort-wasm-simd-threaded.jspi.wasm"), cpu: ortWasm("ort-wasm-simd-threaded.wasm") }) },
  resolve: {
    // See src/stt/ort.ts: transformers.js gets an onnxruntime build whose files fit the static-file limit.
    alias: [{ find: /^onnxruntime-web\/webgpu$/, replacement: fileURLToPath(new URL("./src/stt/ort.ts", import.meta.url)) }],
  },
  // The playtest's usage-events run opens the local build as sayfold.playtest.brightloopapps.com (tests/playtest.ts).
  // vite preview ignores _headers, so it sends the policy itself, and the playtest's speech worker runs under it too.
  preview: { allowedHosts: ["sayfold.playtest.brightloopapps.com"], headers: { [CSP_HEADER]: CSP } },
  // The Content-Security-Policy (src/csp.ts): a meta tag in the page and dist/_headers (vite.csp.ts).
  plugins: [csp({ headers: true })],
  optimizeDeps: { exclude: ["@huggingface/transformers", "onnxruntime-web"] },
});
