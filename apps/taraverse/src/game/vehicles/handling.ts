import type { CarMeta } from "./catalog";

/**
 * Everything that decides how a car drives, in the spirit of GTA's handling file.
 * Each car class has defaults; any field can be overridden per car in assets/cars/<id>/car.json → "handling".
 */
export type Handling = {
  mass: number; // kg
  drive: "rwd" | "fwd" | "awd";
  awdFront: number; // awd only: front share of the torque
  force: number; // N at the wheels in first gear at peak torque
  topSpeed: number; // m/s, reached in top gear (drag is balanced to it)
  grip: number; // peak tyre grip
  gripSlide: number; // share of the grip left once a tyre slides (lower = easier, longer drifts)
  rearGrip: number; // rear grip multiplier: below 1 oversteers, above 1 understeers
  brake: number; // deceleration (g) at full brake pedal
  brakeBias: number; // front share of the brake force
  handbrakeGrip: number; // rear grip multiplier while the handbrake is held
  steerLock: number; // front wheel angle (rad) at a standstill; narrows with speed
  comHeight: number; // centre of mass above the ground (m): lower = less body roll, harder to flip
  comFront: number; // centre of mass shift towards the front (m)
  stiffness: number; // suspension spring per kg (Rapier units); ride frequency ≈ √(4·stiffness)/2π
  damping: number; // share of critical damping (0.3 floaty … 0.8 stiff)
  travel: number; // max suspension travel (m)
  antiRoll: number; // anti-roll bars: N per kg per metre of left/right compression difference
  downforce: number; // N per (m/s)² pressing the car down at speed
};

export type Engine = {
  idleRpm: number;
  redline: number;
  gears: number;
};

type Class = "super" | "sport" | "muscle" | "compact" | "sedan" | "suv" | "open-wheel";

const BASE: Omit<Handling, "mass" | "drive" | "force" | "topSpeed" | "grip"> = {
  awdFront: 0.4,
  gripSlide: 0.78,
  rearGrip: 1,
  brake: 1.05,
  brakeBias: 0.62,
  handbrakeGrip: 0.45,
  steerLock: 0.6,
  comHeight: 0.42,
  comFront: 0.05,
  stiffness: 30,
  damping: 0.5,
  travel: 0.25,
  antiRoll: 40,
  downforce: 0.3,
};

const CLASS: Record<Class, Partial<Handling>> = {
  super: { gripSlide: 0.8, brake: 1.3, comHeight: 0.36, stiffness: 42, damping: 0.6, travel: 0.18, antiRoll: 60, downforce: 1.2, steerLock: 0.55 },
  sport: { gripSlide: 0.78, brake: 1.18, comHeight: 0.4, stiffness: 36, damping: 0.55, travel: 0.2, antiRoll: 50, downforce: 0.6 },
  muscle: { gripSlide: 0.7, rearGrip: 0.94, brake: 1.0, comHeight: 0.45, stiffness: 28, damping: 0.45, travel: 0.25, antiRoll: 32, downforce: 0.3, handbrakeGrip: 0.4 },
  compact: { gripSlide: 0.8, rearGrip: 1.04, brake: 1.0, comHeight: 0.45, stiffness: 32, damping: 0.5, antiRoll: 42, downforce: 0.2, steerLock: 0.65 },
  sedan: { gripSlide: 0.78, rearGrip: 1.02, brake: 1.0, comHeight: 0.46, stiffness: 28, damping: 0.48, antiRoll: 38, downforce: 0.2 },
  suv: { gripSlide: 0.8, rearGrip: 1.05, brake: 0.9, comHeight: 0.62, stiffness: 22, damping: 0.42, travel: 0.32, antiRoll: 55, downforce: 0.1, steerLock: 0.62 },
  "open-wheel": { gripSlide: 0.82, brake: 1.6, comHeight: 0.28, stiffness: 60, damping: 0.7, travel: 0.1, antiRoll: 80, downforce: 3.2, steerLock: 0.45 },
};

/** The car's full handling: base ← class ← car.json. */
export function handlingOf(meta: CarMeta): Handling {
  const cls = CLASS[meta.class as Class] ?? {};
  const fallback: Partial<Handling> = { mass: 1400, drive: "rwd", force: 11000, topSpeed: 62, grip: 1.25 };
  return { ...BASE, ...fallback, ...cls, ...meta.handling } as Handling;
}

export function engineOf(meta: CarMeta): Engine {
  const e = meta.engine as Partial<Engine>;
  return { idleRpm: e.idleRpm ?? 900, redline: e.redline ?? 6800, gears: Math.max(3, Math.min(8, e.gears ?? 6)) };
}

