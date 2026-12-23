import { test } from "node:test";
import assert from "node:assert/strict";
import { transcript, clip, tidy } from "../../src/core/transcript.ts";
import type { Part } from "../../src/core/segments.ts";

const RATE = 16_000;
/** Parts of 4 s with 3.5 s of speech each, one after another. */
const parts = (n: number): Part[] => Array.from({ length: n }, (_, i) => ({ start: i * 4 * RATE, end: (i + 1) * 4 * RATE, speech: 3.5 }));
const SAID = ["Order compost from the farm shop today.", "Ask Martin whether he can lend us his ladder.", "Paint the fence green instead of brown."];

/** A stand-in model: says each part's sentence, except for parts it "can't start" on alone. Joined, it hears all of them. */
function model(cantStart: number[] = [], joinedToo = true) {
  const calls: number[][] = [];
  const all = parts(SAID.length);
  const fn = async (ps: Part[]) => {
    const idx = ps.map((p) => all.findIndex((q) => q.start === p.start));
    calls.push(idx);
    if (idx.length === 1) return cantStart.includes(idx[0]!) ? "" : SAID[idx[0]!]!;
    return joinedToo ? idx.map((i) => SAID[i]).join(" ") : SAID[idx[0]!]!;
  };
  return { fn, calls };
}

test("every part's text, in order, each part asked once", async () => {
  const m = model();
  const done: number[] = [];
  const r = await transcript(parts(3), m.fn, (i) => done.push(i));
  assert.equal(r.text, SAID.join(" "));
  assert.equal(r.gaps, false);
  assert.deepEqual(m.calls, [[0], [1], [2]]);
  assert.deepEqual(done, [0, 1, 2]);
});

test("a part that came back empty is tried again joined to the one before, and its words come back once", async () => {
  const m = model([1]);
  const r = await transcript(parts(3), m.fn);
  assert.equal(r.text, SAID.join(" "));
  assert.equal(r.gaps, false);
  assert.deepEqual(m.calls, [[0], [1], [2], [0, 1]]);
});

test("the first part, with none before it, is joined to the one after", async () => {
  const m = model([0]);
  const r = await transcript(parts(3), m.fn);
  assert.equal(r.text, SAID.join(" "));
  assert.equal(r.gaps, false);
  assert.deepEqual(m.calls.at(-1), [0, 1]);
});

test("when joining doesn't help, the text is kept as it was and the gap is reported", async () => {
  const m = model([1], false);
  const r = await transcript(parts(3), m.fn);
  assert.equal(r.text, `${SAID[0]} ${SAID[2]}`);
  assert.equal(r.gaps, true);
});

test("a neighbour already joined to the part before it isn't joined again, so no words come twice", async () => {
  const m = model([1, 2]);
  const r = await transcript(parts(3), m.fn);
  assert.equal(r.text, `${SAID[0]} ${SAID[1]}`);
  assert.equal(r.gaps, true);
  assert.deepEqual(m.calls, [[0], [1], [2], [0, 1]]);
});

test("one part that came back empty, with nothing to join it to, is reported", async () => {
  const m = model([0]);
  const r = await transcript(parts(1), m.fn);
  assert.equal(r.text, "");
  assert.equal(r.gaps, true);
  assert.deepEqual(m.calls, [[0]]);
});

test("a short recording that came through is asked once, so it's as quick as before", async () => {
  const m = model();
  const r = await transcript(parts(1), m.fn);
  assert.equal(r.text, SAID[0]);
  assert.deepEqual(m.calls, [[0]]);
});

test("clip: one part is its own samples; several are put end to end", () => {
  const x = Float32Array.from({ length: 10 }, (_, i) => i);
  assert.deepEqual([...clip(x, [{ start: 2, end: 5, speech: 0 }])], [2, 3, 4]);
  assert.deepEqual([...clip(x, [{ start: 0, end: 2, speech: 0 }, { start: 7, end: 9, speech: 0 }])], [0, 1, 7, 8]);
});

// lab#114: the model writes the same words with capitals and full stops on one run and without on another.
test("tidy: starts with a capital, writes \"I\" as one, and ends with a full stop", () => {
  for (const [raw, want] of [
    ["new idea water the tomatoes every morning and call the plumber on friday", "New idea water the tomatoes every morning and call the plumber on friday."],
    ["New idea, water the tomatoes.", "New idea, water the tomatoes."],
    ["i think i'm late, so i’ll call. Can i?", "I think I'm late, so I’ll call. Can I?"],
    ["so do i", "So do I."],
    ["i, for one, i'd say i've won", "I, for one, I'd say I've won."],
    ["call the bank,", "Call the bank."],
    ["wait for it…", "Wait for it…"],
    ["she said \"now!\"", "She said \"now!\""],
    ["  “buy milk”  ", "“Buy milk”."],
    ["3 eggs", "3 eggs."],
    ["élan vital", "Élan vital."],
  ] as const) assert.equal(tidy(raw), want, raw);
});

test("tidy: nothing that only looks like \"i\" changes, and a name keeps its own case", () => {
  for (const text of ["The i-beam, i.e. the long one.", "Try wi-fi in the ski hut.", "Use A.i. or i/o here."]) assert.equal(tidy(text), text);
  assert.equal(tidy("iPhone case for mum"), "iPhone case for mum.");
});

test("tidy: no words, nothing to tidy", () => {
  for (const text of ["", "   ", "...", "-"]) assert.equal(tidy(text), text.trim());
});

test("tidy: never adds, drops or reorders a word, and doing it twice changes nothing", () => {
  const words = ["i", "i'm", "New", "idea,", "water", "tomatoes.", "iOS", "3", "and", "no?", "i,", "\"yes\"", "e.g.", "–"];
  const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
  let seed = 7;
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let k = 0; k < 2000; k++) {
    const raw = Array.from({ length: 1 + next(9) }, () => words[next(words.length)]).join(" ");
    const once = tidy(raw);
    assert.deepEqual(plain(once), plain(raw), raw);
    assert.equal(tidy(once), once, raw);
  }
});
