// Writes the launch video's music and sound effects as WAV files, made from nothing but
// maths: no samples, no service, no licence. Run: bun scripts/music.ts
import { mkdirSync, writeFileSync } from "node:fs";

const RATE = 44100;
const BPM = 100;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const BARS = 22;
const LENGTH = BARS * BAR + 3;
const OUT = new URL("../public/audio/", import.meta.url);

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

// Dmaj9, Bm9, Gmaj9, A6/9: warm, unhurried, a little hopeful.
const CHORDS = [
  { root: 38, notes: [50, 54, 57, 61, 64] },
  { root: 35, notes: [47, 50, 54, 57, 61] },
  { root: 31, notes: [43, 47, 50, 54, 57] },
  { root: 33, notes: [45, 49, 52, 54, 59] },
];
const chordAt = (bar: number) => CHORDS[Math.floor(bar / 2) % CHORDS.length];

// Sections, in bars: an intro of pads, the groove, then a quiet ending.
const GROOVE_FROM = 4;
const GROOVE_TO = 18;

function track(seconds: number) {
  const n = Math.ceil(seconds * RATE);
  return { l: new Float32Array(n), r: new Float32Array(n) };
}

/** A soft tone: a handful of falling harmonics, so nothing aliases or bites. */
function tone(f: number, t: number, bright: number) {
  let v = 0;
  for (let h = 1; h <= 7; h++) v += Math.sin(2 * Math.PI * f * h * t) / h ** (2.2 - bright);
  return v;
}

function music() {
  const dry = track(LENGTH);
  const send = track(LENGTH);
  const n = dry.l.length;
  let noiseLp = 0;

  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const bar = Math.floor(t / BAR);
    const inBar = t - bar * BAR;
    const beatPos = (t % BEAT) / BEAT;
    const groove = bar >= GROOVE_FROM && bar < GROOVE_TO;
    const chord = chordAt(bar);

    // Pump: the pad and bass dip under each kick.
    const sinceKick = t % BEAT;
    const duck = groove ? 1 - 0.45 * Math.exp(-sinceKick / 0.11) : 1;

    // Pad: each chord lasts two bars, fading in and out to meet the next.
    const chordT = t % (BAR * 2);
    const padEnv = Math.min(1, chordT / 0.9) * Math.min(1, (BAR * 2 - chordT) / 0.6 + 0.35);
    const open = Math.min(1, t / (GROOVE_FROM * BAR)); // the intro brightens
    let padL = 0;
    let padR = 0;
    for (const note of chord.notes) {
      const f = hz(note);
      padL += tone(f * 0.9977, t, 0.3 + open * 0.5);
      padR += tone(f * 1.0023, t, 0.3 + open * 0.5);
    }
    const padGain = 0.05 * padEnv * duck * (bar >= BARS - 2 ? Math.max(0, 1 - (t - (BARS - 2) * BAR) / (BAR * 2.4)) : 1);

    // Bass: the root, on the beat, only in the groove.
    let bass = 0;
    if (groove) {
      const env = Math.exp(-sinceKick / 0.35) * Math.min(1, sinceKick / 0.01);
      const f = hz(chord.root + 12);
      bass = (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) * env * 0.22 * duck;
    }

    // Kick: a falling sine.
    let kick = 0;
    if (groove) {
      const k = sinceKick;
      const f = 45 + 110 * Math.exp(-k / 0.03);
      kick = Math.sin(2 * Math.PI * f * k) * Math.exp(-k / 0.18) * 0.55;
    }

    // Hats: bright noise on the off-beats.
    const noise = Math.random() * 2 - 1;
    noiseLp += 0.3 * (noise - noiseLp);
    let hat = 0;
    if (groove && beatPos >= 0.5) {
      const h = t % BEAT - BEAT / 2;
      hat = (noise - noiseLp) * Math.exp(-h / 0.025) * 0.09;
    }

    // Arpeggio: chord tones an octave up in eighths, from bar 2 to the end.
    let arpL = 0;
    let arpR = 0;
    if (bar >= 2 && bar < BARS - 1) {
      const step = Math.floor(inBar / (BEAT / 2));
      const sinceStep = inBar - step * (BEAT / 2);
      const order = [0, 2, 4, 1, 3, 2, 4, 1];
      const note = chord.notes[order[step % order.length]] + 12;
      const env = Math.exp(-sinceStep / 0.22) * Math.min(1, sinceStep / 0.004);
      const v = tone(hz(note), t, 0.6) * env * 0.06;
      const pan = step % 2 ? 0.35 : -0.35;
      arpL = v * (1 - pan);
      arpR = v * (1 + pan);
    }

    dry.l[i] = padL * padGain + bass + kick + hat * 0.8 + arpL;
    dry.r[i] = padR * padGain + bass + kick + hat * 1.2 + arpR;
    send.l[i] = padL * padGain * 0.8 + arpL * 1.2;
    send.r[i] = padR * padGain * 0.8 + arpR * 1.2;
  }

  delay(send, (BEAT * 3) / 4, 0.38, 0.35);
  reverb(send);
  for (let i = 0; i < n; i++) {
    dry.l[i] += send.l[i] * 0.55;
    dry.r[i] += send.r[i] * 0.55;
  }
  return dry;
}

