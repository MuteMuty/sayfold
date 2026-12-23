// The onnxruntime that transformers.js gets. Its own choice, onnxruntime's default WebGPU build, has a
// WebAssembly file over the 25 MiB static-file limit, so vite.config.ts points that import here instead, to the
// plain WebAssembly build: CPU only, 14.3 MB. Its .wasm file comes from this site (config.ts), never from a CDN.
import cpuWasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import * as ort from "onnxruntime-web/wasm";
import { configureRuntime } from "./config.ts";

/** The .wasm file's size, read at build time (vite.config.ts), for the progress bar. */
declare const __ORT_BYTES__: number;

/** The runtime's .wasm file on this site, and its size. */
export const wasmUrl = cpuWasm;
export const wasmBytes = __ORT_BYTES__;

configureRuntime(ort.env as unknown as { wasm: Record<string, unknown> }, wasmUrl, self.location.origin);

export const { InferenceSession, Tensor, env } = ort;
