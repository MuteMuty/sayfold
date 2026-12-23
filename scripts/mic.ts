// The microphone stand-in, shared by the playtest (tests/playtest.ts) and scripts/transcribe.ts, so the clips
// they play into the page always sound the same (lab#103).

/** Plays a clip into a MediaStream, standing in for getUserMedia (where the browser's fake device can't answer, and
 *  for any clip but the one that device plays). With `snr`, a room's steady noise (seeded, so every run hears the
 *  same) is mixed in at that speech-to-noise ratio, in dB. Runs in the page (Playwright's addInitScript), so it can't
 *  use anything outside itself. */
export function inPageMic({ b64, snr }: { b64: string; snr?: number }) {
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext({ sampleRate: 48000 });
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const buf = await ctx.decodeAudioData(bytes.buffer);
    if (snr !== undefined) {
      const x = buf.getChannelData(0);
      const noise = new Float32Array(x.length);
      let seed = 11, b0 = 0, b1 = 0, b2 = 0, speech = 0, room = 0;
      for (let i = 0; i < x.length; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const w = seed / 0x7fffffff - 0.5;
        // Roughly pink: more rumble than hiss, as rooms are.
        b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527;
        noise[i] = b0 + b1 + b2 + w * 0.1848;
        speech += x[i] * x[i];
        room += noise[i] * noise[i];
      }
      const k = Math.sqrt(speech / room / 10 ** (snr / 10));
      for (let i = 0; i < x.length; i++) x[i] += noise[i] * k;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const dest = ctx.createMediaStreamDestination();
    src.connect(dest);
    await ctx.resume();
    src.start();
    return dest.stream;
  };
}
