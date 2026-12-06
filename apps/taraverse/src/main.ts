import {
  Color3,
  Color4,
  Engine,
  PointerEventTypes,
  Scene,
  Vector3,
} from "@babylonjs/core";
import { GAME_NAME } from "./config";
import { finish, frame, progress, step } from "./loader";
import { modelLoads } from "./game/vehicles/models";
import { VehicleManager } from "./game/vehicles/manager";
import { ARCADE, REALISTIC, type Vehicle } from "./game/vehicles/vehicle";
import { ChaseCamera } from "./game/vehicles/chase-camera";
import { Speedo } from "./game/vehicles/speedo";
import { Campaign } from "./game/campaign";
import { Director } from "./game/cinema/director";
import { PhotoMode } from "./game/cinema/photo";
import { Studio } from "./game/cinema/studio";
import { MISSIONS } from "./game/missions";
import { Story } from "./game/story";
import { GameAudio } from "./game/audio";
import { Input } from "./game/input";
import { Minimap } from "./game/minimap";
import { createPhysics } from "./game/physics";
import { Player } from "./game/player";
import { Props } from "./game/props";
import { rebase } from "./game/origin";
import { placeXZ } from "./game/places";
import { DistantTerrain } from "./game/terrain-lod";
import { setupGraphics } from "./game/graphics";
import { GameMenu } from "./game/menu";
import { Sky } from "./game/sky";
import { heightAt, loadIsland, mapAreaReady, meta, nearestRoad, origin, pruneTiles, requestTiles, toLatLon, type RoadHit } from "./game/terrain";
import { Water } from "./game/water";
import { ocean, setOcean, waterHeight } from "./game/waves";
import { CHUNK, World } from "./game/world";
import { Bodies } from "./sim/bodies";
import { ModelBrains } from "./sim/brains";
import { townSpecs } from "./sim/towns";
import { LifeUI } from "./sim/ui";
import { Sim, type Person } from "./sim/world";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const hud = document.getElementById("hud") as HTMLDivElement;

const engine = new Engine(canvas, true, { adaptToDeviceRatio: true });
const scene = new Scene(engine);
const FOG: [number, number] = [500, 60000]; // km-scale haze: the volcanoes stay visible across the island
scene.fogMode = Scene.FOGMODE_LINEAR;
scene.fogStart = FOG[0];
scene.fogEnd = FOG[1];

await step(0.05, "Booting physics core");
const physics = await createPhysics();
// The island: map description, overview heights and roads, then the height tiles around the spawn.
await step(0.08, "Loading the Big Island");
await loadIsland((f) => progress(0.08 + 0.06 * f, "Loading the Big Island"));
const MAJOR = (r: { c: string }) => /^(trunk|primary|secondary)/.test(r.c);
// The living world: loaded from this browser, or made new. The soul wakes in a body (a random youth the first time).
await step(0.09, "Waking the island's people");
const sim = Sim.load() ?? Sim.create(townSpecs(7), 7);
const brains = new ModelBrains();
sim.planner = brains;
if (!sim.me?.alive) sim.reborn();
sim.me!.doing = "home";
const me0 = sim.me!;
// Spawn on the road by the body's home. The local origin starts there (whole chunks, so chunk keys stay integers).
const hilo = placeXZ("hilo");
const spawnRoad: RoadHit = nearestRoad(me0.home.x, me0.home.z, 600) ?? nearestRoad(hilo.x, hilo.z, 3000, MAJOR) ?? { x: hilo.x, z: hilo.z, dx: 1, dz: 0, d: 0, half: 4, road: { c: "road", p: [] } as never };
origin.x = Math.round(spawnRoad.x / CHUNK) * CHUNK;
origin.z = Math.round(spawnRoad.z / CHUNK) * CHUNK;
/** Waits (showing progress) until the height tiles around a map point have streamed in. */
async function tilesAround(mx: number, mz: number, r: number, label?: string): Promise<void> {
  requestTiles(mx, mz, r);
  for (let i = 0; i < 600 && !mapAreaReady(mx - r, mz - r, mx + r, mz + r); i++) {
    if (label) progress(0.14, label);
    await frame();
  }
}
await tilesAround(spawnRoad.x, spawnRoad.z, 2300, "Streaming height tiles");
await step(0.14, "Building scene graph");
const input = new Input();
let clock = 0;

