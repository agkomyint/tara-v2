import { Color3, DirectionalLight, Effect, HemisphericLight, Mesh, MeshBuilder, Scene, ShaderMaterial, Vector3 } from "@babylonjs/core";
import type { Water } from "./water";

/** Real seconds for one full 24 h cycle. */
export const DAY_LENGTH = 480;

/** Shared GLSL: gradient sky + sun halo, used by the sky dome and by the water's reflections so they match. */
export const SKY_GLSL = `
vec3 skyBase(vec3 dir, vec3 sunDir, vec3 horizon, vec3 zenith, vec3 glow) {
  float h = clamp(dir.y, 0.0, 1.0);
  vec3 col = mix(horizon, zenith, pow(h, 0.5));
  float sd = max(dot(dir, sunDir), 0.0);
  col += glow * pow(sd, 5.0) * 0.32 * exp(-h * 3.0);   // wide horizon glow toward the sun
  col += glow * pow(sd, 48.0) * 0.55;                  // tight halo
  return col;
}`;

Effect.ShadersStore["skyVertexShader"] = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}`;

Effect.ShadersStore["skyFragmentShader"] = `
precision highp float;
varying vec3 vDir;
uniform vec3 sunDir;
uniform vec3 moonDir;
uniform vec3 horizonCol;
uniform vec3 zenithCol;
uniform vec3 glowCol;
uniform vec3 cloudLit;
uniform float night;
uniform float time;
${SKY_GLSL}

float hash13(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float hash12(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.3; a *= 0.5; }
  return s;
}

