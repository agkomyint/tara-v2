// Behavioral features for human-vs-bot form-fill classification.
//
// Passive sources, no friction for the user:
//   keys       — dwell/flight timing, corrections, isTrusted
//   provenance — typed vs pasted/dropped/injected chars
//   mouse      — trajectory shape, speed variance, click dynamics (desktop)
//   touch      — tap dwell, movement, scroll gestures (mobile)
//   focus      — blurs, hidden-tab input, time to first input
//   edits      — select-all, in-form copies
//
// A SessionData is everything the recorder observed while a form was filled.
// extractFeatures turns it into the fixed-size vector the model trains and
// predicts on. Provenance is included on purpose: a human pasting AI-written
// text IS an "AI-filled form" for our goal.
//
// Modality matters: phones have no mouse trail, so "no mouse data" must be a
// neutral signal gated on saw_mouse/saw_touch flags — never proof of bot.
//
// Privacy note: these dynamics are biometric-adjacent. Keep aggregates and
// feature vectors; avoid storing raw streams longer than needed.

export type Label = "human" | "bot";

export type LabeledSession = {
  id: string;
  label: Label;
  data: SessionData;
  /** Where the session came from: a real recording or which synthetic archetype. */
  source: string;
};

export type MousePoint = { x: number; y: number; t: number };

export type SessionData = {
  /** Gaps (ms) between successive typed insertions. */
  flightsMs: number[];
  /** Key hold times (ms) from keydown to keyup. */
  dwellsMs: number[];
  typedChars: number;
  pastedChars: number;
  /** Backspace/delete presses. */
  corrections: number;
  untrustedKeys: number;
  totalKeys: number;
  durationMs: number;
  /** Capped pointer trail (mousemove). Empty on keyboard-only or touch flows. */
  mouseTrail: MousePoint[];
  /** Click presses: hold time and pause between last move and the press. */
  clickDwellsMs: number[];
  clickPrePauseMs: number[];
  /** How often the page lost focus mid-session. */
  blurs: number;
  /** Typed insertions that happened while the tab was hidden. */
  hiddenInserts: number;
  /** ms from session start to first input; null when nothing was entered. */
  timeToFirstInputMs: number | null;
  selectAlls: number;
  copies: number;
  // -- mobile / touch --
  /** Tap hold times (touchstart to touchend). */
  tapDwellsMs: number[];
  touchMoveCount: number;
  touchDistancePx: number;
  scrollGestures: number;
  sawMouse: boolean;
  sawTouch: boolean;
};

export const FEATURE_NAMES = [
  "n_chars",
  "mean_flight_ms",
  "std_flight_ms",
  "cv_flight",
  "min_flight_ms",
  "frac_pause_gt_500ms",
  "frac_fast_lt_80ms",
  "mean_dwell_ms",
  "std_dwell_ms",
  "corrections_per_100_chars",
  "paste_fraction",
  "untrusted_fraction",
  "wpm",
  // mouse (desktop)
  "n_mouse_moves",
  "path_efficiency",
  "mean_speed_px_s",
  "std_speed_px_s",
  "direction_changes",
  "mean_click_dwell_ms",
  "mean_click_pre_pause_ms",
  // focus + form timing + edits
  "blurs",
  "hidden_insert_count",
  "time_to_first_input_ms",
  "select_alls",
  "copies",
  // touch (mobile)
  "n_touch_taps",
  "mean_tap_dwell_ms",
  "touch_move_count",
  "touch_distance_px",
  "scroll_gestures",
  "saw_mouse",
  "saw_touch",
] as const;

function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

function std(xs: number[], m: number): number {
  if (xs.length === 0) return 0;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

export function emptySession(): SessionData {
  return {
    flightsMs: [],
    dwellsMs: [],
    typedChars: 0,
    pastedChars: 0,
    corrections: 0,
    untrustedKeys: 0,
    totalKeys: 0,
    durationMs: 0,
    mouseTrail: [],
    clickDwellsMs: [],
    clickPrePauseMs: [],
    blurs: 0,
    hiddenInserts: 0,
    timeToFirstInputMs: null,
    selectAlls: 0,
    copies: 0,
    tapDwellsMs: [],
    touchMoveCount: 0,
    touchDistancePx: 0,
    scrollGestures: 0,
    sawMouse: false,
    sawTouch: false,
  };
}

function mouseStats(trail: MousePoint[]): {
  efficiency: number;
  meanSpeed: number;
  stdSpeed: number;
  turns: number;
} {
  if (trail.length < 2) return { efficiency: 0, meanSpeed: 0, stdSpeed: 0, turns: 0 };
  let path = 0;
  const speeds: number[] = [];
  let turns = 0;
  let prevAngle: number | null = null;
  for (let i = 1; i < trail.length; i++) {
    const dx = trail[i].x - trail[i - 1].x;
    const dy = trail[i].y - trail[i - 1].y;
    const dist = Math.hypot(dx, dy);
    const dt = Math.max(1, trail[i].t - trail[i - 1].t) / 1000;
    path += dist;
    speeds.push(dist / dt);
    const angle = Math.atan2(dy, dx);
    if (prevAngle !== null) {
      let d = Math.abs(angle - prevAngle);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d > 0.5) turns++;
    }
    prevAngle = angle;
  }
  const straight = Math.hypot(
    trail[trail.length - 1].x - trail[0].x,
    trail[trail.length - 1].y - trail[0].y,
  );
  const ms = mean(speeds);
  return {
    efficiency: path === 0 ? 0 : Math.min(1, straight / path),
    meanSpeed: ms,
    stdSpeed: std(speeds, ms),
    turns,
  };
}