const world = new World(scene, physics);
const distant = new DistantTerrain(scene);
const water = new Water(scene, [0.72, 0.82, 0.92], FOG);
// #time=14 (any hour) starts at another time of day.
const startHour = Number(location.hash.match(/time=([0-9.]+)/)?.[1] ?? 10);
const sky = new Sky(scene, water, startHour);
const skyDome = scene.getMeshByName("sky");
const horizon = sky.horizon;
scene.fogColor = horizon;
scene.clearColor = new Color4(horizon.r, horizon.g, horizon.b, 1);

// With missions written, the game opens on the story (where the player left off); #free (or no missions) spawns in the city.
const free = location.hash.includes("free") || MISSIONS.length === 0;
const local = (mx: number, mz: number) => ({ x: mx - origin.x, z: mz - origin.z });
const sp = local(spawnRoad.x, spawnRoad.z);
// Stand on the roadside, beside the car.
const spawn = new Vector3(sp.x + spawnRoad.dz * 4, 0, sp.z - spawnRoad.dx * 4);
spawn.y = heightAt(spawn.x, spawn.z) + 1.2;
const player = new Player(scene, canvas, input, physics, spawn, () => clock);
scene.activeCamera = player.camera;
const BASE_FOG: [number, number] = [FOG[0], FOG[1]];
const gfx = setupGraphics(scene, engine, player.camera, sky, (mult) => {
  FOG[0] = BASE_FOG[0] * mult;
  FOG[1] = BASE_FOG[1] * mult;
  water.setFogRange(FOG[0], FOG[1]);
});

await step(0.22, "Spawning props");
const props = new Props(scene, physics);

// Cars stream in around the player like the world's chunks. One is parked beside the spawn; E enters / leaves.
await step(0.28, "Reading vehicle registry");
const vehicles = new VehicleManager(scene, physics, world);
await vehicles.load();
const roadYaw = (h: RoadHit) => Math.atan2(h.dx, h.dz);
/** Car spawn in map coordinates (respawn point if the car is lost). */
const CAR_SPAWN = { id: "huracan", x: spawnRoad.x, z: spawnRoad.z, yaw: roadYaw(spawnRoad) };
const placeCar = (id: string, mx: number, mz: number, yaw: number, paint?: Color3) => {
  const p = local(mx, mz);
  return vehicles.place(id, p.x, heightAt(p.x, p.z) + 0.4, p.z, yaw, paint, player.pos);
};
let car: Vehicle = placeCar(CAR_SPAWN.id, CAR_SPAWN.x, CAR_SPAWN.z, CAR_SPAWN.yaw)!;
const PARK_PAINTS = ["#d8d8d4", "#101114", "#1d4fa8", "#e0b000", "#2f6b3a", "#9a9ea6", "#e2541d", "#5a1a6e", "#0f7f86", "#b01622", "#f2f2ee", "#33363c"];
/**
 * Parking spots (map coordinates) along the road nearest a point: both shoulders, every 7 m, walking along
 * the road. Off road it falls back to two rows in the given direction.
 */
