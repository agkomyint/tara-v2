/**
 * RingOS games in the browser: the Ring VM built to wasm (`public/arcade/ringweb.wasm`, from the RingOS repo's
 * `web` crate, games built in). Nothing leaves the browser; saved numbers stay in localStorage.
 */

export const WASM_URL = "/arcade/ringweb.wasm";
export const WIDTH = 320;
export const HEIGHT = 200;
/** The games run at 60 frames a second whatever the screen's own rate. */
export const FRAME_MS = 1000 / 60;

/** The seven buttons a game reads, in the order of its `key(k)`. */
export const BUTTONS = ["left", "right", "up", "down", "a", "b", "start"] as const;
export type Button = (typeof BUTTONS)[number];

/** Keyboard keys (`KeyboardEvent.code`) for each button, as on RingOS itself. */
const KEYS: Record<string, Button> = {
  ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down",
  KeyA: "a", KeyZ: "a", Space: "a",
  KeyS: "b", KeyX: "b", ShiftLeft: "b", ShiftRight: "b",
  Enter: "start",
};

export function buttonFor(code: string): Button | null {
  return KEYS[code] ?? null;
}

export function bit(button: Button): number {
  return 1 << BUTTONS.indexOf(button);
}

/** What `tick` says. */
export type Tick = "frame" | "done" | "stuck" | "failed";
const TICKS: Record<number, Tick> = { 0: "frame", 1: "done", 2: "stuck", 3: "failed" };

type Exports = {
  memory: WebAssembly.Memory;
  count(): number;
  name_ptr(i: number): number;
  name_len(i: number): number;
  start(i: number, seed: number, now: number): number;
  tick(held: number, pressed: number, now: number): number;
  paused(ms: number): void;
  screen(): number;
  slots(): number;
  take_saved(): number;
  beep_freq(): number;
  beep_ms(): number;
  error_ptr(): number;
  error_len(): number;
};

export type Ring = {
  games: string[];
  /** Start a game with its saved numbers. */
  start(game: number): void;
  tick(held: number, pressed: number, now: number): Tick;
  paused(ms: number): void;
  /** The picture, RGBA, WIDTH x HEIGHT. */
  picture(): Uint8ClampedArray<ArrayBuffer>;
  /** A beep asked for in the last tick: [frequency, ms]; frequency 0 is silence. */
  beep(): [number, number] | null;
  /** The game's 32 saved numbers if it changed one in the last tick. */
  saved(): bigint[] | null;
  error(): string;
};

const text = new TextDecoder();
let loading: Promise<Ring> | null = null;

/** Load the engine once per page. */
export function loadRing(): Promise<Ring> {
  loading ??= (async () => {
    const response = await fetch(WASM_URL);
    if (!response.ok) throw new Error(`the games could not load (${response.status})`);
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
    return wrap(instance.exports as unknown as Exports);
  })().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

function wrap(x: Exports): Ring {
  const read = (ptr: number, len: number) => text.decode(new Uint8Array(x.memory.buffer, ptr, len));
  const games = Array.from({ length: x.count() }, (_, i) => read(x.name_ptr(i), x.name_len(i)));
  return {
    games,
    start(game) {
      x.start(game, (Math.random() * 0xffffffff) >>> 0, performance.now());
      const saved = loadSlots(games[game]);
      new BigInt64Array(x.memory.buffer, x.slots(), 32).set(saved);
    },
    tick: (held, pressed, now) => TICKS[x.tick(held, pressed, now)] ?? "failed",
    paused: (ms) => x.paused(ms),
    picture: () => new Uint8ClampedArray(x.memory.buffer.slice(x.screen(), x.screen() + WIDTH * HEIGHT * 4)),
    beep() {
      const freq = x.beep_freq();
      return freq < 0 ? null : [freq, x.beep_ms()];
    },
    saved: () => (x.take_saved() ? Array.from(new BigInt64Array(x.memory.buffer, x.slots(), 32)) : null),
    error: () => read(x.error_ptr(), x.error_len()),
  };
}

const slotKey = (game: string) => `tara.arcade.${game}`;

/** A game's saved numbers (slot 0 is its best score by convention). */
export function loadSlots(game: string): bigint[] {
  const slots = Array.from({ length: 32 }, () => BigInt(0));
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(slotKey(game)) ?? "[]");
    if (Array.isArray(raw)) raw.slice(0, 32).forEach((v, i) => {
      if (typeof v === "string" && /^-?\d{1,19}$/.test(v)) slots[i] = BigInt.asIntN(64, BigInt(v));
    });
  } catch {
    // a broken entry is the same as none
  }
  return slots;
}

export function saveSlots(game: string, slots: bigint[]) {
  try {
    localStorage.setItem(slotKey(game), JSON.stringify(slots.map(String)));
  } catch {
    // storage full or off: the game still plays
  }
}