void main() {
  vec3 dir = normalize(vDir);
  vec3 col = skyBase(dir, sunDir, horizonCol, zenithCol, glowCol);
  float up = smoothstep(0.0, 0.2, dir.y);

  // Stars: twinkling points + a faint milky-way band.
  if (night > 0.01 && dir.y > 0.0) {
    vec3 p = dir * 90.0;
    vec3 id = floor(p);
    vec3 f = fract(p) - 0.5;
    float h = hash13(id);
    float star = step(0.975, h) * smoothstep(0.3, 0.0, length(f));
    star *= 0.55 + 0.45 * sin(time * (2.0 + h * 4.0) + h * 60.0);
    vec3 starCol = mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.85, 0.65), fract(h * 91.7));
    vec3 n = normalize(vec3(0.3, 0.8, -0.5));
    float band = exp(-pow(dot(dir, n) * 3.2, 2.0));
    float dust = fbm(dir.xz * 7.0 + dir.y * 3.0);
    col += (starCol * star * 1.6 + vec3(0.35, 0.4, 0.7) * band * dust * 0.16) * night * up;
  }

  // Moon: bright disc with soft craters and a halo.
  float md = dot(dir, moonDir);
  if (md > 0.99) {
    vec3 t = normalize(cross(moonDir, vec3(0.0, 0.0, 1.0)));
    vec3 b = cross(t, moonDir);
    vec2 uv = vec2(dot(dir, t), dot(dir, b)) / 0.05;
    float r = length(uv);
    float disc = 1.0 - smoothstep(0.92, 1.0, r);
    float crater = fbm(uv * 3.0 + 4.0);
    vec3 moon = mix(vec3(0.62, 0.64, 0.7), vec3(1.0, 0.98, 0.9), crater) * (0.9 - 0.25 * smoothstep(0.35, 0.7, vnoise(uv * 2.0 + 9.0)));
    col = mix(col, moon * 1.6, disc * (1.0 - night * 0.0));
  }
  col += vec3(0.45, 0.55, 0.85) * pow(max(md, 0.0), 90.0) * 0.5 * night;

  // Sun disc.
  float sd = dot(dir, sunDir);
  col += vec3(1.0, 0.93, 0.8) * smoothstep(0.9990, 0.9996, sd) * 5.0 * smoothstep(-0.05, 0.1, sunDir.y);

  // Clouds: two drifting fbm layers projected onto a plane overhead.
  if (dir.y > 0.01) {
    vec2 uv = dir.xz / (dir.y + 0.18) * 1.3 + vec2(time * 0.012, time * 0.004);
    float d = fbm(uv);
    float cover = smoothstep(0.5, 0.78, d + 0.12 * fbm(uv * 3.0 + 5.0));
    float shade = fbm(uv + sunDir.xz * 0.12);
    float lit = clamp(0.55 + (d - shade) * 3.0, 0.2, 1.1);
    vec3 cc = cloudLit * lit;
    cc += glowCol * pow(max(sd, 0.0), 6.0) * 0.5 * (1.0 - cover * 0.5); // sun-lit edges
    col = mix(col, cc, cover * smoothstep(0.01, 0.22, dir.y) * 0.92);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

type V3 = [number, number, number];
interface Stop {
  e: number; // sun elevation (sin of altitude)
  horizon: V3;
  zenith: V3;
  glow: V3;
  cloud: V3;
  hemi: number;
  hemiCol: V3;
}
const STOPS: Stop[] = [
  { e: -0.3, horizon: [0.02, 0.035, 0.08], zenith: [0.004, 0.008, 0.03], glow: [0, 0, 0], cloud: [0.05, 0.06, 0.11], hemi: 0.34, hemiCol: [0.45, 0.55, 1.0] },
  { e: -0.1, horizon: [0.11, 0.09, 0.2], zenith: [0.02, 0.03, 0.1], glow: [0.35, 0.15, 0.2], cloud: [0.2, 0.15, 0.25], hemi: 0.38, hemiCol: [0.6, 0.6, 0.95] },
  { e: -0.01, horizon: [0.9, 0.42, 0.3], zenith: [0.12, 0.16, 0.38], glow: [1.0, 0.45, 0.2], cloud: [1.0, 0.5, 0.4], hemi: 0.4, hemiCol: [1, 0.78, 0.7] },
  { e: 0.07, horizon: [0.96, 0.7, 0.5], zenith: [0.2, 0.32, 0.62], glow: [1.0, 0.62, 0.3], cloud: [1.0, 0.72, 0.55], hemi: 0.55, hemiCol: [1, 0.9, 0.85] },
  { e: 0.22, horizon: [0.78, 0.8, 0.86], zenith: [0.2, 0.4, 0.75], glow: [1.0, 0.8, 0.55], cloud: [1.0, 0.95, 0.9], hemi: 0.66, hemiCol: [1, 1, 1] },
  { e: 0.55, horizon: [0.72, 0.82, 0.92], zenith: [0.2, 0.43, 0.8], glow: [1.0, 0.82, 0.58], cloud: [1.0, 1.0, 1.0], hemi: 0.7, hemiCol: [1, 1, 1] },
];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Day / night cycle: moves the sun and moon, recolours sky, fog, lights and water. */
export class Sky {
  hours = 12;
  /** Time multiplier: 1 = a full day in DAY_LENGTH seconds, 0 = paused. */
  speed = 1;
  readonly sunDir = new Vector3(0, 1, 0);
  readonly moonDir = new Vector3(0, -1, 0);
  readonly horizon = new Color3(0.72, 0.82, 0.92);
  /** 0.14 (night) .. 1 (day) */
  lightLevel = 1;
  readonly mat: ShaderMaterial;
  readonly sun: DirectionalLight;
  private moon: DirectionalLight;
  private hemi: HemisphericLight;
  private time = 0;

  constructor(scene: Scene, private water: Water, startHours: number) {
    this.hours = startHours;
    const dome = MeshBuilder.CreateSphere("sky", { diameter: 1600, segments: 24 }, scene);
    this.mat = new ShaderMaterial("skyMat", scene, { vertex: "sky", fragment: "sky" }, {
      attributes: ["position"],
      uniforms: ["worldViewProjection", "sunDir", "moonDir", "horizonCol", "zenithCol", "glowCol", "cloudLit", "night", "time"],
    });
    this.mat.backFaceCulling = false;
    this.mat.disableDepthWrite = true;
    dome.material = this.mat;
    dome.infiniteDistance = true;
    dome.isPickable = false;
    dome.applyFog = false;
    dome.renderingGroupId = 0;

    this.hemi = new HemisphericLight("hemi", new Vector3(0, 1, 0), scene);
    this.sun = new DirectionalLight("sun", new Vector3(0, -1, 0), scene);
    this.moon = new DirectionalLight("moon", new Vector3(0, -1, 0), scene);
    this.update(0);
  }

  setTime(h: number): void {
    this.hours = ((h % 24) + 24) % 24;
    this.update(0);
  }

  update(dt: number): void {
    this.time += dt;
    this.hours = (this.hours + (dt * 24 * this.speed) / DAY_LENGTH) % 24;
    // Sun travels east -> overhead -> west on a path tilted toward +z; sunrise at 06:00, sunset at 18:00.
    const a = ((this.hours - 6) / 24) * Math.PI * 2;
    this.sunDir.set(Math.cos(a) * 0.85, Math.sin(a), Math.cos(a) * 0.5).normalize();
    this.moonDir.copyFrom(this.sunDir).scaleInPlace(-1);
    const e = this.sunDir.y;

    // Interpolate the keyframes by sun elevation.
    let i = 0;
    while (i < STOPS.length - 2 && e > STOPS[i + 1]!.e) i++;
    const s0 = STOPS[i]!, s1 = STOPS[i + 1]!;
    const t = Math.min(1, Math.max(0, (e - s0.e) / (s1.e - s0.e)));
    const horizon = mix3(s0.horizon, s1.horizon, t);
    const zenith = mix3(s0.zenith, s1.zenith, t);
    const glow = mix3(s0.glow, s1.glow, t);
    const cloud = mix3(s0.cloud, s1.cloud, t);
    const hemiCol = mix3(s0.hemiCol, s1.hemiCol, t);
    const hemiInt = lerp(s0.hemi, s1.hemi, t);
    const night = 1 - smooth(-0.2, -0.02, e);
    const wSun = smooth(-0.05, 0.12, e);
    const wMoon = (1 - smooth(-0.05, 0.1, e)) * smooth(0.0, 0.25, this.moonDir.y);
    this.lightLevel = lerp(0.14, 1, smooth(-0.14, 0.35, e));

    this.horizon.set(horizon[0], horizon[1], horizon[2]);
    const m = this.mat;
    m.setVector3("sunDir", this.sunDir);
    m.setVector3("moonDir", this.moonDir);
    m.setArray3("horizonCol", horizon);
    m.setArray3("zenithCol", zenith);
    m.setArray3("glowCol", glow);
    m.setArray3("cloudLit", cloud);
    m.setFloat("night", night);
    m.setFloat("time", this.time);

    this.hemi.intensity = hemiInt;
    this.hemi.diffuse.set(hemiCol[0], hemiCol[1], hemiCol[2]);
    this.hemi.groundColor.set(0.35 * hemiCol[0], 0.38 * hemiCol[1], 0.4 * hemiCol[2]);
    this.sun.direction.copyFrom(this.sunDir).scaleInPlace(-1);
    this.sun.intensity = 0.9 * wSun;
    const warm = smooth(0.05, 0.4, e);
    this.sun.diffuse.set(1, lerp(0.55, 0.96, warm), lerp(0.3, 0.88, warm));
    this.moon.direction.copyFrom(this.moonDir).scaleInPlace(-1);
    this.moon.intensity = 0.55 * wMoon;
    this.moon.diffuse.set(0.55, 0.68, 1);

    this.water.setSky(this.sunDir, this.moonDir, horizon, zenith, glow, this.lightLevel, wSun, wMoon);
  }
}