function parkingSpots(mx: number, mz: number, n: number, fallbackYaw = 0): { x: number; z: number; yaw: number }[] {
  const spots: { x: number; z: number; yaw: number }[] = [];
  let at = nearestRoad(mx, mz, 150);
  let dir = at ? { x: at.dx, z: at.dz } : { x: Math.sin(fallbackYaw), z: Math.cos(fallbackYaw) };
  let px = at ? at.x : mx + dir.x * 8, pz = at ? at.z : mz + dir.z * 8;
  for (let k = 0; spots.length < n; k++) {
    if (k > 0) {
      const nx = px + dir.x * 7, nz = pz + dir.z * 7;
      const next = at ? nearestRoad(nx, nz, 25, (r) => r === at!.road) ?? nearestRoad(nx, nz, 25) : undefined;
      if (next) {
        const s = next.dx * dir.x + next.dz * dir.z < 0 ? -1 : 1; // keep walking the same way
        dir = { x: next.dx * s, z: next.dz * s };
        at = next;
        px = next.x;
        pz = next.z;
      } else {
        px = nx;
        pz = nz;
      }
    }
    const side = at ? Math.max(2.2, at.half + 0.6) : 3;
    const yaw = Math.atan2(dir.x, dir.z);
    spots.push({ x: px - dir.z * side, z: pz + dir.x * side, yaw });
    if (spots.length < n) spots.push({ x: px + dir.z * side, z: pz - dir.x * side, yaw });
  }
  return spots;
}
// Every other car parks on both shoulders of the spawn road. B brings them all to wherever you are.
{
  const rest = vehicles.cars.filter((c) => c.id !== CAR_SPAWN.id).sort((a, b) => a.name.localeCompare(b.name));
  const ahead = { x: spawnRoad.x + spawnRoad.dx * 9, z: spawnRoad.z + spawnRoad.dz * 9 };
  const spots = parkingSpots(ahead.x, ahead.z, rest.length);
  rest.forEach((c, i) => placeCar(c.id, spots[i]!.x, spots[i]!.z, spots[i]!.yaw, Color3.FromHexString(PARK_PAINTS[i % PARK_PAINTS.length]!)));
}
/** Puts the car you last drove on the nearest road beside you (after travelling, or when it is lost). */
function bringMyCar(): void {
  const p = player.pos;
  const [s] = parkingSpots(p.x + origin.x, p.z + origin.z, 1, player.mesh.rotation.y);
  const l = local(s!.x, s!.z);
  car = vehicles.move(car.meta.id, l.x, heightAt(l.x, l.z) + 0.6, l.z, s!.yaw) ?? car;
}
/** Lines every car up on the nearest road beside the player. */
function bringCarsHere(): void {
  const p = player.pos;
  const yaw = driving ? car.yaw : player.mesh.rotation.y;
  const start = driving ? { x: p.x + Math.sin(yaw) * 12, z: p.z + Math.cos(yaw) * 12 } : p;
  const spots = parkingSpots(start.x + origin.x, start.z + origin.z, vehicles.count, yaw);
  vehicles.gather((i) => {
    const s = local(spots[i]!.x, spots[i]!.z);
    return { x: s.x, y: heightAt(s.x, s.z) + 0.6, z: s.z, yaw: spots[i]!.yaw };
  });
}
window.addEventListener("keydown", (e) => {
  if (e.code === "KeyB" && !e.repeat && !busy()) bringCarsHere();
});
let driving = false;
const chase = new ChaseCamera(player.camera, physics, canvas);
/** Never let the orbit camera dip below the terrain: tilt it upward (then pull it in) until it clears the ground. */
function keepCameraAboveGround(): void {
  const c = player.camera;
  for (let i = 0; i < 40; i++) {
    const sb = Math.sin(c.beta);
    const x = c.target.x + c.radius * Math.cos(c.alpha) * sb;
    const z = c.target.z + c.radius * Math.sin(c.alpha) * sb;
    const y = c.target.y + c.radius * Math.cos(c.beta);
    if (y > heightAt(x, z) + 0.8 || c.beta <= c.lowerBetaLimit! + 0.01) {
      if (y > heightAt(x, z) + 0.8) return;
      c.radius = Math.max(c.lowerRadiusLimit!, c.radius * 0.93);
      continue;
    }
    c.beta = Math.max(c.lowerBetaLimit!, c.beta - 0.04);
  }
}
window.addEventListener("keydown", (e) => {
  if (e.code !== "KeyV" || e.repeat || busy()) return;
  if (driving) chase.cycle();
  else life.toast(`View: ${{ near: "close", far: "wide", shoulder: "over the shoulder", first: "through your eyes" }[player.cycleView()]}`);
});
window.addEventListener("keydown", (e) => {
  if (e.code !== "KeyG" || e.repeat || driving || busy()) return;
  void travelTo(CAR_SPAWN.x + spawnRoad.dz * 4, CAR_SPAWN.z - spawnRoad.dx * 4);
});
window.addEventListener("keydown", (e) => {
  if (e.code !== "KeyE" || e.repeat || busy()) return;
  if (!driving) {
    const near = vehicles.nearest(player.pos, 5);
    if (near) {
      car = near;
      vehicles.driven = car;
      driving = true;
      player.setDriving(true);
      chase.attach(car);
    }
  } else leaveCar();
});
function leaveCar(): void {
  const f = car.forward();
  const side = new Vector3(f.z, 0, -f.x).scale(-2.4);
  const out = car.pos.add(side);
  out.y = heightAt(out.x, out.z) + 1.2;
  driving = false;
  vehicles.driven = undefined;
  player.setDriving(false);
  chase.detach();
  player.teleport(out);
}

