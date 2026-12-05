import { ArcRotateCamera, TransformNode, Vector3 } from "@babylonjs/core";
import type { GameAudio, Mood } from "../audio";
import type { Input } from "../input";
import { onRebase } from "../origin";
import { heightAt } from "../terrain";
import type { VehicleManager } from "../vehicles/manager";
import type { DriveInput, Vehicle } from "../vehicles/vehicle";

/**
 * Cutscene director: several named cameras with cuts and smooth blends, a real-time timeline (waits, tweens,
 * things happening together), timed subtitles with optional recorded voice, narration, sound cues and music
 * moods, scripted actors and cars, letterbox, fades, title cards, slow motion and skipping.
 *
 * It drives the game's single ArcRotateCamera (the graphics pipeline is attached to it) by setting the
 * camera's target and position every frame while a cutscene runs, then hands the camera back.
 *
 *   await cine.begin();
 *   cine.camera("wide", fixed({ pos, look: lani }));
 *   cine.cut("wide");
 *   await together(cine.say("LANI", "You're late.", { voice: "a1/lani_01" }), cine.blend("close", 3));
 *   await cine.end({ blend: 1.2 });
 *
 * Skipping: tap Enter to skip a line, hold Enter to skip the whole scene (every wait then finishes at once and
 * actors and cars jump to where they were going).
 */

// ---------- targets ----------

/** Something a camera can sit at or look at: a point, a node, a car, a character, or a function. */
export type Target = Vector3 | TransformNode | { viewPos: Vector3 } | { pos: Vector3 } | (() => Vector3);

function resolve(t: Target, out = new Vector3()): Vector3 {
  if (t instanceof Vector3) return out.copyFrom(t);
  if (t instanceof TransformNode) return out.copyFrom(t.getAbsolutePosition());
  if (typeof t === "function") return out.copyFrom(t());
  if ("viewPos" in t) return out.copyFrom(t.viewPos);
  return out.copyFrom(t.pos);
}

/** Heading of a target (radians, 0 = +z), for cameras placed relative to it. */
function yawOf(t: Target): number {
  const o = t as { viewForward?: () => Vector3; yaw?: number; mesh?: TransformNode; root?: TransformNode; rotation?: Vector3 };
  if (typeof o.viewForward === "function") {
    const f = o.viewForward();
    return Math.atan2(f.x, f.z);
  }
  if (typeof o.yaw === "number") return o.yaw;
  if (o.mesh) return o.mesh.rotation.y;
  if (o.root) return o.root.rotation.y;
  if (o.rotation instanceof Vector3) return o.rotation.y;
  return 0;
}

/** A point in a target's own frame: x right, y up, z forward (metres). */
export function offsetFrom(t: Target, x: number, y: number, z: number): () => Vector3 {
  return () => {
    const p = resolve(t);
    const a = yawOf(t);
    const s = Math.sin(a), c = Math.cos(a);
    return new Vector3(p.x + c * x + s * z, p.y + y, p.z - s * x + c * z);
  };
}

/** Shorthand for a character's head height (scaled kids are about 1.75 m). */
export const head = (t: Target, y = 1.6) => offsetFrom(t, 0, y, 0);

// ---------- camera rigs ----------

export interface Pose {
  pos: Vector3;
  look: Vector3;
  fov: number; // vertical, degrees
}

/** A camera: where it is and what it looks at, at `time` seconds after it became active. */
export interface Rig {
  pose(time: number, out: Pose): void;
  /** Static points the rig owns (moved when the world re-centres). */
  statics?: Vector3[];
}

const DEFAULT_FOV = 46;
const own = (t: Target, statics: Vector3[]): Target => {
  if (t instanceof Vector3) {
    const c = t.clone();
    statics.push(c);
    return c;
  }
  return t;
};

/** A still camera. `pos` and `look` can be moving targets (a fixed camera that follows an actor with its eyes). */
export function fixed(o: { pos: Target; look: Target; fov?: number }): Rig & { pos: Target; look: Target; fov: number } {
  const statics: Vector3[] = [];
  const rig = {
    pos: own(o.pos, statics),
    look: own(o.look, statics),
    fov: o.fov ?? DEFAULT_FOV,
    statics,
    pose(_t: number, out: Pose) {
      resolve(rig.pos, out.pos);
      resolve(rig.look, out.look);
      out.fov = rig.fov;
    },
  };
  return rig;
}

