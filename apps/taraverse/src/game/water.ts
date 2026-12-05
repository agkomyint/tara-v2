import { Constants, Effect, Mesh, RawTexture, Scene, ShaderMaterial, Texture, Vector3, VertexData } from "@babylonjs/core";
import { SKY_GLSL } from "./sky";
import { coastField, FIELD_HALF, FIELD_RES, OCEAN_GLSL, ocean, oceanVersion, surf, waveA, waveB } from "./waves";
import { WATER_Y } from "./terrain";

/** Square region covered by the baked coast field (also used by the minimap). */
export const MAP_HALF = FIELD_HALF;

/** LOD grid: one mesh, ~0.8 m cells under the camera growing smoothly to ~150 m cells at the 5 km horizon. */
const GRID_N = 320;
const GRID_R = 5000;
const GRID_A = 128 / GRID_R;
const SNAP = (GRID_R * GRID_A * 2) / GRID_N;

const vertex = `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
uniform float time;
uniform vec3 camPos;
varying vec2 vGrid;
varying vec3 vWorld;
${OCEAN_GLSL}
void main() {
  vec2 p = (world * vec4(position, 1.0)).xz;
  float dist = length(p - camPos.xz);
  float spacing = 0.8 + 0.045 * dist; // approximate local cell size of the LOD grid
  vec3 d = oceanDisplace(p, time, spacing * 4.0);
  vGrid = p;
  vWorld = vec3(p.x + d.x, WATER_Y + d.y, p.y + d.z);
  gl_Position = viewProjection * vec4(vWorld, 1.0);
}`;

const fragment = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
varying vec2 vGrid;
varying vec3 vWorld;
uniform float time;
uniform vec3 camPos;
uniform vec3 sunDir;
uniform vec3 moonDir;
uniform vec3 horizonCol;
uniform vec3 zenithCol;
uniform vec3 glowCol;
uniform float lightLevel;
uniform float sunAmt;
uniform float moonAmt;
uniform vec3 fogColor;
uniform vec2 fogRange;
uniform vec4 oceanP; // wind speed, wind direction, choppiness, -
uniform float pass;  // 0: transmittance (multiply), 1: light (add)
${OCEAN_GLSL}
${SKY_GLSL}

// Clear coastal sea water: red is absorbed within metres, blue travels furthest (per metre).
const vec3 SIGMA = vec3(0.42, 0.075, 0.05);
const vec3 WATER_COL = vec3(0.006, 0.075, 0.105); // light scattered back out of deep water

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}

// Animated cellular caustics: bright where the distances to the two nearest moving cell points match.
float causticLayer(vec2 p, float t) {
  vec2 g = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 h = hash2(g + o);
      vec2 r = o + 0.5 + 0.42 * sin(t + TAU * h) - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
  return exp(-(sqrt(d2) - sqrt(d1)) * 7.0);
}
float caustics(vec2 p, float t) {
  return causticLayer(p * 0.55, t * 0.9) * 0.6 + causticLayer(p * 0.9 + 3.1, t * 1.3) * 0.4;
}