const story = new Story(scene, input);
player.character.root.scaling.setAll(1.45);
const bodies = new Bodies(scene, sim);
const life = new LifeUI(sim, brains, {
  travelTo: (mx, mz) => void travelTo(mx, mz),
  possessed: (p) => takeBody(p),
});
/** The soul moved into `p`: stand where their body stood (or travel to them). */
function takeBody(p: Person): void {
  if (driving) leaveCar();
  const at = bodies.bodyPos(p.id);
  if (at) player.teleport(new Vector3(at.x, heightAt(at.x, at.z) + 1.2, at.z));
  else void travelTo(p.at.x, p.at.z);
  life.toast(`You are ${sim.name(p)} now.`);
}
sim.onPlayerDeath = (dead, next) => {
  if (driving) leaveCar();
  player.frozen = true;
  life.death(dead, next, () => {
    player.frozen = false;
    void travelTo(next.home.x, next.home.z);
  });
};
/** The market the player stands at, if any. */
function marketHere() {
  const mx = player.pos.x + origin.x, mz = player.pos.z + origin.z;
  return sim.towns.find((t) => Math.hypot(t.market.x - mx, t.market.z - mz) < 18);
}
const sleeping = () => sim.me?.doing === "sleep";
function setSleep(on: boolean): void {
  const me = sim.me;
  if (!me || (on && driving)) return;
  me.doing = on ? "sleep" : "home";
  player.frozen = on;
  life.toast(on ? "You sleep. Time runs fast until you wake (Z)." : "You wake up.");
}
window.addEventListener("keydown", (e) => {
  if (e.repeat || busy() || travelling) return;
  const me = sim.me;
  if (!me) return;
  if (e.code === "KeyJ") life.toggleDash();
  if (e.code === "Escape") life.closeCard();
  if (e.code === "KeyZ") setSleep(!sleeping());
  if (e.code === "KeyR" && !sleeping()) life.toast(sim.eat(me) ? "You eat a meal." : "You have no food. Buy some at a market, or ask family.");
  if (e.code === "KeyF" && !driving) {
    const p = bodies.nearest(player.pos, 4);
    const m = marketHere();
    if (p) life.showPerson(p);
    else if (m) life.showMarket(m);
    else life.showPerson(me);
  }
});
// Click a body to see who they are (and play as them).
scene.onPointerObservable.add((info) => {
  if (info.type !== PointerEventTypes.POINTERTAP || busy()) return;
  const p = bodies.personOf(info.pickInfo?.pickedMesh ?? null);
  if (p) life.showPerson(p);
});
setInterval(() => sim.save(), 15000);
window.addEventListener("beforeunload", () => sim.save());
const minimap = new Minimap(() => (driving ? car.yaw : player.mesh.rotation.y), (mx, mz) => void travelTo(mx, mz));

/** Re-centres the scene on the player once they are far from the origin (see origin.ts). */
const REBASE_AT = 768;
function recentre(): void {
  const p = player.pos;
  if (Math.abs(p.x) < REBASE_AT && Math.abs(p.z) < REBASE_AT) return;
  rebase(scene, physics, Math.round(p.x / CHUNK) * CHUNK, Math.round(p.z / CHUNK) * CHUNK);
  water.refreshField();
}

