import { hash2 } from "./rand";

/**
 * The world: Hawaiʻi's Big Island, baked by `bun run map:bake` into public/map/bigisland/.
 *
 * Coordinates:
 *  - map: metres from the bake frame centre (lon -155.435, lat 19.59), +x east, +z north, up to ±81.9 km.
 *  - local: what the scene and physics use. local = map - origin. The origin is moved (see origin.ts) so the
 *    player always stays near (0, 0), because 32-bit floats lose millimetres tens of kilometres out.
 *
 * Heights come from 2 km tiles of a 32 m grid (streamed), with the 128 m overview as the fallback. Near the
 * player a little detail noise roughens the ground and the OSM roads flatten it across their width.
 */

export const WATER_Y = 0;
const BASE = "/map/bigisland/";

export interface IslandMeta {
  name: string;
  frame: { lon0: number; lat0: number; metresPerDegLon: number; metresPerDegLat: number };
  grid: { cell: number; cells: number; half: number; tile: number; tiles: number; seaFloor: number; overviewStride: number };
  tiles: string[];
  attribution: string[];
}

export interface Road {
  c: string;
  n?: string;
  lanes?: number;
  bridge?: boolean;
  tunnel?: boolean;
  surface?: string;
  p: number[];
}

/** Map coordinates of the local origin. Only origin.ts changes it. */
export const origin = { x: 0, z: 0 };

export let meta!: IslandMeta;
let CELL = 32, HALF = 81920, TILE_N = 64, TILE_M = 2048, TILES = 80, SEA = -121;
let ovN = 0, ovCell = 128;
let overview!: Uint16Array;
const known = new Set<number>(); // tiles that exist on disk (the rest are ocean)
const tiles = new Map<number, Uint16Array | null>(); // loaded (null = ocean)
const pending = new Set<number>();
export let roads: Road[] = [];

// Roads as flat segments with a coarse grid index for "nearest road" queries.
const RC = 64; // index cell size, metres
let segX!: Float32Array; // per point: x, z (map)
let segFirst!: Int32Array; // per segment: index of its first point
let segRoad!: Int32Array; // per segment: road index
const segIndex = new Map<number, number[]>();
let segSeen!: Uint32Array; // query stamp per segment (avoids a Set per query)
let stamp = 0;
const ROAD_HALF: Record<string, number> = {
  motorway: 7, trunk: 7, primary: 5.5, secondary: 5, tertiary: 4.5, unclassified: 4, road: 4,
  residential: 3.5, living_street: 3, service: 2.5, track: 2,
  motorway_link: 4.5, trunk_link: 4.5, primary_link: 4, secondary_link: 4, tertiary_link: 3.5,
};
const UNPAVED = new Set(["unpaved", "gravel", "dirt", "ground", "compacted", "fine_gravel", "sand", "grass", "earth", "mud", "rock"]);
const halfWidth = (r: Road) => ROAD_HALF[r.c] ?? 3;
export const paved = (r: Road) => (r.surface ? !UNPAVED.has(r.surface) : r.c !== "track");

const tileKey = (tx: number, tz: number) => tz * 1000 + tx;
const cellKey = (ix: number, iz: number) => iz * 4096 + ix;

/** Loads the map description, the overview heights and the roads. Tiles stream later. */
export async function loadIsland(onProgress?: (f: number) => void): Promise<void> {
  meta = await (await fetch(BASE + "meta.json")).json();
  ({ cell: CELL, half: HALF, tile: TILE_N, tiles: TILES, seaFloor: SEA } = meta.grid);
  TILE_M = CELL * TILE_N;
  ovCell = CELL * meta.grid.overviewStride;
  ovN = meta.grid.cells / meta.grid.overviewStride + 1;
  for (const t of meta.tiles) {
    const [tx, tz] = t.split("_").map(Number);
    known.add(tileKey(tx!, tz!));
  }
  onProgress?.(0.2);
  overview = new Uint16Array(await (await fetch(BASE + "overview.bin")).arrayBuffer());
  onProgress?.(0.5);
  roads = (await (await fetch(BASE + "roads.json")).json()).roads;
  onProgress?.(0.8);
  indexRoads();
  onProgress?.(1);
}

