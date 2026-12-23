// What the 2-minute cap does to a recording's last words (lab#101). It can stop someone in the middle of a
// sentence, and the speech model may turn the sliver of a word left at the end into a stutter ("One, one, one,
// one,"). So a recording that was cut off says that part of it may be missing, and the stutter is dropped.
import { segments, silent } from "./segments.ts";
import { capReached } from "./time.ts";

/** The recording reached the cap while someone was still speaking (or within a breath of it). */
export function cutOff(samples: Float32Array, rate: number): boolean {
  if (!capReached(samples.length, rate)) return false;
  // About 8,000 samples a second are plenty to hear how loud it is, and two minutes of them take the page a moment.
  const step = Math.max(1, Math.floor(rate / 8000));
  const thin = new Float32Array(Math.floor(samples.length / step)).map((_, i) => samples[i * step]!);
  return !silent(thin) && segments(thin, rate / step).at(-1)?.end === thin.length;
}

const LONGEST = 4; // words in a phrase that repeats
const TIMES = 3; // said this often in a row, at the end, it's a stutter

/** The text without a word or short phrase repeated over and over at its end. A text that's nothing else is kept. */
export function dropStutter(text: string): string {
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ at: m.index, bare: m[0].toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") }));
  for (let size = 1; size <= LONGEST; size++) {
    // Back from the end, for as long as each word is the one a phrase later. The last round may be cut short.
    let from = words.length - size;
    while (from > 0 && words[from - 1]!.bare !== "" && words[from - 1]!.bare === words[from - 1 + size]!.bare) from--;
    if (from > 0 && words.length - from >= size * TIMES) return text.slice(0, words[from]!.at).trimEnd();
  }
  return text;
}