let travelling = false;
/** Fast travel to a map point: leave the car, move the origin there, stream the ground, then stand on it. */
async function travelTo(mx: number, mz: number): Promise<void> {
  if (travelling || busy()) return;
  travelling = true;
  if (driving) leaveCar();
  player.frozen = true;
  rebase(scene, physics, Math.round((mx - origin.x) / CHUNK) * CHUNK, Math.round((mz - origin.z) / CHUNK) * CHUNK);
  const p = local(mx, mz);
  player.teleport(new Vector3(p.x, 3000, p.z));
  await tilesAround(mx, mz, 600);
  water.refreshField();
  for (let i = 0; i < 600 && !world.groundReady(p.x, p.z); i++) await frame();
  player.teleport(new Vector3(p.x, Math.max(heightAt(p.x, p.z), 0) + 1.5, p.z));
  player.setSpawn(player.pos);
  bringMyCar();
  player.frozen = false;
  travelling = false;
}

// Stream the city around the spawn before play starts (and always the collider under the player).
{
  const target = 75; // chunks: the near ring of the view radius
  await step(0.45, "Streaming the ground");
  for (let i = 0; i < 200 && (world.loadedChunks < target || !world.groundReady(spawn.x, spawn.z)); i++) {
    const before = world.loadedChunks;
    world.update(spawn);
    progress(0.45 + 0.35 * Math.min(1, world.loadedChunks / target), `Streaming the ground ${Math.min(world.loadedChunks, target)}/${target}`);
    if (i % 2) await frame();
    if (world.loadedChunks === before && world.groundReady(spawn.x, spawn.z)) break; // reached the edge of the world
  }
  world.update(spawn);
}
for (let i = 0; i < 60; i++) distant.update(spawn, world.coveredRect()); // the mid tiles around the spawn
water.refreshField();

const under = { fogColor: new Color3(0.03, 0.22, 0.32) };
const underNow = new Color3();

const audio = new GameAudio();
// Cutscenes take over the camera, controls and HUD while they run.
const cine = new Director(player.camera, canvas, input, audio, vehicles, {
  focus: () => (driving ? car.viewPos : player.pos.clone()),
  onEnd: () => {
    if (driving) chase.attach(car);
  },
});
/** Hands the camera back to the game after photo mode or a studio camera; true if the car's camera set it. */
function cameraBack(): boolean {
  if (driving) chase.attach(car);
  else player.applyView();
  return driving;
}
const studio = new Studio(player.camera, canvas, {
  subject: () => (driving ? { pos: car.pos.clone(), yaw: car.yaw } : { pos: player.pos.clone(), yaw: player.mesh.rotation.y }),
  reset: cameraBack,
  letterbox: (on) => cine.letterbox(on),
  sound: () => audio.recordStream(),
  toast: (t) => life.toast(t),
});
const photo = new PhotoMode(player.camera, gfx, engine, input, canvas, {
  you: () => (driving ? car.pos.clone() : player.pos.clone()),
  pose: (g) => player.character.setGesture(g),
  hideYou: (h) => player.character.root.setEnabled(!h && !driving && player.view !== "first"),
  reset: cameraBack,
  toast: (t) => life.toast(t),
});
window.addEventListener("keydown", (e) => {
  if (e.repeat || story.busy || cine.active || travelling) return;
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === "KeyP") {
    if (!photo.active && studio.isLive) studio.cut(-1, false);
    photo.toggle();
  }
  if (photo.active) return;
  if (e.code === "KeyK") studio.togglePanel();
  if (e.code === "F8") {
    e.preventDefault();
    studio.toggleRecord();
  }
  const d = /^Digit(\d)$/.exec(e.code);
  if (d) {
    const n = Number(d[1]);
    if (e.shiftKey && n > 0) studio.place(n - 1);
    else studio.cut(n - 1);
  }
});
/** Story, cutscene or photo mode running: gameplay keys wait. */
const busy = () => story.busy || cine.active || photo.active;
window.addEventListener("keydown", (e) => {
  if (e.code === "KeyN") audio.toggleMusic();
  if (e.code === "KeyY") sim.speed = [1, 10, 60, 600].find((s) => s > sim.speed) ?? 1;
});
document.title = GAME_NAME;