/** Circles a target. `angle` in degrees (0 = in front of it, 90 = its right side), `speed` in degrees per second. */
export function orbit(o: { around: Target; radius?: number; height?: number; angle?: number; speed?: number; lookHeight?: number; fov?: number; relative?: boolean }): Rig {
  const statics: Vector3[] = [];
  const around = own(o.around, statics);
  const look = new Vector3();
  return {
    statics,
    pose(t, out) {
      resolve(around, look);
      const base = o.relative === false ? 0 : yawOf(around);
      const a = base + ((o.angle ?? 0) + (o.speed ?? 0) * t) * (Math.PI / 180);
      const r = o.radius ?? 6;
      out.pos.set(look.x + Math.sin(a) * r, look.y + (o.height ?? 1.8), look.z + Math.cos(a) * r);
      out.look.set(look.x, look.y + (o.lookHeight ?? 1.2), look.z);
      out.fov = o.fov ?? DEFAULT_FOV;
    },
  };
}

/**
 * Rides with a target (a car tracking shot, a walk-and-talk): the camera sits at `offset` in the target's frame
 * (x right, y up, z forward) and looks at `look` in the same frame. `lag` softens the motion (seconds).
 */
export function follow(o: { target: Target; offset?: [number, number, number]; look?: [number, number, number]; lag?: number; fov?: number }): Rig {
  const [ox, oy, oz] = o.offset ?? [0, 2.2, -7];
  const [lx, ly, lz] = o.look ?? [0, 1, 4];
  const at = offsetFrom(o.target, ox, oy, oz);
  const aim = offsetFrom(o.target, lx, ly, lz);
  const cur = new Vector3();
  let last = -1;
  return {
    pose(t, out) {
      const want = at();
      const dt = last < 0 || t < last ? 1 : t - last;
      last = t;
      const k = o.lag ? 1 - Math.exp(-dt / o.lag) : 1;
      if (dt >= 1) cur.copyFrom(want);
      else Vector3.LerpToRef(cur, want, k, cur);
      out.pos.copyFrom(cur);
      out.look.copyFrom(aim());
      out.fov = o.fov ?? DEFAULT_FOV;
    },
  };
}

/** Flies along a smooth path through `path` over `secs` (a crane or drone shot), looking at `look`. */
export function track(o: { path: Target[]; look: Target; secs: number; fov?: number; ease?: Ease; loop?: boolean }): Rig {
  const statics: Vector3[] = [];
  const path = o.path.map((p) => own(p, statics));
  const look = own(o.look, statics);
  const pts = path.map(() => new Vector3());
  return {
    statics,
    pose(t, out) {
      pts.forEach((p, i) => resolve(path[i]!, p));
      let u = t / o.secs;
      u = o.loop ? u - Math.floor(u) : Math.min(1, u);
      catmull(pts, ease(o.ease ?? "inOut", u), out.pos);
      resolve(look, out.look);
      out.fov = o.fov ?? DEFAULT_FOV;
    },
  };
}

function catmull(p: Vector3[], u: number, out: Vector3): void {
  if (p.length === 1) {
    out.copyFrom(p[0]!);
    return;
  }
  const n = p.length - 1;
  const f = Math.min(n - 1e-6, u * n);
  const i = Math.floor(f);
  const t = f - i;
  const p0 = p[Math.max(0, i - 1)]!, p1 = p[i]!, p2 = p[i + 1]!, p3 = p[Math.min(n, i + 2)]!;
  out.copyFrom(Vector3.CatmullRom(p0, p1, p2, p3, t));
}

// ---------- easing and timeline helpers ----------

export type Ease = "linear" | "in" | "out" | "inOut";
function ease(e: Ease, u: number): number {
  u = Math.min(1, Math.max(0, u));
  if (e === "in") return u * u * u;
  if (e === "out") return 1 - (1 - u) ** 3;
  if (e === "inOut") return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
  return u;
}

/** Runs things at the same time and waits for all of them. */
export const together = (...steps: Promise<unknown>[]) => Promise.all(steps).then(() => undefined);