function indexRoads(): void {
  let pts = 0, segs = 0;
  for (const r of roads) {
    pts += r.p.length / 2;
    segs += Math.max(0, r.p.length / 2 - 1);
  }
  segX = new Float32Array(pts * 2);
  segFirst = new Int32Array(segs);
  segRoad = new Int32Array(segs);
  segSeen = new Uint32Array(segs);
  let p = 0, s = 0;
  roads.forEach((r, ri) => {
    const n = r.p.length / 2;
    for (let k = 0; k < n; k++) {
      segX[(p + k) * 2] = r.p[k * 2]!;
      segX[(p + k) * 2 + 1] = r.p[k * 2 + 1]!;
      if (k < n - 1) {
        segFirst[s] = p + k;
        segRoad[s] = ri;
        const pad = halfWidth(r) + 10;
        const x0 = Math.min(r.p[k * 2]!, r.p[k * 2 + 2]!) - pad, x1 = Math.max(r.p[k * 2]!, r.p[k * 2 + 2]!) + pad;
        const z0 = Math.min(r.p[k * 2 + 1]!, r.p[k * 2 + 3]!) - pad, z1 = Math.max(r.p[k * 2 + 1]!, r.p[k * 2 + 3]!) + pad;
        for (let iz = Math.floor((z0 + HALF) / RC); iz <= Math.floor((z1 + HALF) / RC); iz++)
          for (let ix = Math.floor((x0 + HALF) / RC); ix <= Math.floor((x1 + HALF) / RC); ix++) {
            const key = cellKey(ix, iz);
            let list = segIndex.get(key);
            if (!list) segIndex.set(key, (list = []));
            list.push(s);
          }
        s++;
      }
    }
    p += n;
  });
}

// ---------------------------------------------------------------------------------------------
// Tiles

/** Starts loading every tile within `radius` metres of the map point. */
export function requestTiles(mx: number, mz: number, radius: number): void {
  const t0x = Math.floor((mx - radius + HALF) / TILE_M), t1x = Math.floor((mx + radius + HALF) / TILE_M);
  const t0z = Math.floor((mz - radius + HALF) / TILE_M), t1z = Math.floor((mz + radius + HALF) / TILE_M);
  for (let tz = t0z; tz <= t1z; tz++) for (let tx = t0x; tx <= t1x; tx++) loadTile(tx, tz);
}

function loadTile(tx: number, tz: number): void {
  const key = tileKey(tx, tz);
  if (tiles.has(key) || pending.has(key)) return;
  if (tx < 0 || tz < 0 || tx >= TILES || tz >= TILES || !known.has(key)) {
    tiles.set(key, null);
    return;
  }
  pending.add(key);
  fetch(`${BASE}tiles/${tx}_${tz}.bin`)
    .then((r) => r.arrayBuffer())
    .then((b) => tiles.set(key, new Uint16Array(b)))
    .catch(() => tiles.set(key, null))
    .finally(() => pending.delete(key));
}

/** The tile's heights once loaded: Uint16Array, null for open ocean, undefined while loading. */
export function tileData(tx: number, tz: number): Uint16Array | null | undefined {
  return tiles.get(tileKey(tx, tz));
}
export const tileSize = () => TILE_M;
export const tileOf = (m: number) => Math.floor((m + HALF) / TILE_M);
export const tileOrigin = (t: number) => -HALF + t * TILE_M;

/** True when every tile under the map rectangle has loaded (or is known ocean). */
export function mapAreaReady(x0: number, z0: number, x1: number, z1: number): boolean {
  for (let tz = tileOf(z0 - CELL); tz <= tileOf(z1 + CELL); tz++)
    for (let tx = tileOf(x0 - CELL); tx <= tileOf(x1 + CELL); tx++) {
      const key = tileKey(tx, tz);
      if (!tiles.has(key)) {
        loadTile(tx, tz);
        return false;
      }
    }
  return true;
}

/** Drops loaded tiles far from the map point to bound memory. */
export function pruneTiles(mx: number, mz: number, keepRadius: number): void {
  const ctx = tileOf(mx), ctz = tileOf(mz);
  const r = Math.ceil(keepRadius / TILE_M);
  for (const key of tiles.keys()) {
    const tx = key % 1000, tz = Math.floor(key / 1000);
    if (Math.abs(tx - ctx) > r || Math.abs(tz - ctz) > r) tiles.delete(key);
  }
}

const decode = (v: number) => v / 10 - 200;

/** Overview (128 m) bilinear height at a map point. */
export function overviewHeight(mx: number, mz: number): number {
  const u = (mx + HALF) / ovCell, v = (mz + HALF) / ovCell;
  if (u < 0 || v < 0 || u >= ovN - 1 || v >= ovN - 1) return SEA;
  const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
  const o = j * ovN + i;
  const a = decode(overview[o]!), b = decode(overview[o + 1]!), c = decode(overview[o + ovN]!), d = decode(overview[o + ovN + 1]!);
  return a + (b - a) * fx + (c + (d - c) * fx - a - (b - a) * fx) * fz;
}
export const overviewSize = () => ovN;
export const overviewRaw = () => overview;
export const overviewCell = () => ovCell;
export const mapHalf = () => HALF;

