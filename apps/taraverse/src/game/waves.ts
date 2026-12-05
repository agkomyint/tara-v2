import { baseHeightAt, WATER_Y } from "./terrain";

/**
 * The ocean model. One description of the sea feeds both the GPU (water.ts draws it) and the CPU
 * (buoyancy, swimming, the underwater check), so what you see is what floats you.
 *
 *  - Open-sea swell: a sum of Gerstner waves sampled from a JONSWAP wind-sea spectrum
 *    (wind speed / direction set the wave lengths, heights and spread; choppiness sharpens crests).
 *  - Depth: every wave loses height as the sea floor rises under it (long waves feel the bottom first).
 *  - Shore: a baked signed distance to the coastline drives breaking waves that roll in toward the beach
 *    from every direction, steepen, break into foam and wash up the sand.
 */

export interface OceanSettings {
  /** Wind speed in m/s: 3-5 calm, 6-10 moderate, 12+ rough. */
  windSpeed: number;
  /** Direction the wind blows toward, radians (0 = +x). */
  windDir: number;
  /** Crest sharpness 0..1.5. */
  choppiness: number;
  /** Overall swell height multiplier. */
  amplitude: number;
  /** Height of the breaking waves at the shore, metres. */
  surfHeight: number;
  /** Seconds between breaking waves. */
  surfPeriod: number;
}

export const ocean: OceanSettings = { windSpeed: 7, windDir: 0.5, choppiness: 1, amplitude: 0.6, surfHeight: 0.7, surfPeriod: 7 };

const G = 9.81;
export const WAVE_COUNT = 12;

/** Packed wave table: A = (dirX, dirZ, k, amp), B = (Gerstner Q, omega, phase, 0). */
export const waveA = new Float32Array(WAVE_COUNT * 4);
export const waveB = new Float32Array(WAVE_COUNT * 4);
/** Surf: (height, k, omega, break distance). */
export const surf = new Float32Array(4);
/** Bumped whenever the waves are regenerated, so materials know to re-upload. */
export let oceanVersion = 0;

/** Rebuilds the wave table from the settings. Cheap; call after changing `ocean`. */
export function setOcean(patch: Partial<OceanSettings> = {}): void {
  Object.assign(ocean, patch);
  const U = Math.max(1, ocean.windSpeed);
  const wp = (0.855 * G) / U; // spectral peak frequency (rad/s)
  const lo = 0.75, hi = 4.5;
  const step = Math.log(hi / lo) / (WAVE_COUNT - 1);
  const alpha = 0.0081, gamma = 3.3;
  for (let i = 0; i < WAVE_COUNT; i++) {
    const w = wp * lo * Math.exp(step * i);
    const dw = w * step;
    const sigma = w <= wp ? 0.07 : 0.09;
    const r = Math.exp(-((w - wp) ** 2) / (2 * sigma * sigma * wp * wp));
    const S = ((alpha * G * G) / w ** 5) * Math.exp(-1.25 * (wp / w) ** 4) * gamma ** r; // JONSWAP
    const amp = Math.sqrt(2 * S * dw) * ocean.amplitude;
    const k = (w * w) / G;
    // shorter waves spread wider around the wind; a fixed golden-ratio sequence keeps it deterministic
    const spread = (((i * 0.618034) % 1) * 2 - 1) * (0.35 + 0.75 * (i / WAVE_COUNT));
    const th = ocean.windDir + spread;
    const q = amp > 1e-6 ? (0.85 * ocean.choppiness) / (k * amp * WAVE_COUNT) : 0; // horizontal travel = q·a; sum of k·q·a < 1 so crests never loop
    waveA.set([Math.cos(th), Math.sin(th), k, amp], i * 4);
    waveB.set([q, w, i * 2.17, 0], i * 4);
  }
  const sw = (Math.PI * 2) / Math.max(3, ocean.surfPeriod);
  const sk = (Math.PI * 2) / 24; // surf wavelength ~24 m (shallow water slows and shortens waves)
  surf.set([ocean.surfHeight, sk, sw, 9]);
  oceanVersion++;
}
setOcean();

// ---------------------------------------------------------------------------------------------
// Coast field: terrain height + signed distance to the shoreline (+ in the water, - on land).

export const FIELD_HALF = 1280; // covers the area around the local origin (re-baked when the origin moves)
export const FIELD_RES = 640;
const CELL = (FIELD_HALF * 2) / FIELD_RES;
let field: Float32Array | null = null; // RGBA per texel: height, shore distance, 0, 1

function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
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
    d[q] = (q - v[k]!) ** 2 + f[v[k]!]!;
  }
}

