/**
 * Bakes the raw Big Island map from free source data in data/raw/:
 *   - Copernicus DEM GLO-30 elevation tiles (1 arc-second, ~30 m)
 *   - OpenStreetMap extract (hawaii-latest.osm.pbf, Geofabrik)
 * into public/map/bigisland/:
 *   meta.json            frame, grid, tile list, attribution, stats
 *   tiles/<tx>_<tz>.bin  65x65 Uint16 heights per 2048 m tile ((h + 200) * 10), missing tile = open ocean
 *   overview.bin         1281x1281 Uint16 heights for the whole map (128 m), for far terrain + maps
 *   roads.json           drivable OSM roads as polylines in game metres
 *   preview.png          top-down shaded preview with roads
 * Game frame: metres, +x east, +z north, origin at the island centre.
 *
 *   bun run map:bake
 */
import { fromFile } from "geotiff";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { readPbf } from "./osm-pbf";

const ROOT = new URL("../../", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const RAW = ROOT + "data/raw/";
const OUT = ROOT + "public/map/bigisland/";

// --- frame: local equirectangular projection around the island centre (error < 0.1% over 160 km)
const LON0 = -155.435, LAT0 = 19.59;
const phi = (LAT0 * Math.PI) / 180;
const M_LAT = 111132.954 - 559.822 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi); // metres per degree north
const M_LON = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi); // metres per degree east
const toXZ = (lat: number, lon: number): [number, number] => [(lon - LON0) * M_LON, (lat - LAT0) * M_LAT];
const toLL = (x: number, z: number): [number, number] => [LAT0 + z / M_LAT, LON0 + x / M_LON];

// --- grid
const CELL = 32; // metres between height samples
const N = 5120; // cells per side -> 163.84 km
const HALF = (N * CELL) / 2;
const TILE = 64; // cells per tile -> 2048 m
const TILES = N / TILE;
const V = N + 1; // vertices per side
const SEA_FLOOR = -121; // open-ocean depth the game uses where no tile exists
const enc = (h: number) => Math.max(0, Math.min(65535, Math.round((h + 200) * 10)));