const STEP = 1 / 120;
let stepAcc = 0;
const speedo = new Speedo();
scene.onBeforeRenderObservable.add(() => {
  const raw = Math.min(engine.getDeltaTime() / 1000, 1 / 30);
  const dt = photo.active ? 0 : raw * cine.timeScale; // slow motion in cutscenes, stopped in photo mode
  clock += dt;
  if (!travelling) recentre();
  player.controlAlpha = studio.gameAlpha;
  player.update(dt);
  // The world's clock drives the sky.
  sim.playerAt = { x: player.pos.x + origin.x, z: player.pos.z + origin.z };
  if (!photo.active) sim.advance(raw);
  sky.speed = 0;
  sky.setTime(photo.hour ?? sim.hour);
  const me = sim.me;
  if (me && sleeping() && (me.energy >= 99 || me.hunger < 8)) setSleep(false);
  bodies.update(dt, player.pos);
  story.update(dt, player.pos);
  campaign.update(dt, player.pos);
  // Physics in fixed 120 Hz steps (car handling needs a steady step); visuals follow once per frame.
  const drive = driving ? input.drive() : null;
  vehicles.update(player.pos, player.camera.position);
  physics.timestep = STEP;
  stepAcc += dt;
  let steps = 0;
  while (stepAcc >= STEP && steps < 6) {
    vehicles.step(STEP, drive, clock);
    props.update(STEP, clock);
    physics.step();
    stepAcc -= STEP;
    steps++;
  }
  if (steps === 6) stepAcc = 0; // far behind (tab was hidden): drop the backlog instead of spiralling
  vehicles.frame(stepAcc / STEP); // interpolate between the last two physics steps
  audio.setEngine(driving, car.rpm / car.drivetrain.engine.redline, drive?.throttle ?? 0);
  if (driving) {
    player.pos.copyFrom(car.pos);
    chase.lookBack = input.down("KeyC");
    if (!cine.active && !studio.isLive && !photo.active) chase.update(dt);
    if (car.pos.y < Math.min(-40, heightAt(car.pos.x, car.pos.z) - 30)) {
      const at = car.pos;
      const r = nearestRoad(at.x + origin.x, at.z + origin.z, 400);
      const l = r ? local(r.x, r.z) : { x: at.x, z: at.z };
      car.respawnAt(l.x, Math.max(heightAt(l.x, l.z), 0) + 0.8, l.z, r ? Math.atan2(r.dx, r.dz) : car.yaw);
    }
  }
  if (!driving && !cine.active && !studio.isLive && !photo.active) keepCameraAboveGround(); // the chase camera keeps itself above the ground
  speedo.update(driving ? car : undefined, chase.view, vehicles.assists.name);
  world.update(player.pos);
  distant.update(player.pos, world.coveredRect());
  sky.update(dt);
  water.update(clock, player.camera.position);

  // Underwater look: tint and shorten the fog while the camera is below the surface.
  const cam = player.camera.position;
  const isUnder = cam.y < waterHeight(cam.x, cam.z, clock) - 0.05;
  underNow.copyFrom(under.fogColor).scaleInPlace(sky.lightLevel);
  scene.fogColor = isUnder ? underNow : horizon;
  scene.fogStart = isUnder ? 0 : FOG[0];
  scene.fogEnd = isUnder ? 45 : FOG[1];
  scene.clearColor = new Color4(scene.fogColor.r, scene.fogColor.g, scene.fogColor.b, 1);
  water.setUnderwater(isUnder ? underNow : null);
  if (skyDome) skyDome.isVisible = !isUnder; // below the surface the murk (clear colour) replaces the sky

  audio.update(
    dt,
    {
      x: player.pos.x,
      z: player.pos.z,
      speed: Math.hypot(player.vel.x, player.vel.z),
      grounded: player.grounded,
      swimming: player.swimming,
      submerged: player.submerged,
      running: input.run,
      underwater: isUnder,
    },
    player.vel.y,
  );

  photo.update(raw);
  if (cine.active) {
    if (studio.isLive) studio.cut(-1, false);
  } else if (!photo.active) studio.update(raw);
  cine.update(raw); // last: the cutscene camera wins over everything above
  const f = player.pos.subtract(player.camera.position);
  minimap.draw(player.pos.x + origin.x, player.pos.z + origin.z, Math.atan2(f.x, f.z), player.swimming);
});