// ---------- actors ----------

/** Anything the director can make walk (Npc implements it). */
export interface Walker {
  walkTo(x: number, z: number, run?: boolean): Promise<void>;
  finishMove(): void;
}

export interface Line {
  who: string;
  text: string;
  voice?: string;
}

const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) => Object.assign(el.style, s);

interface Timer { at: number; resolve: () => void }
interface Tween { t0: number; dur: number; fn: (k: number) => void; resolve: () => void }

export interface DirectorHooks {
  /** Where the gameplay camera looks (the player), for blending back at the end. */
  focus(): Vector3;
  /** Called after the camera is handed back (e.g. re-attach the chase camera if driving). */
  onEnd?(): void;
}

export class Director {
  /** True while a cutscene owns the camera. */
  active = false;
  /** Game time scale (slow motion). The game multiplies its frame time by this. */
  timeScale = 1;
  private skipping = false;
  private gen = 0;
  private time = 0;
  private timers: Timer[] = [];
  private tweens: Tween[] = [];
  private rigs = new Map<string, Rig>();
  private rig: Rig | null = null;
  private rigT0 = 0;
  private from: { rig: Rig; t0: number } | null = null;
  private blendT0 = 0;
  private blendDur = 0;
  private blendEase: Ease = "inOut";
  private fovScale = 1;
  private shakeAmp = 0;
  private shakeUntil = 0;
  private handheldAmp = 0;
  private walkers = new Set<Walker>();
  private drivers = new Map<Vehicle, { finish(): void }>();
  private statics = new Set<Vector3>();
  private saved: { alpha: number; beta: number; radius: number; target: Vector3; fov: number; minZ: number; limits: (number | null)[] } | null = null;
  private static readonly LIMITS = ["lowerRadiusLimit", "upperRadiusLimit", "lowerBetaLimit", "upperBetaLimit", "lowerAlphaLimit", "upperAlphaLimit"] as const;
  private hidden: { el: HTMLElement; v: string }[] = [];
  private enterDown = -1;
  private advanceLine: (() => void) | null = null;
  private poseA: Pose = { pos: new Vector3(), look: new Vector3(), fov: DEFAULT_FOV };
  private poseB: Pose = { pos: new Vector3(), look: new Vector3(), fov: DEFAULT_FOV };

  private barTop = document.createElement("div");
  private barBot = document.createElement("div");
  private fade = document.createElement("div");
  private sub = document.createElement("div");
  private subWho = document.createElement("div");
  private subText = document.createElement("div");
  private cardEl = document.createElement("div");
  private skipEl = document.createElement("div");

  constructor(
    private cam: ArcRotateCamera,
    private canvas: HTMLCanvasElement,
    private input: Input,
    private audio: GameAudio,
    private vehicles: VehicleManager,
    private hooks: DirectorHooks,
  ) {
    const font = "system-ui, sans-serif";
    for (const [bar, edge] of [[this.barTop, "top"], [this.barBot, "bottom"]] as const) {
      css(bar, { position: "fixed", left: "0", right: "0", [edge]: "0", height: "0", background: "#000", zIndex: "30", transition: "height .7s ease", pointerEvents: "none" });
    }
    css(this.fade, { position: "fixed", inset: "0", background: "#000", opacity: "0", zIndex: "32", pointerEvents: "none" });
    css(this.sub, { position: "fixed", left: "50%", bottom: "calc(11vh + 18px)", transform: "translateX(-50%)", width: "min(860px, 92vw)", textAlign: "center", color: "#fff", font: `500 20px/1.45 ${font}`, textShadow: "0 2px 6px #000, 0 0 2px #000", zIndex: "33", pointerEvents: "none", display: "none" });
    css(this.subWho, { color: "#ffe3a0", font: `700 12px ${font}`, letterSpacing: ".18em", marginBottom: "2px" });
    this.sub.append(this.subWho, this.subText);
    css(this.cardEl, { position: "fixed", inset: "0", display: "none", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "12px", color: "#f1f4f8", font: `300 36px ${font}`, letterSpacing: ".32em", textAlign: "center", zIndex: "34", pointerEvents: "none", opacity: "0", transition: "opacity .9s" });
    css(this.skipEl, { position: "fixed", right: "18px", bottom: "calc(11vh + 14px)", color: "rgba(255,255,255,.55)", font: `600 11px ${font}`, letterSpacing: ".12em", zIndex: "33", pointerEvents: "none", display: "none" });
    this.skipEl.textContent = "ENTER next line · HOLD ENTER skip";
    for (const el of [this.barTop, this.barBot, this.fade, this.sub, this.cardEl, this.skipEl]) el.dataset.cine = "1";
    document.body.append(this.barTop, this.barBot, this.fade, this.sub, this.cardEl, this.skipEl);

    window.addEventListener("keydown", (e) => {
      if (!this.active || e.code !== "Enter") return;
      e.preventDefault();
      if (e.repeat) return;
      this.enterDown = this.time;
      this.advanceLine?.();
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Enter") this.enterDown = -1;
    });
    onRebase((dx, dz) => {
      for (const v of this.statics) {
        v.x -= dx;
        v.z -= dz;
      }
    });
  }

