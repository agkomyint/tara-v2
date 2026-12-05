import {
  Color3,
  MaterialPluginBase,
  Mesh,
  Scene,
  StandardMaterial,
  Vector3,
  Vector4,
  VertexData,
  type Material,
  type UniformBuffer,
} from "@babylonjs/core";
import {
  groundColor,
  mapHalf,
  origin,
  overviewCell,
  overviewRaw,
  overviewSize,
  requestTiles,
  tileData,
  tileOf,
  tileOrigin,
  tileSize,
} from "./terrain";

/**
 * Terrain beyond the detailed chunks, so the whole island is visible: Mauna Kea from Hilo, the coast from a summit.
 *  - mid: one mesh per 2 km height tile (32 m), 5x5 tiles around the player.
 *  - far: the whole island from the overview at 256 m.
 * Each layer cuts a hole (fragment discard) where the finer layer is fully built, and sits slightly lower so
 * the finer layer wins wherever they overlap while streaming.
 */

/** Discards fragments inside a world-space XZ rectangle. */
class HolePlugin extends MaterialPluginBase {
  rect = new Vector4(0, 0, 0, 0);
  constructor(material: Material) {
    super(material, "TerrainHole", 200, { TERRAIN_HOLE: false });
    this._enable(true);
  }
  override prepareDefines(defines: Record<string, unknown>): void {
    defines.TERRAIN_HOLE = true;
  }
  override getClassName(): string {
    return "TerrainHolePlugin";
  }
  override getUniforms() {
    return { ubo: [{ name: "holeRect", size: 4, type: "vec4" }], fragment: "uniform vec4 holeRect;" };
  }
  override bindForSubMesh(ubo: UniformBuffer): void {
    ubo.updateVector4("holeRect", this.rect);
  }
  override getCustomCode(shaderType: string) {
    if (shaderType !== "fragment") return null;
    return {
      CUSTOM_FRAGMENT_MAIN_BEGIN: `
#ifdef TERRAIN_HOLE
if (vPositionW.x > holeRect.x && vPositionW.x < holeRect.z && vPositionW.z > holeRect.y && vPositionW.z < holeRect.w) discard;
#endif
`,
    };
  }
}

const MID_RADIUS = 2; // tiles each side
const MID_DROP = 0.6;
const FAR_DROP = 5;
const FAR_STRIDE = 2; // overview cells per far vertex (256 m)
const SEA_CLAMP = -2.5; // far layers never show the deep sea floor: the open sea reads as a flat dark surface
const SEA_COLOR: [number, number, number] = [0.06, 0.19, 0.26];

function layerMaterial(scene: Scene, name: string): [StandardMaterial, HolePlugin] {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = new Color3(1, 1, 1);
  m.specularColor = Color3.Black();
  return [m, new HolePlugin(m)];
}

function buildGrid(scene: Scene, name: string, n: number, step: number, height: (i: number, j: number) => number, color: (i: number, j: number, h: number) => [number, number, number], drop: number): Mesh {
  const hs = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) hs[j * n + i] = height(i, j);
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);
  const colors = new Float32Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const v = j * n + i;
      const h = hs[v]!;
      const under = h < 0;
      positions[v * 3] = i * step;
      positions[v * 3 + 1] = (under ? SEA_CLAMP : h) - drop;
      positions[v * 3 + 2] = j * step;
      const hl = Math.max(SEA_CLAMP, hs[j * n + Math.max(0, i - 1)]!), hr = Math.max(SEA_CLAMP, hs[j * n + Math.min(n - 1, i + 1)]!);
      const hd = Math.max(SEA_CLAMP, hs[Math.max(0, j - 1) * n + i]!), hu = Math.max(SEA_CLAMP, hs[Math.min(n - 1, j + 1) * n + i]!);
      const nx = hl - hr, nz = hd - hu, ny = 2 * step;
      const l = Math.hypot(nx, ny, nz);
      normals[v * 3] = nx / l;
      normals[v * 3 + 1] = ny / l;
      normals[v * 3 + 2] = nz / l;
      const c = under ? SEA_COLOR : color(i, j, h);
      colors.set([c[0], c[1], c[2], 1], v * 4);
    }
  const indices = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      indices.set([a, b, c, b, d, c], k);
      k += 6;
    }
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.colors = colors;
  vd.indices = indices;
  vd.applyToMesh(mesh);
  mesh.isPickable = false;
  return mesh;
}

