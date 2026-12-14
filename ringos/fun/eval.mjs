// Automated half of the RingOS fun test (ringos/FUN.md): plays each game headless in the wasm engine against
// bots and scores A1-A8 (40 points). Usage: node fun/eval.mjs [game ...]   (build the wasm first, see the ring-fun skill)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const WASM = process.env.RING_WASM || path.join(root, "target/wasm32-unknown-unknown/release/ringweb.wasm");
const FRAMES = 7200;
const SEEDS = [11, 222, 3333, 44444, 555555, 6666666];
const W = 320, H = 200;

const VGA = [0x000000, 0x0000aa, 0x00aa00, 0x00aaaa, 0xaa0000, 0xaa00aa, 0xaa5500, 0xaaaaaa, 0x555555, 0x5555ff, 0x55ff55, 0x55ffff, 0xff5555, 0xff55ff, 0xffff55, 0xffffff];
const rgb = (c) => {
  if (c < 16) return VGA[c];
  if (c < 232) {
    const n = c - 16, lv = (v) => (v === 0 ? 0 : 55 + v * 40);
    return (lv(Math.floor(n / 36)) << 16) | (lv(Math.floor(n / 6) % 6) << 8) | lv(n % 6);
  }
  const g = 8 + (c - 232) * 10;
  return (g << 16) | (g << 8) | g;
};

/** What a bot may use: the picture only. `find` lists the pixels of a palette colour. */
export const helpers = {
  W, H,
  find(pic, colour) {
    const v = rgb(colour), r = v >> 16, g = (v >> 8) & 255, b = v & 255, out = [];
    for (let i = 0; i < W * H; i++) {
      const o = i * 4;
      if (pic[o] === r && pic[o + 1] === g && pic[o + 2] === b) out.push([i % W, (i / W) | 0]);
    }
    return out;
  },
};

const module_ = await WebAssembly.compile(fs.readFileSync(WASM));
const dec = new TextDecoder();

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** One game, one seed, one bot, `frames` frames. `bot(pic, frame)` gives the held buttons (bits 0-6). */
async function play(index, seed, bot, frames, { needPic = false, stopAt = Infinity } = {}) {
  const x = (await WebAssembly.instantiate(module_, {})).exports;
  x.start(index, seed, 0);
  const slots = () => new BigInt64Array(x.memory.buffer, x.slots(), 32);
  const pic = () => new Uint8Array(x.memory.buffer, x.screen(), W * H * 4);
  const out = { codes: {}, beeps: [], scores: [], firstRun: null, colours: 0, colourSamples: 0, animated: 0, error: "", at: null };
  let prev = 0, runs = 0, last = null;
  for (let f = 0; f < Math.min(frames, stopAt); f++) {
    const held = bot(needPic ? pic() : null, f, helpers) | 0;
    const code = x.tick(held, held & ~prev, f * (1000 / 60));
    prev = held;
    out.codes[code] = (out.codes[code] || 0) + 1;
    if (code > 1) { out.error = dec.decode(new Uint8Array(x.memory.buffer, x.error_ptr(), x.error_len())); break; }
    const hz = x.beep_freq();
    if (hz > 0) out.beeps.push(hz);
    const s = slots();
    if (Number(s[2]) > runs) {
      runs = Number(s[2]);
      out.scores.push(Number(s[1]));
      out.firstRun ??= f;
    }
    if (f % 30 === 0) {
      const u = new Uint32Array(x.memory.buffer, x.screen(), W * H);
      const seen = new Set();
      for (let i = 0; i < u.length; i += 7) seen.add(u[i]);
      out.colours += seen.size; out.colourSamples++;
    }
    if (f < 300) {
      const now = pic().slice();
      if (last) { let d = 0; for (let i = 0; i < now.length; i += 4) if (now[i] !== last[i] || now[i + 1] !== last[i + 1] || now[i + 2] !== last[i + 2]) { d = 1; break; } out.animated += d; }
      last = now;
    }
  }
  out.at = x;
  return out;
}

const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

function masher(keys, seed) {
  const r = rng(seed);
  let held = 0;
  return (_, f) => {
    if (f % 6 === 0) { held = 0; for (const k of keys) if (r() < 0.5) held |= 1 << k; }
    return held;
  };
}