export function extractFeatures(s: SessionData): number[] {
  const total = s.typedChars + s.pastedChars;
  const m = mean(s.flightsMs);
  const sd = std(s.flightsMs, m);
  const dm = mean(s.dwellsMs);
  const tm = mean(s.tapDwellsMs);
  const mins = s.durationMs / 60000;
  const mouse = mouseStats(s.mouseTrail);
  const cmd = mean(s.clickDwellsMs);
  const cpp = mean(s.clickPrePauseMs);
  return [
    total,
    m,
    sd,
    m === 0 ? 0 : sd / m,
    s.flightsMs.length === 0 ? 0 : Math.min(...s.flightsMs),
    s.flightsMs.length === 0 ? 0 : s.flightsMs.filter((g) => g > 500).length / s.flightsMs.length,
    s.flightsMs.length === 0 ? 0 : s.flightsMs.filter((g) => g < 80).length / s.flightsMs.length,
    dm,
    std(s.dwellsMs, dm),
    total === 0 ? 0 : (s.corrections / total) * 100,
    total === 0 ? 0 : s.pastedChars / total,
    s.totalKeys === 0 ? 0 : s.untrustedKeys / s.totalKeys,
    mins <= 0 ? 0 : s.typedChars / 5 / mins,
    s.mouseTrail.length,
    mouse.efficiency,
    mouse.meanSpeed,
    mouse.stdSpeed,
    mouse.turns,
    cmd,
    cpp,
    s.blurs,
    s.hiddenInserts,
    s.timeToFirstInputMs ?? 0,
    s.selectAlls,
    s.copies,
    s.tapDwellsMs.length,
    tm,
    s.touchMoveCount,
    s.touchDistancePx,
    s.scrollGestures,
    s.sawMouse ? 1 : 0,
    s.sawTouch ? 1 : 0,
  ];
}

/** Locate what changed between two textarea values via common prefix/suffix. */
export function diffText(oldS: string, newS: string): { start: number; removed: number; inserted: string } {
  let pre = 0;
  const maxPre = Math.min(oldS.length, newS.length);
  while (pre < maxPre && oldS[pre] === newS[pre]) pre++;
  let suf = 0;
  while (
    suf < oldS.length - pre &&
    suf < newS.length - pre &&
    oldS[oldS.length - 1 - suf] === newS[newS.length - 1 - suf]
  ) {
    suf++;
  }
  return {
    start: pre,
    removed: oldS.length - pre - suf,
    inserted: newS.slice(pre, newS.length - suf),
  };
}

const MAX_TRAIL = 500;

/**
 * Passive recorder: feed it DOM/keyboard/pointer/touch events, read back a
 * SessionData. It only observes — no friction for the user.
 */
export class SessionRecorder {
  private data: SessionData = emptySession();
  private pending = new Map<string, number>();
  private touchPending = new Map<number, number>();
  private downAt: number | null = null;
  private lastMoveAt: number | null = null;
  private lastTouch: { x: number; y: number } | null = null;
  private startAt: number | null = null;
  private firstInputAt: number | null = null;
  private lastInsertAt: number | null = null;

  private touchStart(at: number) {
    if (this.startAt === null) this.startAt = at;
  }

  private touchInput(at: number) {
    this.touchStart(at);
    if (this.firstInputAt === null) this.firstInputAt = at;
  }

  // -- keys ---------------------------------------------------------------

  keydown(key: string, code: string, isTrusted: boolean, at: number = Date.now()) {
    this.touchStart(at);
    this.data.totalKeys++;
    if (!isTrusted) this.data.untrustedKeys++;
    this.pending.set(code, at);
    if (key === "Backspace" || key === "Delete") this.data.corrections++;
    if ((key === "a" || key === "A") && this.pending.has("ControlLeft")) this.data.selectAlls++;
  }