/** Euclidean distance (in cells) from every cell to the nearest cell where `seed` is true. */
function distanceTo(seed: (i: number) => boolean): Float64Array {
  const N = FIELD_RES;
  const g = new Float64Array(N * N);
  for (let i = 0; i < N * N; i++) g[i] = seed(i) ? 0 : 1e12;
  const f = new Float64Array(N), d = new Float64Array(N), v = new Int32Array(N), z = new Float64Array(N + 1);
  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) f[y] = g[y * N + x]!;
    edt1d(f, N, d, v, z);
    for (let y = 0; y < N; y++) g[y * N + x] = d[y]!;
  }
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) f[x] = g[y * N + x]!;
    edt1d(f, N, d, v, z);
    for (let x = 0; x < N; x++) g[y * N + x] = Math.sqrt(d[x]!);
  }
  return g;
}

/** Bakes (once per origin) the coast field shared by the water shader and the CPU wave sampler. */
export function coastField(rebuild = false): Float32Array {
  if (field && !rebuild) return field;
  const N = FIELD_RES;
  const h = new Float32Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) h[j * N + i] = baseHeightAt(-FIELD_HALF + (i + 0.5) * CELL, -FIELD_HALF + (j + 0.5) * CELL);
  const land = distanceTo((i) => h[i]! > WATER_Y);
  const sea = distanceTo((i) => h[i]! <= WATER_Y);
  let s = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) s[i] = h[i]! > WATER_Y ? -(sea[i]! - 0.5) * CELL : (land[i]! - 0.5) * CELL;
  // soften the creases where distances from two coasts meet (bays, the causeway)
  for (let pass = 0; pass < 3; pass++) {
    const o = new Float32Array(N * N);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        let sum = 0, n = 0;
        for (let dj = -2; dj <= 2; dj++)
          for (let di = -2; di <= 2; di++) {
            const x = i + di, y = j + dj;
            if (x < 0 || y < 0 || x >= N || y >= N) continue;
            sum += s[y * N + x]!;
            n++;
          }
        o[j * N + i] = sum / n;
      }
    s = o;
  }
  field = new Float32Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    field[i * 4] = h[i]!;
    field[i * 4 + 1] = Math.min(400, Math.max(-60, s[i]!));
    field[i * 4 + 3] = 1;
  }
  return field;
}

/** Bilinear coast-field sample: [terrain height, shore distance]. Matches `fieldAt` in GLSL. */
function fieldAt(x: number, z: number): [number, number] {
  const f = coastField();
  const N = FIELD_RES;
  const u = (x + FIELD_HALF) / CELL - 0.5, v = (z + FIELD_HALF) / CELL - 0.5;
  if (u < 0 || v < 0 || u > N - 1 || v > N - 1) return [-16, 400];
  const i = Math.floor(u), j = Math.floor(v);
  const fx = u - i, fz = v - j;
  const i1 = Math.min(N - 1, i + 1), j1 = Math.min(N - 1, j + 1);
  const at = (a: number, b: number, c: number) => f[(b * N + a) * 4 + c]!;
  const mix = (c: number) => {
    const top = at(i, j, c) + (at(i1, j, c) - at(i, j, c)) * fx;
    const bot = at(i, j1, c) + (at(i1, j1, c) - at(i, j1, c)) * fx;
    return top + (bot - top) * fz;
  };
  return [mix(0), mix(1)];
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Depth damping for a wave of wavenumber k over water `depth` m deep. */
const damp = (k: number, depth: number) => 1 - Math.exp(-Math.max(0, depth) * k * 1.4 - 0.05);

/** Breaker profile over one wave period: a sharp crest, a steep front and a long gentle back. */
export function surfProfile(ph: number): number {
  const d = ph / (Math.PI * 2) - Math.floor(ph / (Math.PI * 2)); // 0 at the crest, rising toward 1 before the next
  const back = Math.exp(-3.5 * d);
  const t = Math.min(1, Math.max(0, (d - 0.82) / 0.18));
  return back + (1 - back) * t * t * (3 - 2 * t);
}
/** Breakers arrive in sets: a slow phase drift along the coast so crests aren't perfect contour lines. */
const surfDrift = (x: number, z: number) => 1.3 * Math.sin(0.011 * x + 0.7) + Math.sin(0.017 * z - 0.013 * x) + 0.6 * Math.sin(0.023 * z + 0.019 * x + 2.1);
/** Surf envelope by shore distance: builds over the shelf, peaks just before breaking, washes up the beach. */
export function surfEnvelope(s: number): number {
  const brk = surf[3]!;
  return smoothstep(80, 18, s) * (0.55 + 0.45 * smoothstep(0, brk, s)) * Math.exp(Math.min(0, s) / 5);
}

/** Out at sea the surf oscillates about the still level; on the beach it only surges up (swash). */
const surfMean = (s: number) => 0.3 * smoothstep(-2, 4, s);

/** Surface height at (x, z) and time t, matching the vertex shader. */
export function waterHeight(x: number, z: number, t: number): number {
  const [th, s] = fieldAt(x, z);
  const depth = WATER_Y - th;
  // Gerstner waves move vertices sideways; invert that with two fixed-point steps.
  let px = x, pz = z;
  for (let it = 0; it < 2; it++) {
    let ox = 0, oz = 0;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const dx = waveA[i * 4]!, dz = waveA[i * 4 + 1]!, k = waveA[i * 4 + 2]!, a = waveA[i * 4 + 3]!;
      const q = waveB[i * 4]!, w = waveB[i * 4 + 1]!, p0 = waveB[i * 4 + 2]!;
      const c = Math.cos(k * (dx * px + dz * pz) - w * t + p0) * q * a * damp(k, depth) * k;
      ox += dx * c / k;
      oz += dz * c / k;
    }
    px = x - ox;
    pz = z - oz;
  }
  let y = 0;
  for (let i = 0; i < WAVE_COUNT; i++) {
    const dx = waveA[i * 4]!, dz = waveA[i * 4 + 1]!, k = waveA[i * 4 + 2]!, a = waveA[i * 4 + 3]!;
    const w = waveB[i * 4 + 1]!, p0 = waveB[i * 4 + 2]!;
    y += a * damp(k, depth) * Math.sin(k * (dx * px + dz * pz) - w * t + p0);
  }
  const ph = surf[1]! * s + surf[2]! * t + surfDrift(x, z);
  y += surf[0]! * surfEnvelope(s) * (surfProfile(ph) - surfMean(s));
  return WATER_Y + y;
}