const t0 = performance.now();
const log = (s: string) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)}s] ${s}`);

// --- 1. elevation
type Dem = { west: number; north: number; px: number; w: number; h: number; data: Float32Array };
const dems = new Map<string, Dem>();
for (const f of readdirSync(RAW).filter((f) => f.endsWith(".tif"))) {
  const img = await (await fromFile(RAW + f)).getImage();
  const [west, , , north] = img.getBoundingBox();
  const data = (await img.readRasters({ interleave: true })) as Float32Array;
  dems.set(`${Math.round(north! - 1)},${Math.round(west!)}`, { west: west!, north: north!, px: img.getWidth(), w: img.getWidth(), h: img.getHeight(), data });
}
log(`loaded ${dems.size} elevation tiles`);

function demAt(lat: number, lon: number): number {
  const d = dems.get(`${Math.floor(lat)},${Math.floor(lon)}`);
  if (!d) return 0;
  const c = (lon - d.west) * d.w - 0.5, r = (d.north - lat) * d.h - 0.5;
  const c0 = Math.max(0, Math.min(d.w - 2, Math.floor(c))), r0 = Math.max(0, Math.min(d.h - 2, Math.floor(r)));
  const fc = Math.max(0, Math.min(1, c - c0)), fr = Math.max(0, Math.min(1, r - r0));
  const i = r0 * d.w + c0;
  const a = d.data[i]!, b = d.data[i + 1]!, e = d.data[i + d.w]!, g = d.data[i + d.w + 1]!;
  return (a * (1 - fc) + b * fc) * (1 - fr) + (e * (1 - fc) + g * fc) * fr;
}

const H = new Float32Array(V * V);
for (let j = 0; j < V; j++)
  for (let i = 0; i < V; i++) {
    const [lat, lon] = toLL(-HALF + i * CELL, -HALF + j * CELL);
    H[j * V + i] = demAt(lat, lon);
  }
dems.clear();
log(`sampled ${V}x${V} heights at ${CELL} m`);

// --- 2. sea floor: the DEM is flat 0 at sea; shape a shelf that deepens with distance from the coast
function edt1(f: Float32Array, n: number, out: Float32Array, v: Int32Array, z: Float32Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    out[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
  }
}
/** Squared distance (in cells) from every vertex to the nearest land vertex. */
function distToLand(): Float32Array {
  const INF = 1e12;
  const d = new Float32Array(V * V);
  for (let k = 0; k < d.length; k++) d[k] = H[k]! > 0 ? 0 : INF;
  const f = new Float32Array(V), o = new Float32Array(V), v = new Int32Array(V), z = new Float32Array(V + 1);
  for (let j = 0; j < V; j++) {
    for (let i = 0; i < V; i++) f[i] = d[j * V + i]!;
    edt1(f, V, o, v, z);
    for (let i = 0; i < V; i++) d[j * V + i] = o[i]!;
  }
  for (let i = 0; i < V; i++) {
    for (let j = 0; j < V; j++) f[j] = d[j * V + i]!;
    edt1(f, V, o, v, z);
    for (let j = 0; j < V; j++) d[j * V + i] = o[j]!;
  }
  return d;
}
const d2 = distToLand();
let land = 0;
for (let k = 0; k < H.length; k++) {
  if (H[k]! > 0) {
    land++;
    continue;
  }
  const m = Math.sqrt(d2[k]!) * CELL; // metres offshore
  H[k] = -1 - (-SEA_FLOOR - 1) * (1 - Math.exp(-m / 2500));
}
log(`land ${((land * CELL * CELL) / 1e6).toFixed(0)} km², sea floor shaped`);

// --- 3. write tiles + overview
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT + "tiles", { recursive: true });
const tileList: string[] = [];
let tileBytes = 0;
for (let tz = 0; tz < TILES; tz++)
  for (let tx = 0; tx < TILES; tx++) {
    const buf = new Uint16Array((TILE + 1) * (TILE + 1));
    let wet = true;
    for (let j = 0; j <= TILE; j++)
      for (let i = 0; i <= TILE; i++) {
        const h = H[(tz * TILE + j) * V + tx * TILE + i]!;
        if (h > SEA_FLOOR + 1) wet = false;
        buf[j * (TILE + 1) + i] = enc(h);
      }
    if (wet) continue;
    writeFileSync(`${OUT}tiles/${tx}_${tz}.bin`, buf);
    tileList.push(`${tx}_${tz}`);
    tileBytes += buf.byteLength;
  }
const OV = 4; // overview stride (128 m)
const ovN = N / OV + 1;
const ov = new Uint16Array(ovN * ovN);
for (let j = 0; j < ovN; j++) for (let i = 0; i < ovN; i++) ov[j * ovN + i] = enc(H[j * OV * V + i * OV]!);
writeFileSync(OUT + "overview.bin", ov);
log(`wrote ${tileList.length} of ${TILES * TILES} tiles (${(tileBytes / 1e6).toFixed(1)} MB) + overview`);

// --- 4. roads from OpenStreetMap
const DRIVE = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service", "track", "road", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]);
const pbf = new Uint8Array(await Bun.file(RAW + "hawaii-latest.osm.pbf").arrayBuffer());
type RawRoad = { c: string; n?: string; lanes?: number; bridge?: boolean; tunnel?: boolean; oneway?: boolean; surface?: string; refs: number[] };
const roads: RawRoad[] = [];
const need = new Set<number>();
let buildingWays = 0;
const buildingFirst: number[] = [];
readPbf(pbf, {
  way: (w) => {
    const hw = w.tags.highway;
    if (hw && DRIVE.has(hw) && w.tags.area !== "yes" && w.tags.access !== "private") {
      roads.push({
        c: hw.replace("_link", ""),
        n: w.tags.name,
        lanes: w.tags.lanes ? Number(w.tags.lanes) || undefined : undefined,
        bridge: w.tags.bridge ? w.tags.bridge !== "no" : undefined,
        tunnel: w.tags.tunnel ? w.tags.tunnel !== "no" : undefined,
        oneway: w.tags.oneway === "yes" || undefined,
        surface: w.tags.surface,
        refs: w.refs,
      });
      for (const r of w.refs) need.add(r);
    } else if (w.tags.building && w.refs.length) {
      buildingWays++;
      buildingFirst.push(w.refs[0]!);
      need.add(w.refs[0]!);
    }
  },
});
log(`OSM pass 1: ${roads.length} drivable ways statewide, ${need.size} nodes needed`);
const nodes = new Map<number, [number, number]>();
readPbf(pbf, { node: (id, lat, lon) => need.has(id) && nodes.set(id, toXZ(lat, lon)) });
const inside = (p: [number, number] | undefined) => !!p && Math.abs(p[0]) < HALF && Math.abs(p[1]) < HALF;

const kmBy: Record<string, number> = {};
const out: { c: string; n?: string; lanes?: number; bridge?: boolean; tunnel?: boolean; oneway?: boolean; surface?: string; p: number[] }[] = [];
for (const r of roads) {
  const pts = r.refs.map((id) => nodes.get(id));
  if (!pts.every(inside)) continue; // other islands (and the odd way crossing the edge)
  const p: number[] = [];
  let len = 0;
  pts.forEach((q, i) => {
    p.push(Math.round(q![0] * 10) / 10, Math.round(q![1] * 10) / 10);
    if (i) len += Math.hypot(q![0] - pts[i - 1]![0], q![1] - pts[i - 1]![1]);
  });
  kmBy[r.c] = (kmBy[r.c] ?? 0) + len / 1000;
  const { refs: _, ...rest } = r;
  out.push({ ...rest, p });
}
const buildings = buildingFirst.filter((id) => inside(nodes.get(id))).length;
writeFileSync(OUT + "roads.json", JSON.stringify({ roads: out }));
const roadKm = Object.values(kmBy).reduce((a, b) => a + b, 0);
log(`roads: ${out.length} ways on the Big Island, ${roadKm.toFixed(0)} km; ${buildings} building outlines (of ${buildingWays} statewide)`);

// --- 5. meta
const hAt = (x: number, z: number) => H[Math.round((z + HALF) / CELL) * V + Math.round((x + HALF) / CELL)]!;
let peak = -1e9, peakX = 0, peakZ = 0;
for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) if (H[j * V + i]! > peak) [peak, peakX, peakZ] = [H[j * V + i]!, -HALF + i * CELL, -HALF + j * CELL];
const meta = {
  name: "Big Island",
  frame: { lon0: LON0, lat0: LAT0, metresPerDegLon: M_LON, metresPerDegLat: M_LAT, axes: "+x east, +z north, metres" },
  grid: { cell: CELL, cells: N, half: HALF, tile: TILE, tiles: TILES, encoding: "uint16 (h + 200) * 10", seaFloor: SEA_FLOOR, overviewStride: OV },
  tiles: tileList,
  stats: { landKm2: Math.round((land * CELL * CELL) / 1e6), roadKm: Math.round(roadKm), roadKmByClass: Object.fromEntries(Object.entries(kmBy).map(([k, v]) => [k, Math.round(v)]).sort((a, b) => (b[1] as number) - (a[1] as number))), roadWays: out.length, buildingOutlines: buildings, peak: { h: Math.round(peak), x: Math.round(peakX), z: Math.round(peakZ) } },
  attribution: [
    "Map data © OpenStreetMap contributors (ODbL)",
    "Elevation: Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved",
  ],
};
writeFileSync(OUT + "meta.json", JSON.stringify(meta, null, 2));
void hAt;

// --- 6. preview: hillshade + elevation colours + roads
const P = 2048;
const img = new Uint8Array(P * P * 3);
const sample = (x: number, z: number) => {
  const fi = Math.max(0, Math.min(N - 1e-3, (x + HALF) / CELL)), fj = Math.max(0, Math.min(N - 1e-3, (z + HALF) / CELL));
  const i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j, k = j * V + i;
  return (H[k]! * (1 - u) + H[k + 1]! * u) * (1 - v) + (H[k + V]! * (1 - u) + H[k + V + 1]! * u) * v;
};
const ramp: [number, [number, number, number]][] = [[0, [196, 186, 140]], [30, [92, 140, 70]], [600, [60, 105, 55]], [1500, [120, 105, 80]], [2600, [110, 90, 80]], [3600, [150, 140, 135]], [4300, [235, 235, 240]]];
const colour = (h: number): [number, number, number] => {
  if (h <= 0) {
    const t = Math.min(1, -h / 100);
    return [Math.round(70 - 50 * t), Math.round(170 - 110 * t), Math.round(190 - 60 * t)];
  }
  for (let k = 1; k < ramp.length; k++)
    if (h < ramp[k]![0]) {
      const [h0, a] = ramp[k - 1]!, [h1, b] = ramp[k]!;
      const t = (h - h0) / (h1 - h0);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
  return ramp[ramp.length - 1]![1];
};
const px = (N * CELL) / P;
for (let y = 0; y < P; y++)
  for (let x = 0; x < P; x++) {
    const wx = -HALF + (x + 0.5) * px, wz = HALF - (y + 0.5) * px; // north up
    const h = sample(wx, wz);
    const dx = sample(wx + px, wz) - sample(wx - px, wz), dz = sample(wx, wz + px) - sample(wx, wz - px);
    const nx = -dx / (2 * px), nz = -dz / (2 * px);
    const shade = h > 0 ? Math.max(0.35, Math.min(1.3, 0.8 + (nx * -0.6 + nz * 0.6) * 1.6)) : 1;
    const c = colour(h);
    const o = (y * P + x) * 3;
    img[o] = Math.min(255, c[0] * shade);
    img[o + 1] = Math.min(255, c[1] * shade);
    img[o + 2] = Math.min(255, c[2] * shade);
  }
const ROAD_COL: Record<string, [number, number, number, number]> = { motorway: [230, 60, 50, 3], trunk: [240, 120, 40, 3], primary: [250, 170, 40, 2], secondary: [250, 220, 80, 2], tertiary: [255, 255, 255, 1], track: [140, 90, 50, 1] };
const order = (c: string) => ["track", "service", "residential", "living_street", "unclassified", "road", "tertiary", "secondary", "primary", "trunk", "motorway"].indexOf(c);
for (const r of [...out].sort((a, b) => order(a.c) - order(b.c))) {
  const [cr, cg, cb, wd] = ROAD_COL[r.c] ?? [235, 235, 235, 1];
  for (let k = 2; k < r.p.length; k += 2) {
    const x0 = (r.p[k - 2]! + HALF) / px, y0 = (HALF - r.p[k - 1]!) / px, x1 = (r.p[k]! + HALF) / px, y1 = (HALF - r.p[k + 1]!) / px;
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
    for (let s = 0; s <= steps; s++) {
      const cx = x0 + ((x1 - x0) * s) / steps, cy = y0 + ((y1 - y0) * s) / steps;
      for (let oy = 0; oy < wd; oy++)
        for (let ox = 0; ox < wd; ox++) {
          const X = Math.floor(cx - wd / 2 + ox + 0.5), Y = Math.floor(cy - wd / 2 + oy + 0.5);
          if (X < 0 || Y < 0 || X >= P || Y >= P) continue;
          const o = (Y * P + X) * 3;
          img[o] = cr;
          img[o + 1] = cg;
          img[o + 2] = cb;
        }
    }
  }
}
writeFileSync(OUT + "preview.png", png(img, P, P));
log("preview.png written");
console.log(JSON.stringify(meta.stats, null, 2));

function png(rgb: Uint8Array, w: number, h: number): Uint8Array {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  const crcT = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  const chunk = (type: string, data: Uint8Array) => {
    const b = new Uint8Array(12 + data.length);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, data.length);
    b.set(new TextEncoder().encode(type), 4);
    b.set(data, 8);
    let c = 0xffffffff;
    for (let k = 4; k < 8 + data.length; k++) c = crcT[(c ^ b[k]!) & 0xff]! ^ (c >>> 8);
    dv.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
    return b;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 6 })), chunk("IEND", new Uint8Array())];
  const all = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) (all.set(p, o), (o += p.length));
  return all;
}