/** Bilinear height from the 32 m tiles (falls back to the overview while a tile is loading). */
export function mapHeight(mx: number, mz: number): number {
  const gx = (mx + HALF) / CELL, gz = (mz + HALF) / CELL;
  const tx = Math.floor(gx / TILE_N), tz = Math.floor(gz / TILE_N);
  const t = tiles.get(tileKey(tx, tz));
  if (t === null) return SEA;
  if (!t) return overviewHeight(mx, mz);
  const u = gx - tx * TILE_N, v = gz - tz * TILE_N;
  const i = Math.min(TILE_N - 1, Math.floor(u)), j = Math.min(TILE_N - 1, Math.floor(v));
  const fx = u - i, fz = v - j, W = TILE_N + 1;
  const o = j * W + i;
  const a = decode(t[o]!), b = decode(t[o + 1]!), c = decode(t[o + W]!), d = decode(t[o + W + 1]!);
  const top = a + (b - a) * fx, bot = c + (d - c) * fx;
  return top + (bot - top) * fz;
}

// ---------------------------------------------------------------------------------------------
// Roads

export interface RoadHit {
  /** Distance from the centre line, metres. */
  d: number;
  half: number;
  road: Road;
  /** Closest centre-line point (map). */
  x: number;
  z: number;
  /** Direction of the segment (unit, map). */
  dx: number;
  dz: number;
}

/** Nearest road centre line to a map point within `range` metres, or null. */
export function nearestRoad(mx: number, mz: number, range = 20, filter?: (r: Road) => boolean): RoadHit | null {
  let best: RoadHit | null = null;
  let bestD = range;
  stamp++;
  for (let iz = Math.floor((mz - range + HALF) / RC); iz <= Math.floor((mz + range + HALF) / RC); iz++)
    for (let ix = Math.floor((mx - range + HALF) / RC); ix <= Math.floor((mx + range + HALF) / RC); ix++) {
      const list = segIndex.get(cellKey(ix, iz));
      if (!list) continue;
      for (const s of list) {
        if (segSeen[s] === stamp) continue;
        segSeen[s] = stamp;
        const road = roads[segRoad[s]!]!;
        if (filter && !filter(road)) continue;
        const p = segFirst[s]! * 2;
        const ax = segX[p]!, az = segX[p + 1]!, bx = segX[p + 2]!, bz = segX[p + 3]!;
        const ex = bx - ax, ez = bz - az;
        const L2 = ex * ex + ez * ez || 1;
        const t = Math.max(0, Math.min(1, ((mx - ax) * ex + (mz - az) * ez) / L2));
        const cx = ax + ex * t, cz = az + ez * t;
        const d = Math.hypot(mx - cx, mz - cz);
        if (d < bestD) {
          bestD = d;
          const L = Math.sqrt(L2);
          best = { d, half: halfWidth(road), road, x: cx, z: cz, dx: ex / L, dz: ez / L };
        }
      }
    }
  return best;
}

/** Road surface coverage at a map point: 0 off-road .. 1 on the asphalt, plus the road for colouring. */
function roadAt(mx: number, mz: number): { w: number; flat: number; h: number; road: Road } | null {
  const hit = nearestRoad(mx, mz, 18);
  if (!hit) return null;
  const smooth01 = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return {
    w: 1 - smooth01(hit.half - 0.6, hit.half + 0.6, hit.d),
    flat: 1 - smooth01(hit.half + 0.5, hit.half + 7, hit.d),
    h: mapHeight(hit.x, hit.z),
    road: hit.road,
  };
}

// ---------------------------------------------------------------------------------------------
// The surface the game stands on (local coordinates)

function vnoise(x: number, z: number): number {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const r = (a: number, b: number) => hash2(xi + a, zi + b) / 4294967296;
  const top = r(0, 0) + (r(1, 0) - r(0, 0)) * u;
  const bot = r(0, 1) + (r(1, 1) - r(0, 1)) * u;
  return top + (bot - top) * v;
}

/** Height without detail noise or roads (cheap; used by the coast field and far terrain). */
export function baseHeightAt(x: number, z: number): number {
  return mapHeight(x + origin.x, z + origin.z);
}

