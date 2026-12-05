import { Color3, Mesh, Scene, StandardMaterial, TransformNode, Vector3, VertexData } from "@babylonjs/core";
import { onRebase } from "./origin";
import { RAPIER } from "./physics";
import { heightAt, mapAreaReady, origin, terrainColor } from "./terrain";

export const CHUNK = 48; // metres per chunk side
const CELLS = 24; // terrain cells per chunk side (2 m resolution)
export const VIEW_RADIUS = 7; // chunks of detailed terrain around the player
const PHYS_RADIUS = 3; // chunks that get colliders
const BUILDS_PER_FRAME = 3;

interface Chunk {
  cx: number;
  cz: number;
  root: TransformNode;
  heights: Float32Array;
  body?: RAPIER.RigidBody;
}

/** Streams the detailed ground near the player: terrain meshes (2 m) and heightfield colliders. */
export class World {
  private chunks = new Map<string, Chunk>();
  private terrainMat: StandardMaterial;
  private centre = { cx: 0, cz: 0 };

  constructor(private scene: Scene, private physics: RAPIER.World) {
    const m = new StandardMaterial("terrain", scene);
    m.diffuseColor = new Color3(1, 1, 1);
    m.specularColor = Color3.Black();
    this.terrainMat = m;
    // Shifts are whole chunks: re-key every chunk (meshes and bodies were moved by rebase()).
    onRebase((dx, dz) => {
      const sx = Math.round(dx / CHUNK), sz = Math.round(dz / CHUNK);
      const moved = [...this.chunks.values()];
      this.chunks.clear();
      for (const c of moved) {
        c.cx -= sx;
        c.cz -= sz;
        this.chunks.set(`${c.cx},${c.cz}`, c);
      }
    });
  }

  get loadedChunks(): number {
    return this.chunks.size;
  }

  update(player: Vector3): void {
    const cx = Math.floor(player.x / CHUNK);
    const cz = Math.floor(player.z / CHUNK);

    // Queue missing chunks, nearest first, and build a few per frame to avoid hitches.
    const wanted: { x: number; z: number; d: number }[] = [];
    for (let x = cx - VIEW_RADIUS; x <= cx + VIEW_RADIUS; x++) {
      for (let z = cz - VIEW_RADIUS; z <= cz + VIEW_RADIUS; z++) {
        if (!this.chunks.has(`${x},${z}`)) wanted.push({ x, z, d: Math.hypot(x - cx, z - cz) });
      }
    }
    wanted.sort((a, b) => a.d - b.d);
    this.centre = { cx, cz };
    let built = 0;
    for (const w of wanted) {
      if (built >= BUILDS_PER_FRAME) break;
      const x0 = w.x * CHUNK + origin.x, z0 = w.z * CHUNK + origin.z;
      if (!mapAreaReady(x0, z0, x0 + CHUNK, z0 + CHUNK)) continue; // its height tile is still downloading
      this.chunks.set(`${w.x},${w.z}`, this.buildVisual(w.x, w.z));
      built++;
    }

    for (const [key, chunk] of this.chunks) {
      const dx = Math.abs(chunk.cx - cx), dz = Math.abs(chunk.cz - cz);
      if (dx > VIEW_RADIUS + 1 || dz > VIEW_RADIUS + 1) {
        this.dropBody(chunk);
        chunk.root.dispose(false, false);
        this.chunks.delete(key);
        continue;
      }
      const near = dx <= PHYS_RADIUS && dz <= PHYS_RADIUS;
      if (near && !chunk.body) this.addBody(chunk);
      else if (!near && dx > PHYS_RADIUS + 1 && chunk.body) this.dropBody(chunk);
    }
  }

  /** True once the chunk under the given position has a collider (used to avoid spawning into the void). */
  groundReady(x: number, z: number): boolean {
    return !!this.chunks.get(`${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`)?.body;
  }

  /** Local rectangle [x0, z0, x1, z1] fully covered by built chunks around the player (empty if none). */
  coveredRect(): [number, number, number, number] {
    const { cx, cz } = this.centre;
    let r = -1;
    outer: for (let k = 0; k <= VIEW_RADIUS; k++) {
      for (let x = cx - k; x <= cx + k; x++)
        for (let z = cz - k; z <= cz + k; z++)
          if ((Math.abs(x - cx) === k || Math.abs(z - cz) === k) && !this.chunks.has(`${x},${z}`)) break outer;
      r = k;
    }
    if (r < 0) return [0, 0, 0, 0];
    return [(cx - r) * CHUNK, (cz - r) * CHUNK, (cx + r + 1) * CHUNK, (cz + r + 1) * CHUNK];
  }

  private buildVisual(cx: number, cz: number): Chunk {
    const root = new TransformNode(`chunk_${cx}_${cz}`, this.scene);
    const x0 = cx * CHUNK, z0 = cz * CHUNK;
    const step = CHUNK / CELLS;
    const n = CELLS + 1;

    // Heights in Rapier's layout: heights[ix * n + iz].
    const heights = new Float32Array(n * n);
    const positions = new Float32Array(n * n * 3);
    const normals = new Float32Array(n * n * 3);
    const colors = new Float32Array(n * n * 4);
    for (let ix = 0; ix < n; ix++) {
      for (let iz = 0; iz < n; iz++) {
        const x = x0 + ix * step, z = z0 + iz * step;
        const h = heightAt(x, z);
        heights[ix * n + iz] = h;
        const v = iz * n + ix; // mesh vertex index, row = z
        positions.set([x, h, z], v * 3);
        const e = 1;
        const nx = heightAt(x - e, z) - heightAt(x + e, z);
        const nz = heightAt(x, z - e) - heightAt(x, z + e);
        const l = Math.hypot(nx, 2 * e, nz);
        normals.set([nx / l, (2 * e) / l, nz / l], v * 3);
        const [r, g, b] = terrainColor(x, z, h);
        colors.set([r, g, b, 1], v * 4);
      }
    }
    const indices: number[] = [];
    for (let iz = 0; iz < CELLS; iz++) {
      for (let ix = 0; ix < CELLS; ix++) {
        const a = iz * n + ix, b = a + 1, c = a + n, d = c + 1;
        indices.push(a, b, c, b, d, c); // winding that faces up in Babylon's left-handed system
      }
    }
    const terrain = new Mesh(`terrain_${cx}_${cz}`, this.scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.colors = colors;
    vd.indices = indices;
    vd.applyToMesh(terrain);
    terrain.material = this.terrainMat;
    terrain.parent = root;
    terrain.freezeWorldMatrix();

    return { cx, cz, root, heights };
  }

  private addBody(chunk: Chunk): void {
    const half = CHUNK / 2;
    const ox = chunk.cx * CHUNK + half, oz = chunk.cz * CHUNK + half;
    const body = this.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    // Heightfield spans the chunk, centred on (ox, oz).
    this.physics.createCollider(
      RAPIER.ColliderDesc.heightfield(CELLS, CELLS, chunk.heights, new RAPIER.Vector3(CHUNK, 1, CHUNK)).setTranslation(ox, 0, oz).setFriction(0.9),
      body,
    );
    chunk.body = body;
  }

  private dropBody(chunk: Chunk): void {
    if (chunk.body) {
      this.physics.removeRigidBody(chunk.body);
      chunk.body = undefined;
    }
  }
}