async function evaluate(name, index) {
  const src = fs.readFileSync(path.join(root, "games", `${name}.ring`), "utf8");
  const header = src.match(/^#\s*FUN keys:\s*([0-6 ]+)/m);
  const keys = header ? header[1].trim().split(/\s+/).map(Number) : [];
  const notes = [];
  if (!header) notes.push("no `# FUN keys:` header");

  const idle = await play(index, 1, () => 0, FRAMES);
  const mashes = [];
  for (const s of SEEDS) mashes.push(await play(index, s, masher(keys, s), FRAMES));

  // A1
  const clean = [idle, ...mashes].every((r) => !r.error && !r.codes[1] && !r.codes[2] && !r.codes[3]);
  const A1 = clean ? 6 : 0;
  if (!clean) notes.push("A1: " + ([idle, ...mashes].find((r) => r.error)?.error || "stopped early"));

  // A2: a key held for 6 frames after 120 idle frames changes the picture
  let live = 0;
  for (const k of keys) {
    const shot = async (press) => {
      const bot = (_, f) => (press && f >= 120 && f < 126 ? 1 << k : 0);
      const x = (await WebAssembly.instantiate(module_, {})).exports;
      x.start(index, 77, 0);
      let prev = 0, changed = false, base = null;
      for (let f = 0; f < 132; f++) {
        const held = bot(null, f);
        x.tick(held, held & ~prev, f * (1000 / 60)); prev = held;
        const p = new Uint8Array(x.memory.buffer, x.screen(), W * H * 4);
        if (f === 119) base = p.slice();
        if (f >= 120) { for (let i = 0; i < p.length; i += 4) if (p[i] !== base[i] || p[i + 1] !== base[i + 1]) { changed = true; break; } }
      }
      return changed;
    };
    // compare against idle: the idle picture also moves, so use the held-vs-idle difference at the last frame
    const grab = async (press) => {
      const x = (await WebAssembly.instantiate(module_, {})).exports;
      x.start(index, 77, 0);
      let prev = 0;
      for (let f = 0; f < 132; f++) {
        const held = press && f >= 120 && f < 126 ? 1 << k : 0;
        x.tick(held, held & ~prev, f * (1000 / 60)); prev = held;
      }
      return new Uint8Array(x.memory.buffer, x.screen(), W * H * 4).slice();
    };
    void shot;
    const a = await grab(true), b = await grab(false);
    let d = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) { d = 1; break; }
    if (d) live++; else notes.push(`A2: key ${k} changes nothing`);
  }
  const A2 = keys.length ? 6 * live / keys.length : 0;

  // A3
  const beeps = mashes.flatMap((r) => r.beeps);
  const pitches = new Set(beeps.map((h) => Math.round(h / 20)));
  const perRun = mean(mashes.map((r) => r.beeps.length));
  const A3 = (perRun >= 20 ? 2.5 : 2.5 * perRun / 20) + (pitches.size >= 3 ? 2.5 : 2.5 * pitches.size / 3);

  // A4
  const colours = mean([idle, ...mashes].map((r) => r.colours / Math.max(1, r.colourSamples)));
  const alive = idle.animated / 299;
  const A4 = (colours >= 6 ? 2.5 : 2.5 * colours / 6) + (alive >= 0.9 ? 2.5 : 2.5 * alive / 0.9);

  // A5
  const idleLoses = idle.firstRun !== null && idle.firstRun <= 3600;
  const scoreMax = Math.max(0, ...mashes.flatMap((r) => r.scores));
  if (!idleLoses) notes.push("A5: an idle player does not lose within 60 s (or slot 2 is not counted)");
  if (scoreMax < 3) notes.push("A5: the masher never scores 3");
  const A5 = (idleLoses ? 2 : 0) + (scoreMax >= 3 ? 2 : 0);

  // A6
  const finals = mashes.map((r) => r.scores.length ? r.scores.reduce((s, v) => s + v, 0) : -1);
  const distinct = new Set(finals).size;
  const A6 = distinct >= 3 ? 3 : distinct === 2 ? 1.5 : 0;

  // A7
  const runsAvg = mean(mashes.map((r) => r.scores.length));
  const A7 = runsAvg >= 2 ? 1 : 0;
  if (!A7) notes.push(`A7: the masher plays ${runsAvg.toFixed(1)} runs`);

  // A8
  let A8 = 0, botMean = 0;
  const mashMean = mean(mashes.flatMap((r) => r.scores));
  const botFile = path.join(here, "bots", `${name}.mjs`);
  if (fs.existsSync(botFile)) {
    const make = (await import(pathToFileURL(botFile).href)).default;
    const scores = [];
    for (const s of SEEDS) { const r = await play(index, s, make(), FRAMES, { needPic: true }); scores.push(...r.scores); if (r.error) notes.push("bot: " + r.error); }
    botMean = mean(scores);
    const ratio = botMean / Math.max(mashMean, 0.5);
    A8 = ratio >= 3 ? 10 : ratio >= 2 ? 6 : ratio >= 1.5 ? 3 : 0;
    if (!A8) notes.push(`A8: the bot (${botMean.toFixed(1)}) is not 1.5x the masher (${mashMean.toFixed(1)})`);
  } else notes.push("A8: no fun/bots/" + name + ".mjs");

  const rows = { A1: [A1, 6], A2: [A2, 6], A3: [A3, 5], A4: [A4, 5], A5: [A5, 4], A6: [A6, 3], A7: [A7, 1], A8: [A8, 10] };
  const total = Object.values(rows).reduce((s, [v]) => s + v, 0);
  return { name, total, rows, notes, stats: { colours, alive, beeps: perRun, pitches: pitches.size, idleFirstRun: idle.firstRun, mashMean, botMean, runsAvg, scoreMax } };
}

// Run as a program.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const x = (await WebAssembly.instantiate(module_, {})).exports;
  const names = Array.from({ length: x.count() }, (_, i) => dec.decode(new Uint8Array(x.memory.buffer, x.name_ptr(i), x.name_len(i))));
  const want = process.argv.slice(2).length ? process.argv.slice(2) : names;
  const results = [];
  for (const name of want) {
    const i = names.indexOf(name);
    if (i < 0) { console.log(`${name}: not in the wasm (rebuild it)`); continue; }
    const r = await evaluate(name, i);
    results.push(r);
    console.log(`\n${name}  automated ${r.total.toFixed(1)}/40`);
    console.log("  " + Object.entries(r.rows).map(([k, [v, m]]) => `${k} ${v.toFixed(1)}/${m}`).join("  "));
    console.log("  " + Object.entries(r.stats).map(([k, v]) => `${k}=${typeof v === "number" ? +v.toFixed(2) : v}`).join(" "));
    for (const n of r.notes) console.log("  - " + n);
  }
  if (process.env.FUN_JSON) fs.writeFileSync(process.env.FUN_JSON, JSON.stringify(results, null, 2));
}