  // ---------- lifecycle ----------

  /** Starts a cutscene: takes the camera (starting from where it is), locks the controls, letterbox in. */
  async begin(o: { letterbox?: boolean; hideHud?: boolean } = {}): Promise<void> {
    if (this.active) return;
    const c = this.cam;
    this.active = true;
    this.skipping = false;
    this.saved = {
      alpha: c.alpha, beta: c.beta, radius: c.radius, target: c.target.clone(), fov: c.fov, minZ: c.minZ,
      limits: Director.LIMITS.map((k) => c[k]),
    };
    c.detachControl();
    c.lowerRadiusLimit = c.upperRadiusLimit = c.lowerAlphaLimit = c.upperAlphaLimit = null;
    c.lowerBetaLimit = 0.01;
    c.upperBetaLimit = Math.PI - 0.01;
    c.minZ = 0.1;
    c.inertialAlphaOffset = c.inertialBetaOffset = c.inertialRadiusOffset = 0;
    // The first shot is the gameplay view, so a blend from it is smooth.
    this.rig = fixed({ pos: c.position.clone(), look: c.target.clone(), fov: (c.fov * 180) / Math.PI });
    this.adopt(this.rig);
    this.rigT0 = this.time;
    this.from = null;
    this.input.locked = true;
    if (o.hideHud !== false) this.hideHud();
    if (o.letterbox !== false) this.letterbox(true);
    this.skipEl.style.display = "block";
    this.audio.duck(true);
  }

  /** Ends the cutscene. `blend` glides back to the gameplay camera first (seconds). */
  async end(o: { blend?: number } = {}): Promise<void> {
    if (!this.active) return;
    const g = this.gen;
    if (o.blend && this.saved && !this.skipping) {
      const s = this.saved;
      const back = fixed({
        pos: () => {
          const f = this.hooks.focus();
          const sb = Math.sin(s.beta);
          return new Vector3(f.x + s.radius * Math.cos(s.alpha) * sb, f.y + 0.5 + s.radius * Math.cos(s.beta), f.z + s.radius * Math.sin(s.alpha) * sb);
        },
        look: () => this.hooks.focus().add(new Vector3(0, 0.5, 0)),
        fov: (s.fov * 180) / Math.PI,
      });
      this.letterbox(false);
      await this.blend(back, o.blend);
      if (g !== this.gen) return;
    }
    this.finish();
  }

  /** Cancels any running cutscene at once (checkpoint jumps). Calls from the cancelled scene never return. */
  reset(): void {
    this.gen++;
    if (this.active) this.finish();
    this.timers = [];
    this.tweens = [];
    this.advanceLine = null;
  }

