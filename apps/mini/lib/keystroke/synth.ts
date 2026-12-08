// Synthetic labeled sessions so the model can be trained and demoed before
// any real data is collected. Seeded RNG => deterministic, test-friendly.
//
// Archetypes (source tag in parentheses):
//   desktop human   (human-desktop)  bursty rhythm, pauses, corrections, curved mouse
//   mobile human    (human-mobile)   slower + burstier, fat-finger corrections,
//                                    tap dwells, touch moves, scroll-to-read
//   naive bot       (bot-naive)      fixed-timer script, no pointer at all
//   sneaky bot      (bot-sneaky)     human-like timing but injected (untrusted)
//                                    events and dead-straight mouse lines
//   pasted AI       (bot-pasted)     a person pasting AI-written text: mostly
//                                    pasted, few or no edits
//   mobile bot      (bot-mobile)     driver set-text: instant fill, zero key and
//                                    touch events — nothing a human hand would skip

import { mulberry32 } from "./model";
import type { LabeledSession, MousePoint, SessionData } from "./features";
import { emptySession } from "./features";

function uid(rng: () => number): string {
  return `s${Math.floor(rng() * 1e9).toString(36)}${Date.now().toString(36)}`;
}

function humanFlight(rng: () => number): number {
  const r = rng();
  if (r < 0.7) return 40 + rng() * 100; // burst inside words
  if (r < 0.9) return 140 + rng() * 210; // word gaps
  return 400 + rng() * 800; // thinking pauses
}

function mobileFlight(rng: () => number): number {
  const r = rng();
  if (r < 0.55) return 120 + rng() * 180; // thumb bursts are slower
  if (r < 0.85) return 300 + rng() * 400;
  return 800 + rng() * 1500; // checking the screen, autocorrect popups
}

function humanDwell(rng: () => number): number {
  return 70 + rng() * 90;
}

/** Curved pointer trail with jitter: drift toward a target plus wobble. */
function humanTrail(rng: () => number, n: number): MousePoint[] {
  const pts: MousePoint[] = [];
  let x = 100 + rng() * 200;
  let y = 100 + rng() * 200;
  let t = 0;
  const cx = x + 150 + rng() * 250;
  const cy = y - 60 + rng() * 200;
  for (let i = 0; i < n; i++) {
    const k = i / Math.max(1, n - 1);
    x += (cx - x) * 0.06 + Math.sin(k * 9) * 9 + (rng() - 0.5) * 14;
    y += (cy - y) * 0.06 + Math.cos(k * 7) * 7 + (rng() - 0.5) * 14;
    t += 12 + rng() * 40;
    pts.push({ x, y, t });
  }
  return pts;
}

/** Straight-line trail at constant speed: the classic scripted move. */
function straightTrail(n: number): MousePoint[] {
  const pts: MousePoint[] = [];
  for (let i = 0; i < n; i++) {
    pts.push({ x: 100 + i * 8, y: 200 + i * 3, t: i * 16 });
  }
  return pts;
}

function typeChars(
  s: SessionData,
  rng: () => number,
  n: number,
  flight: (rng: () => number) => number,
  dwell: (rng: () => number) => number,
  startDelay: number,
  trusted: boolean,
): number {
  let t = startDelay;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const f = flight(rng);
      s.flightsMs.push(f);
      t += f;
    }
    s.dwellsMs.push(dwell(rng));
    t += 90;
  }
  s.typedChars += n;
  s.totalKeys += n;
  if (!trusted) s.untrustedKeys += n;
  return t;
}

export function synthHuman(rng: () => number, nChars = 120): SessionData {
  const s = emptySession();
  const startDelay = 600 + rng() * 2500; // reading before typing
  const t = typeChars(s, rng, nChars, humanFlight, humanDwell, startDelay, true);
  s.corrections = Math.floor(nChars * (0.01 + rng() * 0.03));
  s.totalKeys += s.corrections;
  s.mouseTrail = humanTrail(rng, 40 + Math.floor(rng() * 60));
  s.sawMouse = true;
  const nClicks = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < nClicks; i++) {
    s.clickDwellsMs.push(80 + rng() * 80);
    s.clickPrePauseMs.push(150 + rng() * 600);
  }
  s.blurs = rng() < 0.25 ? 1 : 0;
  s.selectAlls = rng() < 0.15 ? 1 : 0;
  s.copies = rng() < 0.2 ? 1 : 0;
  s.durationMs = t;
  s.timeToFirstInputMs = startDelay;
  return s;
}

