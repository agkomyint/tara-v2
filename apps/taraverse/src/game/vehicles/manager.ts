import { Color3, Scene, Vector3 } from "@babylonjs/core";
import type { RAPIER } from "../physics";
import { onRebase } from "../origin";
import type { World } from "../world";
import { loadCatalog, type CarMeta } from "./catalog";
import { ARCADE, Vehicle, type Assists, type DriveInput } from "./vehicle";

const SPAWN_DIST = 300; // build the car (visuals + body) inside this range
const DESPAWN_DIST = 330; // and drop it beyond this, remembering where it was
const PHYSICS_DIST = 136; // simulate only nearby cars (about the world's physics radius)

/** A car that exists in the world, whether or not it is currently built. */
type Record = { meta: CarMeta; x: number; y: number; z: number; yaw: number; paint?: Color3; vehicle?: Vehicle };

/** Streams cars in and out around the player, the same way the world streams chunks. */
export class VehicleManager {
  private records: Record[] = [];
  private catalog = new Map<string, CarMeta>();
  driven: Vehicle | undefined;
  assists: Assists = ARCADE;
  /** Cars driven by a script (cutscenes): each gives its own controls every physics step, and stays built. */
  readonly autopilot = new Map<Vehicle, () => DriveInput>();

  constructor(private scene: Scene, private physics: RAPIER.World, private world: World) {
    onRebase((dx, dz) => {
      for (const r of this.records) {
        r.x -= dx;
        r.z -= dz;
        r.vehicle?.shift(dx, dz);
      }
    });
  }

  async load(): Promise<void> {
    this.catalog = await loadCatalog();
  }

  get cars(): CarMeta[] {
    return [...this.catalog.values()];
  }

  /** Places a car in the world. It is built immediately if the player is near. */
  place(id: string, x: number, y: number, z: number, yaw = 0, paint?: Color3, near?: Vector3): Vehicle | undefined {
    const meta = this.catalog.get(id);
    if (!meta) throw new Error(`unknown car "${id}"`);
    const rec: Record = { meta, x, y, z, yaw, paint };
    this.records.push(rec);
    if (!near || Math.hypot(near.x - x, near.z - z) < SPAWN_DIST) this.build(rec);
    return rec.vehicle;
  }

  /** Moves every car except the driven one. `spot` gives each car's new local position and heading (index in order). */
  gather(spot: (i: number) => { x: number; y: number; z: number; yaw: number }): void {
    let i = 0;
    for (const r of this.records) {
      if (r.vehicle && r.vehicle === this.driven) continue;
      const s = spot(i++);
      r.x = s.x;
      r.y = s.y;
      r.z = s.z;
      r.yaw = s.yaw;
      r.vehicle?.respawnAt(s.x, s.y, s.z, s.yaw);
    }
  }

  /** Moves one car (by id) and returns it, built, ready to drive. */
  move(id: string, x: number, y: number, z: number, yaw: number): Vehicle | undefined {
    const r = this.records.find((r) => r.meta.id === id);
    if (!r) return undefined;
    Object.assign(r, { x, y, z, yaw });
    if (r.vehicle) r.vehicle.respawnAt(x, y, z, yaw);
    else this.build(r);
    return r.vehicle;
  }

  /** Takes a car out of the world for good (mission cars). The car being driven is left alone. */
  remove(v: Vehicle): void {
    if (v === this.driven) return;
    const i = this.records.findIndex((r) => r.vehicle === v);
    if (i < 0) return;
    this.autopilot.delete(v);
    v.dispose();
    this.records.splice(i, 1);
  }

  get count(): number {
    return this.records.length;
  }

  /** The closest built car within `range` metres. */
  nearest(p: Vector3, range: number): Vehicle | undefined {
    let best: Vehicle | undefined;
    let bestD = range;
    for (const r of this.records) {
      if (!r.vehicle) continue;
      const d = Vector3.Distance(p, r.vehicle.pos);
      if (d < bestD) {
        bestD = d;
        best = r.vehicle;
      }
    }
    return best;
  }

  /** One fixed physics step for every built car; the controls go to the driven one. Before `world.step()`. */
  step(dt: number, input: DriveInput | null, time: number): void {
    for (const r of this.records) {
      const v = r.vehicle;
      if (!v) continue;
      const ai = this.autopilot.get(v);
      v.step(dt, v === this.driven ? input : ai ? ai() : null, time, this.assists);
    }
  }

  /** Moves every car's visuals to its physics state. Once per frame, after the physics steps. */
  frame(alpha = 1): void {
    for (const r of this.records) if (r.vehicle?.active) r.vehicle.frame(alpha);
  }

  /** Streams cars in and out and picks detail levels. Once per frame. */
  update(player: Vector3, camera: Vector3): void {
    for (const r of this.records) {
      const v = r.vehicle;
      const at = v ? v.pos : new Vector3(r.x, r.y, r.z);
      const d = Math.hypot(at.x - player.x, at.z - player.z);
      if (!v) {
        if (d < SPAWN_DIST) this.build(r);
        continue;
      }
      const scripted = this.autopilot.has(v);
      if (v !== this.driven && !scripted && d > DESPAWN_DIST) {
        r.x = at.x;
        r.y = at.y;
        r.z = at.z;
        r.yaw = v.yaw;
        v.dispose();
        r.vehicle = undefined;
        continue;
      }
      v.setActive(v === this.driven || (scripted && this.world.groundReady(at.x, at.z)) || (d < PHYSICS_DIST && this.world.groundReady(at.x, at.z)));
      v.setDistance(Vector3.Distance(at, camera));
    }
  }

  private build(r: Record): void {
    r.vehicle = new Vehicle(this.scene, this.physics, r.meta, r.x, r.y, r.z, r.yaw, r.paint);
    r.vehicle.setDistance(Infinity); // far detail first: tiny, so the car appears at once
  }
}