  private finish(): void {
    const c = this.cam;
    for (const w of this.walkers) w.finishMove();
    this.walkers.clear();
    for (const [, d] of this.drivers) d.finish();
    this.drivers.clear();
    for (const t of this.timers) t.resolve();
    for (const t of this.tweens) {
      t.fn(1);
      t.resolve();
    }
    this.timers = [];
    this.tweens = [];
    if (this.saved) {
      const s = this.saved;
      Director.LIMITS.forEach((k, i) => (c[k] = s.limits[i] ?? null));
      c.fov = s.fov;
      c.minZ = s.minZ;
      c.setTarget(this.hooks.focus().add(new Vector3(0, 0.5, 0)));
      c.alpha = s.alpha;
      c.beta = s.beta;
      c.radius = s.radius;
    }
    c.attachControl(this.canvas, true);
    this.saved = null;
    this.active = false;
    this.skipping = false;
    this.rig = null;
    this.from = null;
    this.fovScale = 1;
    this.shakeAmp = this.handheldAmp = 0;
    this.timeScale = 1;
    this.statics.clear();
    this.rigs.clear();
    this.input.locked = false;
    this.letterbox(false);
    this.showHud();
    this.sub.style.display = "none";
    this.cardEl.style.display = "none";
    this.skipEl.style.display = "none";
    this.fade.style.opacity = "0";
    this.audio.duck(false);
    this.hooks.onEnd?.();
  }

  /** Skips the rest of the scene: every wait finishes immediately and actors and cars jump to their goals. */
  skip(): void {
    if (!this.active || this.skipping) return;
    this.skipping = true;
    this.advanceLine?.();
    for (const w of this.walkers) w.finishMove();
    for (const [, d] of this.drivers) d.finish();
    for (const t of this.timers) t.resolve();
    for (const t of this.tweens) {
      t.fn(1);
      t.resolve();
    }
    this.timers = [];
    this.tweens = [];
  }

  get isSkipping(): boolean {
    return this.skipping;
  }

  // ---------- timeline ----------

  /** Waits `secs` seconds of real time (not slowed by slow motion). */
  wait(secs: number): Promise<void> {
    if (this.skipping || secs <= 0) return this.guard(Promise.resolve());
    return this.guard(new Promise<void>((resolve) => this.timers.push({ at: this.time + secs, resolve })));
  }

  /** Runs `fn` after `secs` without waiting for it (cue a sound or a cut in the middle of a line). */
  after(secs: number, fn: () => unknown): void {
    void this.wait(secs).then(() => fn());
  }

  /** Animates `fn(k)` with k going 0..1 over `secs`. */
  tween(secs: number, fn: (k: number) => void, e: Ease = "inOut"): Promise<void> {
    if (this.skipping || secs <= 0) {
      fn(1);
      return this.guard(Promise.resolve());
    }
    fn(0);
    return this.guard(new Promise<void>((resolve) => this.tweens.push({ t0: this.time, dur: secs, fn: (k) => fn(ease(e, k)), resolve })));
  }

  private guard<T>(p: Promise<T>): Promise<T> {
    const g = this.gen;
    return p.then((v) => (g === this.gen ? v : new Promise<T>(() => {})));
  }

  // ---------- cameras ----------

  /** Defines (or replaces) a named camera. */
  camera(name: string, rig: Rig): Rig {
    this.rigs.set(name, rig);
    for (const v of rig.statics ?? []) this.statics.add(v);
    return rig;
  }

  private get(r: string | Rig): Rig {
    if (typeof r !== "string") {
      this.adopt(r);
      return r;
    }
    const rig = this.rigs.get(r);
    if (!rig) throw new Error(`no camera "${r}"`);
    return rig;
  }

  private adopt(r: Rig): void {
    for (const v of r.statics ?? []) this.statics.add(v);
  }

  /** Hard cut to a camera. */
  cut(r: string | Rig): void {
    this.rig = this.get(r);
    this.rigT0 = this.time;
    this.from = null;
    this.fovScale = 1;
  }

  /** Smoothly moves from the current camera to another over `secs` (both keep moving during the blend). */
  blend(r: string | Rig, secs: number, e: Ease = "inOut"): Promise<void> {
    const next = this.get(r);
    if (this.skipping || secs <= 0 || !this.rig) {
      this.cut(next);
      return this.guard(Promise.resolve());
    }
    this.from = { rig: this.rig, t0: this.rigT0 };
    this.rig = next;
    this.rigT0 = this.time;
    this.blendT0 = this.time;
    this.blendDur = secs;
    this.blendEase = e;
    return this.wait(secs);
  }