/** Torque at a share of the redline: builds to a peak around 70% and tails off towards the limiter. */
export function torqueCurve(x: number): number {
  if (x <= 0.72) return 0.62 + 0.38 * Math.sin((Math.max(0, x) / 0.72) * (Math.PI / 2));
  return 1 - (x - 0.72) * 0.55;
}

export type DriveOutput = {
  force: number; // N along the car's forward axis, all driven wheels together (negative in reverse)
  brake: number; // brake pedal 0..1 actually applied
  coast: boolean; // no pedal: light engine braking
  rpm: number;
  gear: number; // -1 reverse, 1..n
  limiter: boolean;
};

const SHIFT_TIME = 0.18;
const REVERSE_TOP = 14; // m/s

/**
 * Engine and automatic gearbox. Holding brake at a standstill selects reverse (and then brake drives
 * backwards); throttle at a standstill selects first again, like GTA.
 */
export class Drivetrain {
  gear = 1;
  rpm: number;
  private shift = 0;
  private toReverse = 0;
  /** Speed at the redline in each gear (index 1..n). */
  readonly gearTop: number[] = [];

  constructor(private h: Handling, readonly engine: Engine) {
    this.rpm = engine.idleRpm;
    const top = h.topSpeed * 1.04;
    for (let g = 1; g <= engine.gears; g++) this.gearTop[g] = top * Math.pow(g / engine.gears, 0.85);
  }

  /** Drive force the top gear makes at top speed: used to balance the aero drag. */
  topGearForce(): number {
    const n = this.engine.gears;
    return this.h.force * (this.gearTop[1]! / this.gearTop[n]!) * torqueCurve(this.h.topSpeed / this.gearTop[n]!);
  }

  /**
   * @param speed   ground speed along the car's forward axis (m/s, signed)
   * @param wheel   surface speed of the driven wheels (m/s, signed): spins up when the tyres break loose
   */
  update(dt: number, throttle: number, brakeIn: number, speed: number, wheel: number): DriveOutput {
    const { idleRpm, redline, gears } = this.engine;
    // reverse / forward selection
    if (this.gear > 0) {
      this.toReverse = speed < 0.8 && brakeIn > 0.1 && throttle < 0.05 ? this.toReverse + dt : 0;
      if (this.toReverse > 0.25) {
        this.gear = -1;
        this.toReverse = 0;
      }
    } else if (speed > -0.8 && throttle > 0.1 && brakeIn < 0.05) this.gear = 1;

    const reverse = this.gear < 0;
    const pedal = reverse ? brakeIn : throttle;
    const brake = reverse ? throttle : brakeIn;
    const top = reverse ? REVERSE_TOP : this.gearTop[this.gear]!;
    // engine speed follows the wheels; with the clutch slipping at a standstill it rises with throttle
    let rpm = (Math.abs(wheel) / top) * redline;
    rpm = Math.max(rpm, idleRpm + pedal * (redline * 0.5 - idleRpm) * Math.max(0, 1 - Math.abs(speed) / 6));
    rpm = Math.max(idleRpm, rpm);
    const limiter = rpm >= redline;
    this.rpm += (Math.min(rpm, redline) - this.rpm) * Math.min(1, dt * 20);

    // automatic gearbox
    if (this.shift > 0) this.shift -= dt;
    else if (!reverse) {
      const x = rpm / redline;
      if (x > 0.94 && this.gear < gears && pedal > 0.05) this.up();
      else if (this.gear > 1) {
        const lower = (Math.abs(wheel) / this.gearTop[this.gear - 1]!) * redline;
        // after an upshift the revs land around 52%+ of the redline, so these stay below that (no hunting)
        if (x < (pedal > 0.5 ? 0.45 : 0.3) && lower < redline * 0.85) this.down();
      }
    }

    let force = 0;
    if (pedal > 0 && this.shift <= 0 && !limiter && brake < 0.05) {
      const ratio = reverse ? 0.6 * (this.gearTop[1]! / REVERSE_TOP) : this.gearTop[1]! / top;
      force = pedal * this.h.force * ratio * torqueCurve(rpm / redline) * (reverse ? -1 : 1);
    }
    return { force, brake, coast: pedal === 0 && brake === 0, rpm: this.rpm, gear: this.gear, limiter };
  }

  private up(): void {
    this.gear++;
    this.shift = SHIFT_TIME;
  }

  private down(): void {
    this.gear--;
    this.shift = SHIFT_TIME * 0.7;
  }
}