export class DistantTerrain {
  private midMat: StandardMaterial;
  private midHole: HolePlugin;
  private farHole: HolePlugin;
  private mid = new Map<number, Mesh>();
  private centre = { tx: -1, tz: -1 };

  constructor(private scene: Scene) {
    [this.midMat, this.midHole] = layerMaterial(scene, "terrainMid");
    const [farMat, farHole] = layerMaterial(scene, "terrainFar");
    this.farHole = farHole;

    const ovN = overviewSize(), ov = overviewRaw(), cell = overviewCell(), half = mapHalf();
    const n = Math.floor((ovN - 1) / FAR_STRIDE) + 1;
    const step = cell * FAR_STRIDE;
    const far = buildGrid(
      scene, "terrain_far", n, step,
      (i, j) => ov[j * FAR_STRIDE * ovN + i * FAR_STRIDE]! / 10 - 200,
      (i, j, h) => groundColor(-half + i * step, -half + j * step, h),
      FAR_DROP,
    );
    far.material = farMat;
    far.position.set(-half - origin.x, 0, -half - origin.z);
  }

  /** Streams mid tiles around the player (local position) and updates the holes. `nearRect` is the local
   *  rectangle covered by detailed chunks. */
  update(player: Vector3, nearRect: [number, number, number, number]): void {
    const mx = player.x + origin.x, mz = player.z + origin.z;
    const tx = tileOf(mx), tz = tileOf(mz);
    const T = tileSize();
    if (tx !== this.centre.tx || tz !== this.centre.tz) {
      this.centre = { tx, tz };
      requestTiles(mx, mz, (MID_RADIUS + 0.5) * T);
    }
    let built = 0;
    for (let dz = -MID_RADIUS; dz <= MID_RADIUS; dz++)
      for (let dx = -MID_RADIUS; dx <= MID_RADIUS; dx++) {
        const key = (tz + dz) * 1000 + tx + dx;
        if (this.mid.has(key) || built > 0) continue;
        const data = tileData(tx + dx, tz + dz);
        if (data === undefined) continue; // still downloading
        this.mid.set(key, this.buildMid(tx + dx, tz + dz, data));
        built++;
      }
    for (const [key, mesh] of this.mid) {
      const ktx = key % 1000, ktz = Math.floor(key / 1000);
      if (Math.abs(ktx - tx) > MID_RADIUS + 1 || Math.abs(ktz - tz) > MID_RADIUS + 1) {
        mesh.dispose();
        this.mid.delete(key);
      }
    }
    // Hole in the far layer: the square of mid tiles that are all built.
    let r = -1;
    outer: for (let k = 0; k <= MID_RADIUS; k++) {
      for (let dz = -k; dz <= k; dz++)
        for (let dx = -k; dx <= k; dx++)
          if ((Math.abs(dx) === k || Math.abs(dz) === k) && !this.mid.has((tz + dz) * 1000 + tx + dx)) break outer;
      r = k;
    }
    if (r >= 0) {
      const x0 = tileOrigin(tx - r) - origin.x, z0 = tileOrigin(tz - r) - origin.z;
      this.farHole.rect.set(x0, z0, x0 + (2 * r + 1) * T, z0 + (2 * r + 1) * T);
    } else this.farHole.rect.set(0, 0, 0, 0);
    const [a, b, c, d] = nearRect;
    this.midHole.rect.set(a + 0.5, b + 0.5, c - 0.5, d - 0.5);
  }

  private buildMid(tx: number, tz: number, data: Uint16Array | null): Mesh {
    const T = tileSize();
    const x0 = tileOrigin(tx), z0 = tileOrigin(tz);
    let mesh: Mesh;
    if (data) {
      const n = 65, step = T / (n - 1);
      mesh = buildGrid(this.scene, `terrain_mid_${tx}_${tz}`, n, step, (i, j) => data[j * n + i]! / 10 - 200, (i, j, h) => groundColor(x0 + i * step, z0 + j * step, h), MID_DROP);
    } else {
      mesh = buildGrid(this.scene, `terrain_mid_${tx}_${tz}`, 2, T, () => -100, () => SEA_COLOR, MID_DROP);
    }
    mesh.material = this.midMat;
    mesh.position.set(x0 - origin.x, 0, z0 - origin.z);
    mesh.freezeWorldMatrix();
    return mesh;
  }
}