  /** Moves a fixed camera's position, look point or lens to new values over `secs` (a dolly, pan or push-in). */
  move(name: string, to: { pos?: Vector3; look?: Vector3; fov?: number }, secs: number, e: Ease = "inOut"): Promise<void> {
    const rig = this.rigs.get(name) as (Rig & { pos?: Target; look?: Target; fov?: number }) | undefined;
    if (!rig || !("pos" in rig)) throw new Error(`camera "${name}" is not a fixed camera`);
    const p0 = resolve(rig.pos!), l0 = resolve(rig.look!), f0 = rig.fov ?? DEFAULT_FOV;
    const p = p0.clone(), l = l0.clone();
    this.statics.add(p);
    this.statics.add(l);
    if (to.pos) rig.pos = p;
    if (to.look) rig.look = l;
    const tp = to.pos?.clone(), tl = to.look?.clone();
    if (tp) this.statics.add(tp);
    if (tl) this.statics.add(tl);
    return this.tween(secs, (k) => {
      if (tp) Vector3.LerpToRef(p0, tp, k, p);
      if (tl) Vector3.LerpToRef(l0, tl, k, l);
      if (to.fov !== undefined) rig.fov = f0 + (to.fov - f0) * k;
    }, e);
  }

  /** Zooms the current camera's lens (1 = its own field of view, 0.5 = twice as close). Reset by the next cut. */
  zoom(scale: number, secs: number, e: Ease = "inOut"): Promise<void> {
    const s0 = this.fovScale;
    return this.tween(secs, (k) => (this.fovScale = s0 + (scale - s0) * k), e);
  }

  /** A burst of camera shake (explosions, impacts). */
  shake(strength = 0.5, secs = 0.6): void {
    if (this.skipping) return;
    this.shakeAmp = strength;
    this.shakeUntil = this.time + secs;
  }

  /** A constant slight hand-held sway (0 turns it off). */
  handheld(strength = 0.15): void {
    this.handheldAmp = strength;
  }

  /** Slow motion: the game runs at `scale` speed (1 = normal), easing there over `secs`. */
  slowmo(scale: number, secs = 0.4): Promise<void> {
    const s0 = this.timeScale;
    return this.tween(secs, (k) => (this.timeScale = s0 + (scale - s0) * k));
  }

  // ---------- screen ----------

  letterbox(on: boolean): void {
    this.barTop.style.height = this.barBot.style.height = on ? "11vh" : "0";
  }

  /** Fades the screen to a colour. */
  fadeOut(secs = 1, color = "#000"): Promise<void> {
    this.fade.style.background = color;
    const o0 = Number(this.fade.style.opacity || 0);
    return this.tween(secs, (k) => (this.fade.style.opacity = String(o0 + (1 - o0) * k)), "linear");
  }

  /** Fades back in from a colour. */
  fadeIn(secs = 1): Promise<void> {
    const o0 = Number(this.fade.style.opacity || 0);
    return this.tween(secs, (k) => (this.fade.style.opacity = String(o0 * (1 - k))), "linear");
  }

  /** A title card over the picture (or over black after fadeOut). */
  async card(title: string, sub = "", secs = 3): Promise<void> {
    const el = this.cardEl;
    el.replaceChildren();
    const a = document.createElement("div");
    a.textContent = title;
    const b = document.createElement("div");
    b.textContent = sub;
    css(b, { fontSize: "14px", opacity: ".72", letterSpacing: ".42em" });
    el.append(a, b);
    el.style.display = "flex";
    await this.wait(0.05);
    el.style.opacity = "1";
    await this.wait(0.9 + secs);
    el.style.opacity = "0";
    await this.wait(0.9);
    el.style.display = "none";
  }

  // ---------- dialogue ----------

