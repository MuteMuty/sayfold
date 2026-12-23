// The microphone, kept in memory only while recording: raw samples from an AudioWorklet, plus an
// AnalyserNode for the live waveform. Each batch can also go to live text as it comes. Stopping releases the
// microphone and hands back the samples, in one channel.
import workletUrl from "./capture.worklet.ts?worker&url";
import { capReached, cappedFrames } from "../core/time.ts";
import { toMono } from "../core/resample.ts";

/** What the capture worklet sends: a batch of samples for each channel, and after "stop", that it was the last. */
export type FromCapture = { channels: Float32Array[] } | { done: true };

/** How long to wait for the worklet's last batch. It takes a few ms; this is for an audio thread that has died. */
const LAST_BATCH_MS = 500;

export interface Recording {
  /** Mono, at the microphone's rate (the speech worker brings it to 16 kHz). */
  samples: Float32Array;
  rate: number;
  seconds: number;
}

export class Recorder {
  private chunks: Float32Array[] = [];
  private frames = 0;
  private stopping = false;
  private flushed!: () => void;
  /** Settles once the worklet has sent its last batch. */
  private readonly lastBatch = new Promise<void>((resolve) => (this.flushed = resolve));
  private readonly level = new Float32Array(1024);

  private readonly ctx: AudioContext;
  private readonly stream: MediaStream;
  private readonly analyser: AnalyserNode;
  private readonly node: AudioWorkletNode;

  private constructor(
    ctx: AudioContext, stream: MediaStream, analyser: AnalyserNode, node: AudioWorkletNode, onCap: () => void, onAudio?: (mono: Float32Array, rate: number) => void,
  ) {
    this.ctx = ctx;
    this.stream = stream;
    this.analyser = analyser;
    this.node = node;
    node.port.onmessage = (e: MessageEvent<FromCapture>) => {
      if ("done" in e.data) return this.flushed();
      const mono = toMono(e.data.channels);
      this.chunks.push(mono);
      this.frames += mono.length;
      onAudio?.(mono, ctx.sampleRate);
      if (!this.stopping && capReached(this.frames, ctx.sampleRate)) onCap();
    };
  }

  /**
   * Ask for the microphone and start recording. Call from a click or key press (browsers need the gesture for
   * audio). `onAudio` gets each batch as it comes (about 85 ms, in one channel), for live text.
   */
  static async start(onCap: () => void, onAudio?: (mono: Float32Array, rate: number) => void): Promise<Recorder> {
    // Created before the permission prompt, while the gesture still counts.
    const ctx = new AudioContext();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      try {
        await ctx.audioWorklet.addModule(workletUrl);
        await ctx.resume();
      } catch {
        // Not the microphone's fault (its errors have names micProblem knows): the page's own audio setup failed.
        for (const t of stream.getTracks()) t.stop();
        throw new Error("The audio recorder didn't start");
      }
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      const node = new AudioWorkletNode(ctx, "sayfold-capture", { numberOfOutputs: 0 });
      source.connect(analyser);
      source.connect(node);
      return new Recorder(ctx, stream, analyser, node, onCap, onAudio);
    } catch (e) {
      void ctx.close().catch(() => {});
      throw e;
    }
  }

  /** Seconds recorded so far. */
  get seconds(): number {
    return this.frames / this.ctx.sampleRate;
  }

  /** How loud the microphone is right now, 0 to about 1. */
  loudness(): number {
    this.analyser.getFloatTimeDomainData(this.level);
    let sum = 0;
    for (const v of this.level) sum += v * v;
    return Math.min(1, Math.sqrt(sum / this.level.length) * 4);
  }

  /** Stop, take the worklet's last batch, release the microphone, and return the recording in one channel. */
  async stop(): Promise<Recording> {
    this.stopping = true;
    this.node.port.postMessage("stop");
    await Promise.race([this.lastBatch, new Promise((late) => setTimeout(late, LAST_BATCH_MS))]);
    this.node.port.onmessage = null;
    for (const t of this.stream.getTracks()) t.stop();
    const rate = this.ctx.sampleRate;
    await this.ctx.close().catch(() => {});
    const all = new Float32Array(cappedFrames(this.frames, rate));
    let at = 0;
    for (const c of this.chunks) {
      if (at >= all.length) break;
      all.set(c.subarray(0, all.length - at), at);
      at += c.length;
    }
    this.chunks = [];
    return { samples: all, rate, seconds: all.length / rate };
  }
}