/** GLSL twins of the functions above. Needs uniforms waveA/waveB/surf/mapInfo and sampler fieldTex. */
export const OCEAN_GLSL = `
#define WAVE_COUNT ${WAVE_COUNT}
uniform vec4 waveA[WAVE_COUNT];
uniform vec4 waveB[WAVE_COUNT];
uniform vec4 surf;
uniform vec3 mapInfo; // minX, minZ, size
uniform sampler2D fieldTex;
const float WATER_Y = ${WATER_Y.toFixed(3)};
const float TAU = 6.2831853;

vec2 fieldAt(vec2 p) {
  float N = ${FIELD_RES}.0;
  vec2 uv = (p - mapInfo.xy) / mapInfo.z * N - 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > N - 1.0 || uv.y > N - 1.0) return vec2(-16.0, 400.0);
  vec2 i = floor(uv), f = uv - i;
  vec2 s = vec2(1.0 / N);
  vec2 b = (i + 0.5) * s;
  vec2 a00 = texture2D(fieldTex, b).rg;
  vec2 a10 = texture2D(fieldTex, b + vec2(s.x, 0.0)).rg;
  vec2 a01 = texture2D(fieldTex, b + vec2(0.0, s.y)).rg;
  vec2 a11 = texture2D(fieldTex, b + s).rg;
  return mix(mix(a00, a10, f.x), mix(a01, a11, f.x), f.y);
}
float damp(float k, float depth) { return 1.0 - exp(-max(0.0, depth) * k * 1.4 - 0.05); }
float surfProfile(float ph) {
  float d = fract(ph / TAU);
  float back = exp(-3.5 * d);
  return mix(back, 1.0, smoothstep(0.82, 1.0, d));
}
float surfDrift(vec2 p) {
  return 1.3 * sin(0.011 * p.x + 0.7) + sin(0.017 * p.y - 0.013 * p.x) + 0.6 * sin(0.023 * p.y + 0.019 * p.x + 2.1);
}
float surfEnvelope(float s) {
  return smoothstep(80.0, 18.0, s) * (0.55 + 0.45 * smoothstep(0.0, surf.w, s)) * exp(min(0.0, s) / 5.0);
}
float surfMean(float s) { return 0.3 * smoothstep(-2.0, 4.0, s); }
float surfPhase(vec2 p, float s, float t) { return surf.y * s + surf.z * t + surfDrift(p); }

/** Displacement of the flat-sea point p. fade(i) drops waves too short for the local mesh/pixel size. */
vec3 oceanDisplace(vec2 p, float t, float minLen) {
  vec2 fs = fieldAt(p);
  float depth = WATER_Y - fs.x;
  vec3 d = vec3(0.0);
  for (int i = 0; i < WAVE_COUNT; i++) {
    vec4 A = waveA[i]; vec4 B = waveB[i];
    float fade = smoothstep(minLen, minLen * 2.0, TAU / A.z);
    float a = A.w * damp(A.z, depth) * fade;
    float ph = A.z * dot(A.xy, p) - B.y * t + B.z;
    float c = cos(ph);
    d.xz += A.xy * (B.x * a * c);
    d.y += a * sin(ph);
  }
  d.y += surf.x * surfEnvelope(fs.y) * (surfProfile(surfPhase(p, fs.y, t)) - surfMean(fs.y));
  return d;
}
`;
