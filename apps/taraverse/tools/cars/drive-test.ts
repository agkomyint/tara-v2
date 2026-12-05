/**
 * Headless handling test: drives cars on a flat plane and prints what they do.
 *   bun run drive-test            (a car from each class)
 *   bun run drive-test huracan mx5
 *   bun run drive-test huracan --set grip=3 --set brake=1.2   (try handling values without editing files)
 *   bun run drive-test --realistic                            (Realistic assists)
 * Measures 0-100 km/h, top speed, 100-0 braking distance, cornering grip and a handbrake turn.
 */
import { NullEngine, Scene } from "@babylonjs/core";
import { RAPIER, createPhysics } from "../../src/game/physics";
import type { CarMeta } from "../../src/game/vehicles/catalog";
import { ARCADE, REALISTIC, Vehicle, type Assists, type DriveInput } from "../../src/game/vehicles/vehicle";

const DT = 1 / 120;
const GROUND = 30; // above the sea, so no buoyancy
const list: CarMeta[] = await Bun.file(new URL("../../public/cars/index.json", import.meta.url)).json();
const args = process.argv.slice(2);
const sets: Record<string, number> = {};
args.forEach((a, i) => {
  if (a === "--set") {
    const [k, v] = args[i + 1]!.split("=");
    sets[k!] = Number(v);
  }
});
const want = args.filter((a, i) => !a.startsWith("-") && args[i - 1] !== "--set");
const assists: Assists = process.argv.includes("--realistic") ? REALISTIC : ARCADE;
const pick = want.length ? list.filter((c) => want.includes(c.id)) : ["huracan", "bmwm4", "camaro", "golfr", "crx", "rangerover", "formula"].map((id) => list.find((c) => c.id === id)!).filter(Boolean);

const engine = new NullEngine();
const scene = new Scene(engine);
const world = await createPhysics();
world.timestep = DT;
world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 1, 5000).setTranslation(0, GROUND - 1, 0).setFriction(1));

type Sim = { car: Vehicle; t: number };
function run(s: Sim, seconds: number, input: DriveInput | null, until?: () => boolean): void {
  for (let i = 0; i < seconds / DT; i++) {
    s.car.step(DT, input, s.t, assists);
    world.step();
    s.t += DT;
    if (until?.()) return;
  }
}
const kmh = (c: Vehicle) => c.speed * 3.6;
const IN = (o: Partial<DriveInput> = {}): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...o });
const fresh = (meta: CarMeta): Sim => {
  const car = new Vehicle(scene, world, { ...meta, handling: { ...meta.handling, ...sets } }, 0, GROUND + 0.4, 0, 0);
  const s = { car, t: 0 };
  run(s, 1.5, null); // settle on the springs
  return s;
};
const fmt = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : "—").padStart(6);

console.log(`assists: ${assists.name}`);
console.log("car          class       0-100s   top km/h  100-0 m  lat g   spin?  hb yaw°  ride mm");
for (const meta of pick) {
  // ride height after settling
  let s = fresh(meta);
  const ride = (s.car.pos.y - GROUND) * 1000;

  // 0-100 and top speed
  const t0 = s.t;
  run(s, 30, IN({ throttle: 1 }), () => kmh(s.car) >= 100);
  const zeroTo100 = kmh(s.car) >= 100 ? s.t - t0 : NaN;
  let top = 0;
  for (let i = 0; i < 90; i++) {
    run(s, 1, IN({ throttle: 1 }));
    if (kmh(s.car) < top + 0.05) break;
    top = Math.max(top, kmh(s.car));
  }
  top = Math.max(top, kmh(s.car));
  s.car.dispose();

  // 100-0 braking
  s = fresh(meta);
  run(s, 30, IN({ throttle: 1 }), () => kmh(s.car) >= 100);
  const p0 = s.car.pos.clone();
  run(s, 15, IN({ brake: 1 }), () => s.car.speed < 0.3);
  const brakeDist = Math.hypot(s.car.pos.x - p0.x, s.car.pos.z - p0.z);
  s.car.dispose();

  // steady cornering at 70 km/h: half lock, light throttle to hold speed; lateral g from v·yawRate
  s = fresh(meta);
  run(s, 30, IN({ throttle: 1 }), () => kmh(s.car) >= 70);
  let lat = 0;
  let spun = false;
  for (let i = 0; i < 4 / DT; i++) {
    const thr = kmh(s.car) < 70 ? 0.6 : 0;
    run(s, DT, IN({ throttle: thr, steer: 0.6 }));
    const w = s.car.body.angvel().y;
    if (i > 2 / DT) lat = Math.max(lat, Math.abs(s.car.speed * w) / 9.81);
    const v = s.car.velocity();
    const f = s.car.forward();
    const slip = Math.acos(Math.max(-1, Math.min(1, (v.x * f.x + v.z * f.z) / Math.max(0.1, Math.hypot(v.x, v.z)))));
    if (slip > 0.6) spun = true;
  }
  s.car.dispose();

  // handbrake turn from 70 km/h: steer + handbrake for 0.8 s, then release; heading change
  s = fresh(meta);
  run(s, 30, IN({ throttle: 1 }), () => kmh(s.car) >= 70);
  const y0 = s.car.yaw;
  run(s, 0.8, IN({ steer: 1, handbrake: true }));
  run(s, 1.2, IN({ steer: 0.3 }));
  let hb = ((s.car.yaw - y0) * 180) / Math.PI;
  hb = ((hb + 540) % 360) - 180;
  s.car.dispose();

  console.log(`${meta.id.padEnd(12)} ${meta.class.padEnd(10)} ${fmt(zeroTo100, 2)}   ${fmt(top, 0)}   ${fmt(brakeDist)}  ${fmt(lat, 2)}   ${spun ? "SPIN" : "  ok"}  ${fmt(Math.abs(hb), 0)}  ${fmt(ride, 0)}`);
}
engine.dispose();
