// The speech worker: loads the model on first use and turns recordings into text, off the main thread.
// It runs on the CPU, with WebAssembly, everywhere: this small 8-bit model is several times slower on WebGPU (lab#99,
// measured in README "The speech model"), and the CPU's runtime is a smaller download.
// Every file comes from Sayfold's own origin (config.ts), and nothing leaves this worker but text for the page.
import { configureLibrary } from "./config.ts";
import { download, modelCache, type Progress } from "./store.ts";
import { MODEL } from "./model.ts";
import type { FromWorker, ToWorker } from "./messages.ts";
import { resample, TARGET_RATE } from "../core/resample.ts";
import { segments, silent } from "../core/segments.ts";
import { clip, transcript } from "../core/transcript.ts";

type Transcriber = (audio: Float32Array, options: { max_new_tokens: number }) => Promise<{ text: string } | { text: string }[]>;

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

/** The runtime's .wasm, as the progress bar names it. */
const RUNTIME = "runtime.wasm";

const progress: Progress = (file, loaded, total, done) => post({ type: "progress", file, loaded, total, done });

let loading: Promise<Transcriber> | null = null;

async function load(): Promise<Transcriber> {
  // transformers.js imports its onnxruntime through ort.ts (see vite.config.ts), which sets it up first.
  const [runtime, { pipeline, env }] = await Promise.all([import("./ort.ts"), import("@huggingface/transformers")]);
  // The runtime's .wasm and the model's files are fetched here, once, on one progress bar.
  const wasm = await download(new URL(runtime.wasmUrl, self.location.origin).href, RUNTIME, runtime.wasmBytes, progress);
  runtime.env.wasm.wasmBinary = wasm.buffer as ArrayBuffer;
  configureLibrary(env as never, self.location.origin, await modelCache(self.location.origin, progress));
  const asr = (await pipeline("automatic-speech-recognition", MODEL.id, { device: "wasm", dtype: MODEL.dtype })) as unknown as Transcriber;
  post({ type: "ready" });
  return asr;
}

function ensureLoaded() {
  loading ??= load().catch((e) => {
    loading = null; // so Try again can start over
    throw e;
  });
  return loading;
}

async function transcribe(id: number, raw: Float32Array, rate: number) {
  const asr = await ensureLoaded();
  const samples = resample(raw, rate, TARGET_RATE);
  if (silent(samples)) return post({ type: "result", id, text: "", gaps: false });
  const parts = segments(samples, TARGET_RATE);
  const { text, gaps } = await transcript(
    parts,
    async (ps) => {
      const audio = clip(samples, ps);
      // About six tokens a second of speech, with room for a short clip.
      const out = await asr(audio, { max_new_tokens: Math.max(12, Math.ceil((audio.length / TARGET_RATE) * 6.5)) });
      return (Array.isArray(out) ? out[0]?.text : out.text) ?? "";
    },
    (done) => post({ type: "part", id, done, of: parts.length }),
  );
  post({ type: "result", id, text, gaps });
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "load") {
    ensureLoaded().catch((err: unknown) => post({ type: "error", stage: "load", message: String(err) }));
  } else if (m.type === "transcribe") {
    transcribe(m.id, m.samples, m.rate).catch((err: unknown) =>
      post({ type: "error", stage: loading ? "transcribe" : "load", id: m.id, message: String(err) }),
    );
  }
};