/** Terrain height at local (x, z). Shared by meshes, physics, cameras, water and props. */
export function heightAt(x: number, z: number): number {
  const mx = x + origin.x, mz = z + origin.z;
  let h = mapHeight(mx, mz);
  if (h > 0.5) {
    const n = (vnoise(mx * 0.05, mz * 0.05) - 0.5) * 1.4 + (vnoise(mx * 0.21 + 7, mz * 0.21 - 3) - 0.5) * 0.35;
    h += n * Math.min(1, (h - 0.5) / 3);
  }
  const r = roadAt(mx, mz);
  if (r) h += (r.h + 0.05 - h) * r.flat;
  return h;
}

const lerp3 = (a: number[], b: number[], t: number) => [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Natural ground colour at a map point and height (no roads). Wet windward (east) side is green, the leeward
 *  Kona side dry lava and grass, high slopes cinder, the summits bare. */
export function groundColor(mx: number, mz: number, h: number, n = 0): [number, number, number] {
  if (h < -1.5) return [0.36 + n, 0.4 + n, 0.38];
  if (h < 1.6) return [0.62 + n, 0.58 + n, 0.48 + n]; // dark Hawaiian sand
  const wet = sstep(-12000, 26000, mx * 0.75 + mz * 0.45) * (1 - sstep(1200, 2400, h));
  const lava = sstep(0.55, 0.7, vnoise(mx * 0.0012 + 3, mz * 0.0012 - 8)) * (1 - wet);
  let c = lerp3([0.5, 0.47, 0.3], [0.17, 0.36, 0.13], wet); // dry grass -> rainforest
  c = lerp3(c, [0.16, 0.15, 0.15], lava * 0.85); // old lava flows
  c = lerp3(c, [0.42, 0.3, 0.24], sstep(1800, 2800, h)); // red-brown cinder
  c = lerp3(c, [0.55, 0.52, 0.5], sstep(3500, 4000, h)); // bare summit
  return [c[0]! + n, c[1]! + n, c[2]! + n];
}

/** Surface colour at local (x, z) with height h: ground plus road surfaces. */
export function terrainColor(x: number, z: number, h: number): [number, number, number] {
  const mx = x + origin.x, mz = z + origin.z;
  const n = (vnoise(mx * 0.08, mz * 0.08) - 0.5) * 0.08;
  let c: number[] = groundColor(mx, mz, h, n);
  const r = roadAt(mx, mz);
  if (r && r.w > 0) {
    const e = vnoise(mx * 0.4, mz * 0.4) * 0.04;
    c = lerp3(c, paved(r.road) ? [0.15 + e, 0.15 + e, 0.16 + e] : [0.45 + e, 0.36 + e, 0.27 + e], r.w);
  }
  return [c[0]!, c[1]!, c[2]!];
}

/** True when local (x, z) is on a paved road (for footsteps). */
export function onPavement(x: number, z: number): boolean {
  const r = roadAt(x + origin.x, z + origin.z);
  return !!r && r.w > 0.5 && paved(r.road);
}

/** Map position of a latitude / longitude. */
export function fromLatLon(lat: number, lon: number): { x: number; z: number } {
  return { x: (lon - meta.frame.lon0) * meta.frame.metresPerDegLon, z: (lat - meta.frame.lat0) * meta.frame.metresPerDegLat };
}
export function toLatLon(mx: number, mz: number): { lat: number; lon: number } {
  return { lat: meta.frame.lat0 + mz / meta.frame.metresPerDegLat, lon: meta.frame.lon0 + mx / meta.frame.metresPerDegLon };
}

/** Calls `fn` with every road segment (map coordinates) that may lie within `r` metres of the map point. */
export function roadsNear(mx: number, mz: number, r: number, fn: (ax: number, az: number, bx: number, bz: number, road: Road) => void): void {
  stamp++;
  for (let iz = Math.floor((mz - r + HALF) / RC); iz <= Math.floor((mz + r + HALF) / RC); iz++)
    for (let ix = Math.floor((mx - r + HALF) / RC); ix <= Math.floor((mx + r + HALF) / RC); ix++) {
      const list = segIndex.get(cellKey(ix, iz));
      if (!list) continue;
      for (const s of list) {
        if (segSeen[s] === stamp) continue;
        segSeen[s] = stamp;
        const p = segFirst[s]! * 2;
        fn(segX[p]!, segX[p + 1]!, segX[p + 2]!, segX[p + 3]!, roads[segRoad[s]!]!);
      }
    }
}
