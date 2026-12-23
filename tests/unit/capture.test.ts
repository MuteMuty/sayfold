// The audio thread's side of the recorder (src/audio/capture.worklet.ts), run here with stand-ins for the
// AudioWorklet's globals: every frame the microphone gave comes out, the last partial batch too (lab#100).
import { test } from "node:test";
import assert from "node:assert/strict";

const RATE = 48000;
const QUANTUM = 128; // frames the browser hands over at a time

type Message = { channels: Float32Array[] } | { done: true };
class Port {
  sent: Message[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  postMessage(m: Message) {
    this.sent.push(m);
  }
}
interface Processor {
  port: Port;
  process(inputs: Float32Array[][]): boolean;
}
let Capture!: new () => Processor;
Object.assign(globalThis, {
  sampleRate: RATE,
  AudioWorkletProcessor: class { port = new Port(); },
  registerProcessor: (_: string, ctor: typeof Capture) => (Capture = ctor),
});
await import("../../src/audio/capture.worklet.ts");

/** Records `quanta` blocks of a counting signal, stops, and returns what came out. */
function record(quanta: number, channels = 1) {
  const node = new Capture();
  for (let q = 0; q < quanta; q++) {
    node.process([Array.from({ length: channels }, () => Float32Array.from({ length: QUANTUM }, (_, i) => q * QUANTUM + i))]);
  }
  node.port.onmessage!({ data: "stop" });
  const after = node.process([[new Float32Array(QUANTUM)]]);
  const batches = node.port.sent.filter((m) => "channels" in m);
  return { sent: node.port.sent, batches, samples: batches.flatMap((b) => [...b.channels[0]!]), after };
}

test("stop sends the frames left over from the last batch, so the recording is as long as the input", () => {
  for (const quanta of [1, 31, 32, 33, 100, 375]) {
    const { samples } = record(quanta);
    const input = (quanta * QUANTUM) / RATE;
    assert.ok(Math.abs(samples.length / RATE - input) < 0.01, `${samples.length / RATE} s came out of ${input} s`);
    assert.deepEqual(samples, Array.from({ length: quanta * QUANTUM }, (_, i) => i), "every frame, once, in order");
  }
});

test("after stop: `done` comes last, once, and nothing more is taken", () => {
  for (const quanta of [0, 32, 40]) {
    const { sent, after } = record(quanta);
    assert.deepEqual(sent.at(-1), { done: true });
    assert.equal(sent.filter((m) => "done" in m).length, 1);
    assert.equal(after, false, "the processor can go");
  }
});

test("a stereo microphone's last batch has both channels", () => {
  const { batches } = record(40, 2);
  assert.deepEqual(batches.map((b) => b.channels.length), [2, 2]);
});