  /**
   * A subtitle line. With `voice` ("a1/lani_01") it plays public/voice/a1/lani_01.ogg (or .mp3) and the line lasts
   * as long as the recording; without one (or until it's recorded) the line is timed from its length.
   * Enter skips to the next line.
   */
  async say(who: string, text: string, o: { voice?: string; hold?: number; radio?: boolean } = {}): Promise<void> {
    if (this.skipping) return;
    const g = this.gen;
    this.subWho.textContent = who;
    this.subWho.style.display = who ? "block" : "none";
    this.subText.textContent = o.radio ? `“${text}”` : text;
    css(this.subText, { fontStyle: who ? (o.radio ? "italic" : "normal") : "italic", opacity: who ? "1" : ".92" });
    this.sub.style.display = "block";
    if (o.radio) this.audio.sfx("radio");
    // A recording gets a moment to load (preload() makes it instant); after that the line runs on subtitles alone.
    let late = false;
    const playing = o.voice ? this.audio.playVoice(o.voice, o.radio) : Promise.resolve(null);
    void playing.then((h) => late && h?.stop());
    const v = await Promise.race([playing, new Promise<null>((r) => setTimeout(() => r(null), 400))]);
    late = !v;
    if (g !== this.gen) return new Promise(() => {});
    const words = text.split(/\s+/).length;
    const secs = o.hold ?? (v ? v.duration + 0.35 : Math.max(1.8, words / 2.6 + 0.9));
    let done!: () => void;
    const skipped = new Promise<void>((r) => (done = r));
    this.advanceLine = () => done();
    await Promise.race([this.wait(secs), skipped]);
    v?.stop();
    this.advanceLine = null;
    if (g !== this.gen) return new Promise(() => {});
    this.sub.style.display = "none";
    await this.wait(0.12);
  }

  /** Starts loading recorded lines before the scene needs them ("a1/m1_01", ...). */
  preload(...keys: string[]): void {
    this.audio.preload(keys);
  }

  /** Narration (voice-over): an italic subtitle with no speaker name. */
  narrate(text: string, o: { voice?: string; hold?: number } = {}): Promise<void> {
    return this.say("", text, o);
  }

  /** Several lines in a row. */
  async lines(list: Line[]): Promise<void> {
    for (const l of list) await this.say(l.who, l.text, { voice: l.voice });
  }

  // ---------- sound ----------

  /** A sound effect: a built-in one (radio, beep, door, impact, explosion, whoosh, alarm, static, sting) or public/sfx/<name>.ogg. */
  sfx(name: string, volume = 1): void {
    if (!this.skipping) this.audio.sfx(name, volume);
  }

  /** Music mood: calm, tense, sad, action or silent. */
  music(mood: Mood): void {
    this.audio.setMood(mood);
  }

  // ---------- actors ----------

  /** Makes a character walk (or run) to a point; resolves on arrival. */
  async walk(actor: Walker, to: Target, run = false): Promise<void> {
    const p = resolve(to);
    this.walkers.add(actor);
    const going = actor.walkTo(p.x, p.z, run);
    if (this.skipping) actor.finishMove();
    await this.guard(going);
    this.walkers.delete(actor);
  }

  /**
   * Drives a car (not the player's) along a list of points at `kmh`, steering by itself, and resolves when it
   * stops at the last one. `roadPath()` in paths.ts makes a list of points that follows a real road.
   */
  drive(car: Vehicle, path: Target[], kmh = 50): Promise<void> {
    const pts = path.map((p) => resolve(p).clone());
    for (const p of pts) this.statics.add(p);
    let i = 0;
    let finish!: () => void;
    const done = new Promise<void>((r) => (finish = r));
    const stop = () => {
      this.vehicles.autopilot.delete(car);
      this.drivers.delete(car);
      finish();
    };
    const jump = () => {
      const last = pts[pts.length - 1]!, prev = pts[pts.length - 2] ?? car.pos;
      car.respawnAt(last.x, heightAt(last.x, last.z) + 0.6, last.z, Math.atan2(last.x - prev.x, last.z - prev.z));
      stop();
    };
    this.drivers.set(car, { finish: jump });
    const want = kmh / 3.6;
    const ai = (): DriveInput => {
      const p = car.pos;
      while (i < pts.length - 1 && Math.hypot(pts[i]!.x - p.x, pts[i]!.z - p.z) < 7) i++;
      const goal = pts[i]!;
      const dx = goal.x - p.x, dz = goal.z - p.z;
      const dist = Math.hypot(dx, dz);
      // Distance left along the path, so it slows down smoothly for the last point.
      let left = dist;
      for (let k = i; k < pts.length - 1; k++) left += Math.hypot(pts[k + 1]!.x - pts[k]!.x, pts[k + 1]!.z - pts[k]!.z);
      if (i === pts.length - 1 && dist < 2.5) {
        if (Math.abs(car.speed) < 0.6) queueMicrotask(stop);
        return { throttle: 0, brake: 1, steer: 0, handbrake: true };
      }
      const f = car.forward();
      const fx = f.x, fz = f.z;
      const ang = Math.atan2(dx * fz - dz * fx, dx * fx + dz * fz); // > 0: goal is to the right
      const target = Math.min(want, 2 + left * 0.45) * (Math.abs(ang) > 0.6 ? 0.55 : 1);
      const err = target - car.speed;
      return { throttle: err > 0 ? Math.min(1, err * 0.35) : 0, brake: err < -1.5 ? Math.min(1, -err * 0.15) : 0, steer: Math.max(-1, Math.min(1, ang * 2.2)), handbrake: false, analog: true };
    };
    this.vehicles.autopilot.set(car, ai);
    if (this.skipping) jump();
    return this.guard(done);
  }

