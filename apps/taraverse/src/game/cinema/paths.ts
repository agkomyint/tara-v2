import { Vector3 } from "@babylonjs/core";
import { heightAt, nearestRoad, origin, type RoadHit } from "../terrain";

/**
 * Points (local scene coordinates) that follow a real road from the road nearest map point (mx, mz), heading
 * roughly along (dirX, dirZ), for `length` metres, one every `step` metres. `lane` shifts each point to the
 * right of the direction of travel, as a share of half the road's width (0.5 = middle of the right lane).
 * Use it for cars in cutscenes (cine.drive) and for camera tracks along a road.
 */
export function roadPath(mx: number, mz: number, dirX: number, dirZ: number, length: number, step = 12, lane = 0.5): Vector3[] {
  const out: Vector3[] = [];
  let at: RoadHit | null = nearestRoad(mx, mz, 200);
  if (!at) return out;
  let s = at.dx * dirX + at.dz * dirZ < 0 ? -1 : 1;
  let dir = { x: at.dx * s, z: at.dz * s };
  for (let walked = 0; walked <= length; walked += step) {
    const side = at.half * lane;
    const x = at.x + dir.z * side - origin.x, z = at.z - dir.x * side - origin.z;
    out.push(new Vector3(x, heightAt(x, z), z));
    const nx: number = at.x + dir.x * step, nz: number = at.z + dir.z * step;
    const prev: RoadHit = at;
    const next: RoadHit | null = nearestRoad(nx, nz, 25, (r) => r === prev.road) ?? nearestRoad(nx, nz, 25);
    if (!next) break;
    s = next.dx * dir.x + next.dz * dir.z < 0 ? -1 : 1; // keep going the same way
    dir = { x: next.dx * s, z: next.dz * s };
    at = next;
  }
  return out;
}