export function synthMobileHuman(rng: () => number, nChars = 90): SessionData {
  const s = emptySession();
  const startDelay = 2000 + rng() * 4000; // reading on a small screen
  const t = typeChars(s, rng, nChars, mobileFlight, humanDwell, startDelay, true);
  // Fat fingers: more corrections than desktop.
  s.corrections = Math.floor(nChars * (0.04 + rng() * 0.05));
  s.totalKeys += s.corrections;
  // Thumb taps: slightly longer, more variable holds than mouse clicks.
  const nTaps = 2 + Math.floor(rng() * 4);
  for (let i = 0; i < nTaps; i++) s.tapDwellsMs.push(60 + rng() * 120);
  s.touchMoveCount = 20 + Math.floor(rng() * 80);
  s.touchDistancePx = 400 + rng() * 2500; // scrolling to read while typing
  s.scrollGestures = 1 + Math.floor(rng() * 4);
  s.sawTouch = true;
  s.blurs = rng() < 0.35 ? 1 : 0; // notifications, app switching
  s.durationMs = t;
  s.timeToFirstInputMs = startDelay;
  return s;
}

export function synthNaiveBot(rng: () => number, nChars = 120): SessionData {
  const s = emptySession();
  const t = typeChars(
    s,
    rng,
    nChars,
    (r) => 44 + r() * 2,
    (r) => 2 + r() * 3,
    5, // starts almost instantly
    false,
  );
  s.durationMs = t;
  s.timeToFirstInputMs = 5;
  return s;
}

export function synthSneakyBot(rng: () => number, nChars = 120): SessionData {
  const s = emptySession();
  const startDelay = 300 + rng() * 400;
  const t = typeChars(s, rng, nChars, humanFlight, humanDwell, startDelay, false);
  s.corrections = 1 + Math.floor(rng() * 2);
  s.totalKeys += s.corrections;
  s.untrustedKeys += s.corrections;
  s.mouseTrail = straightTrail(30); // dead-straight pointer path
  s.sawMouse = true;
  s.clickDwellsMs.push(3 + rng() * 4);
  s.clickPrePauseMs.push(2 + rng() * 5);
  s.durationMs = t;
  s.timeToFirstInputMs = startDelay;
  return s;
}

export function synthPastedAI(rng: () => number, nChars = 300): SessionData {
  const s = emptySession();
  const typed = 5 + Math.floor(rng() * 12);
  const startDelay = 400 + rng() * 1500;
  const t = typeChars(s, rng, typed, humanFlight, humanDwell, startDelay, true);
  s.pastedChars = nChars - typed; // the AI-written block, one paste
  s.mouseTrail = humanTrail(rng, 15);
  s.sawMouse = true;
  s.clickDwellsMs.push(80 + rng() * 60);
  s.clickPrePauseMs.push(200 + rng() * 400);
  s.durationMs = t + 700;
  s.timeToFirstInputMs = startDelay;
  return s;
}

export function synthMobileBot(rng: () => number, nChars = 200): SessionData {
  const s = emptySession();
  // Driver set-text: the whole value appears with no key, tap, or scroll events.
  s.typedChars = nChars;
  s.durationMs = 30 + rng() * 60;
  s.timeToFirstInputMs = 10 + rng() * 40;
  return s;
}

export function seedDataset(seed = 7): LabeledSession[] {
  const rng = mulberry32(seed);
  const out: LabeledSession[] = [];
  const add = (label: LabeledSession["label"], source: string, data: SessionData) =>
    out.push({ id: uid(rng), label, source, data });
  for (let i = 0; i < 24; i++) add("human", "human-desktop", synthHuman(rng));
  for (let i = 0; i < 16; i++) add("human", "human-mobile", synthMobileHuman(rng));
  for (let i = 0; i < 10; i++) add("bot", "bot-naive", synthNaiveBot(rng));
  for (let i = 0; i < 10; i++) add("bot", "bot-sneaky", synthSneakyBot(rng));
  for (let i = 0; i < 10; i++) add("bot", "bot-pasted", synthPastedAI(rng));
  for (let i = 0; i < 10; i++) add("bot", "bot-mobile", synthMobileBot(rng));
  return out;
}