  // ---------- frame ----------

  /** Once per frame, after the game has updated (real, unscaled frame time). */
  update(dt: number): void {
    this.time += dt;
    // timers and tweens
    if (this.timers.length) {
      const due = this.timers.filter((t) => t.at <= this.time);
      this.timers = this.timers.filter((t) => t.at > this.time);
      for (const t of due) t.resolve();
    }
    if (this.tweens.length) {
      const keep: Tween[] = [];
      for (const t of this.tweens) {
        const k = (this.time - t.t0) / t.dur;
        t.fn(Math.min(1, k));
        if (k >= 1) t.resolve();
        else keep.push(t);
      }
      this.tweens = keep;
    }
    if (!this.active) return;
    if (this.enterDown >= 0 && this.time - this.enterDown > 0.8) {
      this.enterDown = -1;
      this.skip();
    }
    if (!this.rig) return;
    // camera pose: the current rig, blended from the previous one
    const A = this.poseA;
    this.rig.pose(this.time - this.rigT0, A);
    if (this.from) {
      const u = (this.time - this.blendT0) / this.blendDur;
      if (u >= 1) this.from = null;
      else {
        const B = this.poseB;
        this.from.rig.pose(this.time - this.from.t0, B);
        const k = ease(this.blendEase, u);
        Vector3.LerpToRef(B.pos, A.pos, k, A.pos);
        Vector3.LerpToRef(B.look, A.look, k, A.look);
        A.fov = B.fov + (A.fov - B.fov) * k;
      }
    }
    // hand-held sway and shake
    const amp = this.handheldAmp + (this.time < this.shakeUntil ? this.shakeAmp * ((this.shakeUntil - this.time) / 0.6) : 0);
    if (amp > 0) {
      const t = this.time;
      const n = (a: number, b: number) => Math.sin(t * a) * 0.6 + Math.sin(t * b + 1.3) * 0.4;
      const hard = this.time < this.shakeUntil ? 9 : 1;
      A.look.x += n(1.3 * hard, 2.9 * hard) * amp * 0.25;
      A.look.y += n(1.7 * hard, 3.3 * hard) * amp * 0.2;
      A.pos.y += n(1.1 * hard, 2.3 * hard) * amp * 0.1;
    }
    // never under the ground
    const ground = heightAt(A.pos.x, A.pos.z) + 0.35;
    if (A.pos.y < ground) A.pos.y = ground;
    if (Vector3.DistanceSquared(A.pos, A.look) < 1e-4) A.look.z += 0.01;
    const c = this.cam;
    c.inertialAlphaOffset = c.inertialBetaOffset = c.inertialRadiusOffset = 0;
    c.setTarget(A.look.clone());
    c.setPosition(A.pos);
    c.fov = Math.max(5, Math.min(110, A.fov * this.fovScale)) * (Math.PI / 180);
  }

  private hideHud(): void {
    this.hidden = [];
    for (const el of Array.from(document.body.children) as HTMLElement[]) {
      if (el === this.canvas || el.contains(this.canvas) || el.dataset.cine || el.tagName === "SCRIPT") continue;
      this.hidden.push({ el, v: el.style.visibility });
      el.style.visibility = "hidden";
    }
  }

  private showHud(): void {
    for (const h of this.hidden) h.el.style.visibility = h.v;
    this.hidden = [];
  }
}
