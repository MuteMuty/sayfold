// A recording the 2-minute cap cut in the middle of a sentence (lab#101): noticed from its audio, and the
// speech model's stutter over the cut-off sliver dropped from its text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cutOff, dropStutter } from "../../src/core/cap.ts";
import { MAX_SECONDS } from "../../src/core/time.ts";

const RATE = 48000;
/** Room noise, with a voice for each [from, to) stretch, in seconds, pausing for breath as people do: half a second in five. */
function recording(seconds: number, speech: [number, number][]) {
  const out = new Float32Array(seconds * RATE);
  let seed = 7;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const t = i / RATE;
    out[i] = (seed / 0x7fffffff - 0.5) * 0.004 + (speech.some(([a, b]) => t >= a && t < b) && (t + 1) % 5 > 0.5 ? Math.sin(t * 1300) * 0.2 : 0);
  }
  return out;
}

test("speech running into the cap was cut off", () => {
  assert.equal(cutOff(recording(MAX_SECONDS, [[1, 50], [52, MAX_SECONDS]]), RATE), true);
});

test("a recording that reached the cap after its last words wasn't", () => {
  assert.equal(cutOff(recording(MAX_SECONDS, [[1, 50], [52, MAX_SECONDS - 1]]), RATE), false);
});

test("nor was one that was stopped before the cap, or a dead microphone", () => {
  assert.equal(cutOff(recording(20, [[1, 20]]), RATE), false);
  assert.equal(cutOff(new Float32Array(MAX_SECONDS * RATE), RATE), false);
});

test("a stutter at the end goes, whatever its case and punctuation, and the rest stays as it was", () => {
  assert.equal(dropStutter("Send postcards to both grandparents. One, one, one, one,"), "Send postcards to both grandparents.");
  assert.equal(dropStutter("Buy milk.\nCall Ana. the the the"), "Buy milk.\nCall Ana.");
  assert.equal(dropStutter("Call the bank. I'm going, I'm going, I'm going, I'm"), "Call the bank.");
});

test("words said once or twice stay, and so does a repetition that isn't at the end", () => {
  for (const t of ["Buy milk.", "It was very, very", "No, no, no, buy the blue one", "", "Call Ana - - -"]) assert.equal(dropStutter(t), t);
});

test("a text that's nothing but the stutter is kept: it's all that came through", () => {
  assert.equal(dropStutter("One, one, one, one,"), "One, one, one, one,");
});