/** A ping-pong echo, in place. */
function delay(buf: { l: Float32Array; r: Float32Array }, seconds: number, feedback: number, mix: number) {
  const d = Math.round(seconds * RATE);
  for (let i = d; i < buf.l.length; i++) {
    const l = buf.l[i] + buf.r[i - d] * feedback * mix;
    const r = buf.r[i] + buf.l[i - d] * feedback * mix;
    buf.l[i] = l;
    buf.r[i] = r;
  }
}

/** A small Schroeder reverb (four combs, two all-passes per side), in place. */
function reverb(buf: { l: Float32Array; r: Float32Array }) {
  for (const [ch, spread] of [
    [buf.l, 0],
    [buf.r, 23],
  ] as const) {
    const input = Float32Array.from(ch);
    const wet = new Float32Array(ch.length);
    for (const ms of [29.7, 37.1, 41.1, 43.7]) {
      const d = Math.round((ms / 1000) * RATE) + spread;
      const line = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) {
        line[i] = input[i] + (i >= d ? line[i - d] * 0.84 : 0);
        wet[i] += line[i] * 0.25;
      }
    }
    for (const ms of [5, 1.7]) {
      const d = Math.round((ms / 1000) * RATE);
      const prev = Float32Array.from(wet);
      for (let i = d; i < wet.length; i++) wet[i] = -0.7 * prev[i] + prev[i - d] + 0.7 * wet[i - d];
    }
    for (let i = 0; i < ch.length; i++) ch[i] = input[i] * 0.4 + wet[i] * 0.6;
  }
}

function whoosh() {
  const seconds = 0.9;
  const buf = track(seconds);
  let lp = 0;
  let lp2 = 0;
  for (let i = 0; i < buf.l.length; i++) {
    const t = i / RATE;
    const x = t / seconds;
    const cutoff = 0.01 + 0.25 * Math.sin(Math.PI * x) ** 2;
    lp += cutoff * (Math.random() * 2 - 1 - lp);
    lp2 += cutoff * (lp - lp2);
    const env = Math.sin(Math.PI * x) ** 1.5;
    buf.l[i] = lp2 * env * (1.2 - x * 0.6);
    buf.r[i] = lp2 * env * (0.6 + x * 0.6);
  }
  return buf;
}

function click() {
  const buf = track(0.08);
  for (let i = 0; i < buf.l.length; i++) {
    const t = i / RATE;
    const v = Math.sin(2 * Math.PI * 1800 * t) * Math.exp(-t / 0.008) + (Math.random() - 0.5) * Math.exp(-t / 0.002);
    buf.l[i] = buf.r[i] = v;
  }
  return buf;
}

function ding() {
  const buf = track(1.6);
  for (let i = 0; i < buf.l.length; i++) {
    const t = i / RATE;
    const v =
      Math.sin(2 * Math.PI * hz(86) * t) * Math.exp(-t / 0.5) +
      0.5 * Math.sin(2 * Math.PI * hz(93) * t) * Math.exp(-t / 0.35) +
      0.25 * Math.sin(2 * Math.PI * hz(86) * 2.76 * t) * Math.exp(-t / 0.12);
    buf.l[i] = buf.r[i] = v * Math.min(1, t / 0.002);
  }
  return buf;
}

function key() {
  const buf = track(0.05);
  for (let i = 0; i < buf.l.length; i++) {
    const t = i / RATE;
    buf.l[i] = buf.r[i] = (Math.random() - 0.5) * Math.exp(-t / 0.006) + Math.sin(2 * Math.PI * 3200 * t) * Math.exp(-t / 0.003) * 0.4;
  }
  return buf;
}

/** 16-bit stereo WAV, peak-normalised. */
function wav(buf: { l: Float32Array; r: Float32Array }, peakDb: number) {
  let peak = 0;
  for (let i = 0; i < buf.l.length; i++) peak = Math.max(peak, Math.abs(buf.l[i]), Math.abs(buf.r[i]));
  const gain = 10 ** (peakDb / 20) / (peak || 1);
  const n = buf.l.length;
  const out = Buffer.alloc(44 + n * 4);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + n * 4, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(2, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(RATE * 4, 28);
  out.writeUInt16LE(4, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf.l[i] * gain)) * 32767), 44 + i * 4);
    out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf.r[i] * gain)) * 32767), 46 + i * 4);
  }
  return out;
}

mkdirSync(OUT, { recursive: true });
const files: [string, { l: Float32Array; r: Float32Array }, number][] = [
  ["music.wav", music(), -1],
  ["whoosh.wav", whoosh(), -3],
  ["click.wav", click(), -6],
  ["ding.wav", ding(), -4],
  ["key.wav", key(), -10],
];
for (const [name, buf, peak] of files) {
  writeFileSync(new URL(name, OUT), wav(buf, peak));
  console.log(`wrote public/audio/${name} (${(buf.l.length / RATE).toFixed(1)}s)`);
}