setInterval(() => life.tickDash(), 1000);
setInterval(() => {
  const p = player.pos;
  const ll = toLatLon(p.x + origin.x, p.z + origin.z);
  const state = player.swimming ? "swimming" : player.submerged > 0.05 ? "wading" : "on land";
  hud.textContent =
    `${GAME_NAME.toUpperCase()}  —  prototype\n` +
    `${engine.getFps().toFixed(0)} fps · chunks ${world.loadedChunks}\n` +
    `${ll.lat.toFixed(4)}°N ${(-ll.lon).toFixed(4)}°W · ${Math.max(0, p.y).toFixed(0)} m\n` +
    `${travelling ? "travelling…" : driving ? `driving ${Math.abs(car.speed * 3.6).toFixed(0)} km/h` : vehicles.nearest(p, 5) ? `press E to drive the ${vehicles.nearest(p, 5)!.meta.name}` : state}`;
  pruneTiles(p.x + origin.x, p.z + origin.z, 9000);
  life.update(driving ? undefined : bodies.nearest(p, 4), driving ? undefined : marketHere());
}, 250);

// Map credits (required by the OpenStreetMap and Copernicus licences).
{
  const credit = document.createElement("div");
  credit.textContent = meta.attribution.join(" · ");
  Object.assign(credit.style, { position: "fixed", left: "8px", bottom: "28px", font: "10px system-ui", color: "rgba(255,255,255,.75)", textShadow: "0 1px 2px #000", pointerEvents: "none", zIndex: "4", maxWidth: "70vw" });
  document.body.appendChild(credit);
}

(window as unknown as { game: unknown }).game = { sim, bodies, brains, cp: (id: string) => campaign.start(id), sky, gfx, get car() { return car; }, vehicles, scene, engine, player, world, water, physics, input, travelTo, origin, cine, audio, photo, studio };
const campaign = new Campaign(MISSIONS, story, player, scene, cine, vehicles, travelTo);
new GameMenu(gfx, sky, input, () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "F2" })), busy, {
  names: [ARCADE.name, REALISTIC.name],
  get: () => vehicles.assists.name,
  set: (name) => (vehicles.assists = name === REALISTIC.name ? REALISTIC : ARCADE),
});
const startAt = location.hash.match(/cp=([\w-]+)/)?.[1] ?? campaign.resumeId;
engine.runRenderLoop(() => scene.render());

// Finish loading: car models, then shaders. Audio needs a user gesture, which the "press any key" gives.
await step(0.8, "Loading vehicles");
while (modelLoads.done < modelLoads.started) {
  progress(0.8 + 0.12 * (modelLoads.done / modelLoads.started), `Loading vehicles ${modelLoads.done}/${modelLoads.started}`);
  await frame();
}
await step(0.93, "Compiling shaders");
await scene.whenReadyAsync();
// The story starts once the player is in (so cutscenes have sound and nobody misses the opening).
finish(() => {
  audio.start();
  if (!free && startAt) void campaign.start(startAt);
});
window.addEventListener("resize", () => engine.resize());
// Dev console hooks (stripped from production builds): __sws.setOcean({ windSpeed: 12, surfHeight: 1.2 })
if (import.meta.env.DEV) Object.assign(window, { __sws: { player, sky, ocean, setOcean, scene } });
