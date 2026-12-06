import { PLACES, placeXZ, type PlaceKey } from "../game/places";
import { mulberry32 } from "../game/rand";
import { nearestRoad } from "../game/terrain";
import type { Pt, TownSpec } from "./world";

/** The island's towns and how many people each starts with. */
const SIZES: Partial<Record<PlaceKey, number>> = { hilo: 80, kona: 70, waimea: 40, honokaa: 30, pahoa: 30, hawi: 26, kawaihae: 22, volcano: 22, naalehu: 22 };

/** Market, homes and workplaces for each town, on the real roads (homes beside the road, not on it). */
export function townSpecs(seed = 7): TownSpec[] {
  const out: TownSpec[] = [];
  let i = 0;
  for (const [key, size] of Object.entries(SIZES) as [PlaceKey, number][]) {
    const r = mulberry32(seed * 1000 + i++);
    const c = placeXZ(key);
    const roadside = (x: number, z: number, range: number): Pt | undefined => {
      const hit = nearestRoad(x, z, range);
      if (!hit) return undefined;
      const side = r() < 0.5 ? -1 : 1, off = hit.half + 6;
      return { x: hit.x + hit.dz * off * side, z: hit.z - hit.dx * off * side };
    };
    const market = roadside(c.x, c.z, 1500) ?? c;
    const around = (min: number, max: number, n: number): Pt[] => {
      const pts: Pt[] = [];
      for (let k = 0; k < n * 4 && pts.length < n; k++) {
        const a = r() * Math.PI * 2, d = min + r() * (max - min);
        const p = roadside(market.x + Math.sin(a) * d, market.z + Math.cos(a) * d, 150);
        if (p) pts.push(p);
      }
      return pts.length ? pts : [market];
    };
    out.push({ id: key, name: PLACES[key].name, market, homes: around(50, 700, Math.ceil(size / 3)), works: around(250, 1400, 10), size });
  }
  return out;
}