  keyup(code: string, at: number = Date.now()) {
    const down = this.pending.get(code);
    if (down !== undefined) {
      this.data.dwellsMs.push(Math.max(0, at - down));
      this.pending.delete(code);
    }
  }

  copy() {
    this.data.copies++;
  }

  /** Chars that arrived via real keystrokes. */
  typedInsert(count: number, at: number = Date.now(), hidden: boolean = false) {
    if (count <= 0) return;
    this.touchInput(at);
    this.data.typedChars += count;
    if (this.lastInsertAt !== null) this.data.flightsMs.push(Math.max(0, at - this.lastInsertAt));
    this.lastInsertAt = at;
    if (hidden) this.data.hiddenInserts++;
  }

  /** Chars that arrived via paste, drop, autofill, or script injection. */
  pastedInsert(count: number, at: number = Date.now(), hidden: boolean = false) {
    if (count <= 0) return;
    this.touchInput(at);
    this.data.pastedChars += count;
    if (hidden) this.data.hiddenInserts++;
  }

  // -- mouse (desktop) ------------------------------------------------------

  mouseMove(x: number, y: number, at: number = Date.now()) {
    this.touchStart(at);
    this.data.sawMouse = true;
    this.lastMoveAt = at;
    if (this.data.mouseTrail.length >= MAX_TRAIL) this.data.mouseTrail.shift();
    this.data.mouseTrail.push({ x, y, t: at });
  }

  mouseDown(at: number = Date.now()) {
    this.touchStart(at);
    this.data.sawMouse = true;
    this.downAt = at;
  }

  mouseUp(at: number = Date.now()) {
    this.touchStart(at);
    if (this.downAt !== null) {
      this.data.clickDwellsMs.push(Math.max(0, at - this.downAt));
      this.downAt = null;
    }
    if (this.lastMoveAt !== null) {
      this.data.clickPrePauseMs.push(Math.max(0, at - this.lastMoveAt));
    }
  }

  // -- touch (mobile) ---------------------------------------------------------

  touchStartTap(id: number, at: number = Date.now()) {
    this.touchStart(at);
    this.data.sawTouch = true;
    this.touchPending.set(id, at);
  }

  touchEndTap(id: number, at: number = Date.now()) {
    this.touchStart(at);
    const down = this.touchPending.get(id);
    if (down !== undefined) {
      this.data.tapDwellsMs.push(Math.max(0, at - down));
      this.touchPending.delete(id);
    }
  }

  touchMove(x: number, y: number, at: number = Date.now()) {
    this.touchStart(at);
    this.data.sawTouch = true;
    this.data.touchMoveCount++;
    if (this.lastTouch !== null) {
      this.data.touchDistancePx += Math.hypot(x - this.lastTouch.x, y - this.lastTouch.y);
    }
    this.lastTouch = { x, y };
  }

  scroll() {
    this.touchStart(Date.now());
    this.data.scrollGestures++;
  }

  // -- focus ------------------------------------------------------------------

  blur() {
    this.data.blurs++;
  }

  snapshot(): SessionData {
    const now = Date.now();
    return {
      flightsMs: [...this.data.flightsMs],
      dwellsMs: [...this.data.dwellsMs],
      typedChars: this.data.typedChars,
      pastedChars: this.data.pastedChars,
      corrections: this.data.corrections,
      untrustedKeys: this.data.untrustedKeys,
      totalKeys: this.data.totalKeys,
      durationMs: this.startAt === null ? 0 : Math.max(0, now - this.startAt),
      mouseTrail: [...this.data.mouseTrail],
      clickDwellsMs: [...this.data.clickDwellsMs],
      clickPrePauseMs: [...this.data.clickPrePauseMs],
      blurs: this.data.blurs,
      hiddenInserts: this.data.hiddenInserts,
      timeToFirstInputMs:
        this.firstInputAt === null || this.startAt === null
          ? null
          : Math.max(0, this.firstInputAt - this.startAt),
      selectAlls: this.data.selectAlls,
      copies: this.data.copies,
      tapDwellsMs: [...this.data.tapDwellsMs],
      touchMoveCount: this.data.touchMoveCount,
      touchDistancePx: this.data.touchDistancePx,
      scrollGestures: this.data.scrollGestures,
      sawMouse: this.data.sawMouse,
      sawTouch: this.data.sawTouch,
    };
  }

  reset() {
    this.data = emptySession();
    this.pending.clear();
    this.touchPending.clear();
    this.downAt = null;
    this.lastMoveAt = null;
    this.lastTouch = null;
    this.startAt = null;
    this.firstInputAt = null;
    this.lastInsertAt = null;
  }
}