void main() {
  vec3 toCam = camPos - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 p = vGrid;
  float fp = max(length(fwidth(p)), 0.02); // metres per pixel: drop detail finer than a pixel (no shimmer)

  // --- swell normal and Jacobian (crest compression) from the Gerstner set
  vec2 fs = fieldAt(p);
  float depthBase = WATER_Y - fs.x;
  vec3 N = vec3(0.0, 1.0, 0.0);
  float jxx = 1.0, jzz = 1.0, jxz = 0.0;
  for (int i = 0; i < WAVE_COUNT; i++) {
    vec4 A = waveA[i]; vec4 B = waveB[i];
    float fade = smoothstep(fp * 2.0, fp * 6.0, TAU / A.z);
    float a = A.w * damp(A.z, depthBase) * fade;
    float ph = A.z * dot(A.xy, p) - B.y * time + B.z;
    float s = sin(ph), c = cos(ph);
    float ka = A.z * a;
    N.xz -= A.xy * ka * c;
    N.y -= B.x * ka * s;
    jxx -= B.x * ka * A.x * A.x * s;
    jzz -= B.x * ka * A.y * A.y * s;
    jxz -= B.x * ka * A.x * A.y * s;
  }
  float jac = jxx * jzz - jxz * jxz;

  // --- surf: breaking waves that roll in along the shore distance
  float s0 = fs.y;
  vec2 e = vec2(1.5, 0.0);
  vec2 gradS = vec2(fieldAt(p + e.xy).y - fieldAt(p - e.xy).y, fieldAt(p + e.yx).y - fieldAt(p - e.yx).y) / 3.0;
  float a1 = 0.011 * p.x + 0.7, a2 = 0.017 * p.y - 0.013 * p.x, a3 = 0.023 * p.y + 0.019 * p.x + 2.1;
  vec2 gradDrift = vec2(1.3 * 0.011 * cos(a1) - 0.013 * cos(a2) + 0.6 * 0.019 * cos(a3), 0.017 * cos(a2) + 0.6 * 0.023 * cos(a3));
  float ph = surfPhase(p, s0, time);
  float prof = surfProfile(ph);
  float dProf = (surfProfile(ph + 0.06) - surfProfile(ph - 0.06)) / 0.12;
  float env = surfEnvelope(s0);
  float dEnv = surfEnvelope(s0 + 0.5) - surfEnvelope(s0 - 0.5);
  vec2 gradSurf = surf.x * (dEnv * (prof - surfMean(s0)) * gradS + env * dProf * (surf.y * gradS + gradDrift));
  N.xz -= gradSurf;

  // --- fine wind ripples (normal only), faded by pixel size
  vec2 wd = vec2(cos(oceanP.y), sin(oceanP.y));
  float windK = smoothstep(1.0, 8.0, oceanP.x);
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    float L = 5.0 * pow(0.73, fi);
    float k = TAU / L;
    float ang = oceanP.y + 1.2 * sin(fi * 2.399 + 0.3);
    vec2 d = vec2(cos(ang), sin(ang));
    float fade = smoothstep(fp * 2.0, fp * 8.0, L);
    float slope = (0.05 + 0.07 * windK) * fade;
    N.xz -= d * slope * cos(k * dot(d, p) - sqrt(9.81 * k) * time + fi * 1.7);
  }
  N = normalize(N);

  float surfaceY = vWorld.y;
  float depth = max(surfaceY - fieldAt(p).x, 0.0);
  bool under = camPos.y < surfaceY;
  float light = lightLevel;
  vec3 sunCol = mix(vec3(1.0, 0.62, 0.38), vec3(1.0, 0.95, 0.86), smoothstep(0.0, 0.35, sunDir.y));

  // --- foam: whitecaps where the crests are compressed, breakers in the surf zone, lace at the waterline
  float wc = smoothstep(0.75, 0.3, jac) * smoothstep(3.0, 10.0, oceanP.x);
  float dc = fract(ph / TAU); // time since the last breaker passed (0..1)
  float zone = smoothstep(surf.w * 3.5, surf.w * 0.6, s0) * smoothstep(-9.0, -1.0, s0);
  float breaker = zone * min(1.0, env * 1.6) * (smoothstep(0.9, 1.0, dc) + exp(-dc * 5.0) * 0.9);
  float lace = smoothstep(0.45, 0.0, depth) * 0.85;
  float amt = clamp(wc + breaker + lace, 0.0, 1.3);
  vec2 flow = wd * time * 0.25 - gradS * time * 0.4;
  float tex = fbm(p * 0.45 + flow + fbm(p * 0.13 - flow * 0.3) * 1.5);
  float foam = clamp((amt - (1.0 - tex) * 0.9) * 2.2, 0.0, 1.0);
  foam *= 1.0 - smoothstep(600.0, 1500.0, dist);

  float f = clamp((dist - fogRange.x) / (fogRange.y - fogRange.x), 0.0, 1.0);

  if (under) {
    // Looking up from below: Snell's window, total internal reflection outside it, murk with distance.
    vec3 Nd = -N;
    float c = max(dot(Nd, V), 0.0);
    float sinT2 = 1.777 * (1.0 - c * c);
    vec3 Tcam = exp(-SIGMA * dist * 0.6);
    vec3 murk = WATER_COL * light * 2.2;
    if (pass < 0.5) {
      float trans = sinT2 >= 1.0 ? 0.0 : (1.0 - (0.02 + 0.98 * pow(1.0 - sqrt(1.0 - sinT2), 5.0)));
      gl_FragColor = vec4(Tcam * trans * (1.0 - foam), 0.0);
    } else {
      vec3 col = (sinT2 >= 1.0 ? murk : murk * (1.0 - Tcam)) + vec3(0.8, 0.9, 1.0) * foam * light * 0.5;
      gl_FragColor = vec4(col, 0.0);
    }
    return;
  }

  // keep the normal facing the viewer at grazing angles
  float ndvRaw = dot(N, V);
  if (ndvRaw < 0.03) N = normalize(N + V * (0.03 - ndvRaw));
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  // view ray refracted into the water: path length to the floor + the sunlight's way down
  float cosT = sqrt(max(0.0, 1.0 - (1.0 - ndv * ndv) / 1.777));
  float path = depth / max(cosT, 0.15) + depth;
  vec3 T = exp(-SIGMA * path);
  T *= 1.0 - smoothstep(300.0, 500.0, dist); // past the streamed terrain the floor isn't drawn: go opaque

  if (pass < 0.5) {
    // Transmittance pass: darkens and tints whatever is under the surface (sea floor, sunk cars).
    vec3 refr = refract(-V, N, 0.75);
    vec2 floorP = p + refr.xz / max(-refr.y, 0.25) * depth;
    float caus = caustics(floorP, time) * sunAmt * smoothstep(0.0, 0.8, depth) * exp(-depth * 0.12) * 1.4;
    vec3 m = T * (1.0 - F) * (1.0 - foam) * (1.0 + caus * vec3(0.9, 1.0, 0.95));
    gl_FragColor = vec4(m * (1.0 - f), 0.0);
    return;
  }

  // Light pass: what the water itself sends to the eye.
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 refl = skyBase(R, sunDir, horizonCol, zenithCol, glowCol);
  refl += vec3(0.4, 0.5, 0.8) * pow(max(dot(R, moonDir), 0.0), 60.0) * 0.4 * moonAmt;

  float shin = mix(1400.0, 160.0, smoothstep(30.0, 900.0, dist));
  float spec = pow(max(dot(R, sunDir), 0.0), shin) * (shin * 0.012) + pow(max(dot(R, sunDir), 0.0), 90.0) * 0.25;
  vec3 glint = sunCol * spec * sunAmt * 2.0 + vec3(0.6, 0.7, 1.0) * pow(max(dot(R, moonDir), 0.0), 600.0) * 3.0 * moonAmt;

  float crest = clamp((surfaceY - WATER_Y) * 0.8, 0.0, 1.0);
  float back = pow(max(dot(-V, sunDir), 0.0), 4.0);
  vec3 sss = vec3(0.02, 0.24, 0.2) * (back * crest * 1.6 + 0.12 * crest) * sunAmt;
  vec3 body = WATER_COL * (0.35 + 0.65 * max(dot(N, sunDir), 0.0)) * (1.0 - T) * light * 3.0 + sss;

  float diffuse = 0.55 + 0.45 * max(dot(N, sunDir), 0.0);
  vec3 foamCol = vec3(0.92, 0.96, 1.0) * (0.12 + 0.88 * light) * diffuse;

  vec3 col = (body * (1.0 - F) + refl * F) * (1.0 - foam) + glint * (1.0 - foam) + foamCol * foam;
  col = col * (1.0 - f) + fogColor * f;
  gl_FragColor = vec4(col, 0.0);
}`;

Effect.ShadersStore["oceanVertexShader"] = vertex;
Effect.ShadersStore["oceanFragmentShader"] = fragment;

/** The LOD grid: uniform near the centre, cells growing with the 5th power toward the horizon. */
function buildGrid(scene: Scene): Mesh {
  const n = GRID_N + 1;
  const pos = new Float32Array(n * n * 3);
  const coord = (i: number) => {
    const u = -1 + (2 * i) / GRID_N;
    return GRID_R * (GRID_A * u + (1 - GRID_A) * Math.sign(u) * Math.abs(u) ** 5);
  };
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 3;
      pos[k] = coord(i);
      pos[k + 2] = coord(j);
    }
  const idx = new Uint32Array(GRID_N * GRID_N * 6);
  let o = 0;
  for (let j = 0; j < GRID_N; j++)
    for (let i = 0; i < GRID_N; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx.set([a, c, b, b, c, d], o);
      o += 6;
    }
  const mesh = new Mesh("water", scene);
  const vd = new VertexData();
  vd.positions = pos;
  vd.indices = idx;
  vd.applyToMesh(mesh);
  return mesh;
}

export class Water {
  /** Transmittance pass (drawn first). */
  readonly mesh: Mesh;
  /** Light pass, sharing the same geometry. */
  private light: Mesh;
  private mats: ShaderMaterial[] = [];
  private version = -1;
  private fog: [number, number] = [0, 0];
  private wasUnder = false;
  private fieldTex: RawTexture;

  constructor(scene: Scene, fogColor: readonly [number, number, number], fogRange: [number, number]) {
    this.mesh = buildGrid(scene);
    this.light = this.mesh.clone("waterLight");
    const field = this.fieldTex = RawTexture.CreateRGBATexture(coastField(), FIELD_RES, FIELD_RES, scene, false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT);
    field.wrapU = field.wrapV = Texture.CLAMP_ADDRESSMODE;

    [this.mesh, this.light].forEach((mesh, k) => {
      mesh.isPickable = false;
      mesh.alwaysSelectAsActiveMesh = true;
      mesh.alphaIndex = 1 + k; // transmittance first, then light
      const mat = new ShaderMaterial(k ? "oceanLight" : "oceanTrans", scene, { vertex: "ocean", fragment: "ocean" }, {
        attributes: ["position"],
        uniforms: [
          "world", "viewProjection", "time", "camPos", "sunDir", "moonDir", "horizonCol", "zenithCol", "glowCol", "lightLevel",
          "sunAmt", "moonAmt", "fogColor", "fogRange", "mapInfo", "waveA", "waveB", "surf", "oceanP", "pass",
        ],
        samplers: ["fieldTex"],
        needAlphaBlending: true,
      });
      mat.setTexture("fieldTex", field);
      mat.setVector3("mapInfo", new Vector3(-FIELD_HALF, -FIELD_HALF, FIELD_HALF * 2));
      mat.setFloat("pass", k);
      mat.setVector3("fogColor", new Vector3(...fogColor));
      mat.backFaceCulling = false;
      mat.alphaMode = k ? Constants.ALPHA_ONEONE : Constants.ALPHA_MULTIPLY;
      mat.disableDepthWrite = true;
      mesh.material = mat;
      this.mats.push(mat);
    });
    this.setFogRange(fogRange[0], fogRange[1]);
  }

  private each(fn: (m: ShaderMaterial) => void): void {
    for (const m of this.mats) fn(m);
  }

  setSky(sun: Vector3, moon: Vector3, horizon: number[], zenith: number[], glow: number[], light: number, sunAmt: number, moonAmt: number): void {
    const fog = new Vector3(horizon[0]!, horizon[1]!, horizon[2]!);
    this.each((m) => {
      m.setVector3("sunDir", sun);
      m.setVector3("moonDir", moon);
      m.setArray3("horizonCol", horizon);
      m.setArray3("zenithCol", zenith);
      m.setArray3("glowCol", glow);
      m.setFloat("lightLevel", light);
      m.setFloat("sunAmt", sunAmt);
      m.setFloat("moonAmt", moonAmt);
      m.setVector3("fogColor", fog);
    });
  }

  /** Land fog is short; the sea fades out much further so an elevated view still shows open ocean to the horizon. */
  setFogRange(near: number, far: number): void {
    this.fog = [near, far];
    this.each((m) => m.setVector2("fogRange", { x: near, y: far * 1.3 } as never));
  }

  /** Below the surface: short murky fog in the given colour (call after setSky each frame); null restores the sea fog. */
  setUnderwater(color: { r: number; g: number; b: number } | null): void {
    if (color) this.each((m) => { m.setVector3("fogColor", new Vector3(color.r, color.g, color.b)); m.setVector2("fogRange", { x: 0, y: 45 } as never); });
    else if (this.wasUnder) this.setFogRange(this.fog[0], this.fog[1]);
    this.wasUnder = !!color;
  }

  /** Re-bakes the shore field around the current origin (after a rebase or once the height tiles arrive). */
  refreshField(): void {
    this.fieldTex.update(coastField(true));
  }

  update(time: number, cam: Vector3): void {
    const cx = Math.round(cam.x / SNAP) * SNAP;
    const cz = Math.round(cam.z / SNAP) * SNAP;
    this.mesh.position.set(cx, WATER_Y, cz);
    this.light.position.set(cx, WATER_Y, cz);
    const fresh = this.version !== oceanVersion;
    this.version = oceanVersion;
    this.each((m) => {
      m.setFloat("time", time);
      m.setVector3("camPos", cam);
      if (fresh) {
        m.setArray4("waveA", Array.from(waveA));
        m.setArray4("waveB", Array.from(waveB));
        m.setVector4("surf", { x: surf[0]!, y: surf[1]!, z: surf[2]!, w: surf[3]! } as never);
        m.setVector4("oceanP", { x: ocean.windSpeed, y: ocean.windDir, z: ocean.choppiness, w: 0 } as never);
      }
    });
  }
}
