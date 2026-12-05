/**
 * Turns the editable car masters into game-ready files:
 *
 *   bun run cars            (only rebuilds cars whose master changed)
 *   bun run cars --force    (rebuilds everything)
 *
 * assets/cars/<id>/model.glb + car.json  →  public/cars/<id>/lod0.glb, lod1.glb, lod2.glb, meta.json
 *                                           public/cars/index.json
 *
 * Per detail level, every group (the body, each wheel, each swappable part) is merged into one
 * primitive per material, so a car costs a handful of draw calls instead of dozens of meshes.
 *   lod0  full detail                              (close up)
 *   lod1  ~35% of the triangles                    (mid range)
 *   lod2  ~8%, no cabin, wheels merged into body   (far away)
 * Geometry is quantized (KHR_mesh_quantization), which every glTF loader supports natively.
 */
import { Document, NodeIO, PropertyType, type Material, type Node, type Primitive } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import {
  clearNodeParent,
  clearNodeTransform,
  dedup,
  joinPrimitives,
  prune,
  quantize,
  simplify,
  weld,
} from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { smoothNormals } from "./normals.ts";
import { SLOT_COLORS, slotOf, type Slot } from "./slots.ts";

const ROOT = join(import.meta.dir, "../..");
const SRC = join(ROOT, "assets/cars");
const OUT = join(ROOT, "public/cars");
const FORCE = process.argv.includes("--force");
const WHEEL = /^wheel_(FL|FR|RL|RR)$/;

type Lod = { file: string; ratio: number; error: number; mergeWheels: boolean; drop: (Slot | "custom")[] };
const LODS: Lod[] = [
  { file: "lod0.glb", ratio: 1, error: 0, mergeWheels: false, drop: [] },
  { file: "lod1.glb", ratio: 0.35, error: 0.004, mergeWheels: false, drop: [] },
  { file: "lod2.glb", ratio: 0.08, error: 0.03, mergeWheels: true, drop: ["interior", "lightglass", "plate"] },
];

export type CarMeta = {
  id: string;
  name: string;
  class: string;
  handling: { mass: number; force: number; topSpeed: number; grip: number; drive: "rwd" | "fwd" | "awd" };
  engine: Record<string, number>;
  /** Optional camera eye points in the game frame (x right, y up, z forward), metres. */
  camera?: { hood?: [number, number, number]; cockpit?: [number, number, number] };
  /** glTF axes: +Y up, +Z front, +X the car's left. Origin on the ground under the car's centre. */
  bounds: { min: [number, number, number]; max: [number, number, number] };
  wheels: { name: string; x: number; y: number; z: number; radius: number; width: number }[];
  parts: string[];
  lods: string[];
  triangles: number[];
  version: number;
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;

const toolTime = Math.max(...["build.ts", "slots.ts", "normals.ts"].map((f) => statSync(join(import.meta.dir, f)).mtimeMs));
mkdirSync(OUT, { recursive: true });
const index: CarMeta[] = [];
let built = 0;

for (const id of readdirSync(SRC).filter((d) => existsSync(join(SRC, d, "model.glb"))).sort()) {
  const model = join(SRC, id, "model.glb");
  const defFile = join(SRC, id, "car.json");
  const dir = join(OUT, id);
  const metaFile = join(dir, "meta.json");
  const sourceTime = Math.max(statSync(model).mtimeMs, existsSync(defFile) ? statSync(defFile).mtimeMs : 0, toolTime);
  const upToDate =
    !FORCE &&
    existsSync(metaFile) &&
    LODS.every((l) => existsSync(join(dir, l.file)) && statSync(join(dir, l.file)).mtimeMs > sourceTime);
  if (upToDate) {
    index.push(JSON.parse(readFileSync(metaFile, "utf8")));
    continue;
  }

  const def = existsSync(defFile) ? JSON.parse(readFileSync(defFile, "utf8")) : {};
  mkdirSync(dir, { recursive: true });
  let meta: CarMeta | undefined;
  const triangles: number[] = [];
  for (const lod of LODS) {
    const doc = await io.read(model);
    const info = restructure(doc, lod);
    if (lod.ratio < 1) {
      await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: lod.ratio, error: lod.error }));
    }
    triangles.push(countTriangles(doc));
    // keep every wheel its own mesh: merged meshes load as instances, which the game doesn't bake
    await doc.transform(quantize(), dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MATERIAL] }), prune());
    await io.write(join(dir, lod.file), doc);
    meta ??= {
      id,
      name: def.name ?? id,
      class: def.class ?? "sedan",
      handling: { mass: 1400, force: 11000, topSpeed: 62, grip: 1.25, drive: "rwd", ...def.handling },
      engine: def.engine ?? {},
      camera: def.camera,
      ...info,
      lods: LODS.map((l) => `/cars/${id}/${l.file}`),
      triangles,
      version: Math.round(sourceTime),
    };
  }
  writeFileSync(metaFile, JSON.stringify(meta, null, 2));
  index.push(meta!);
  console.log(`built ${id.padEnd(12)} triangles ${triangles.join(" / ")}`);
  built++;
}

writeFileSync(join(OUT, "index.json"), JSON.stringify(index));
console.log(`${built} built, ${index.length - built} up to date → ${OUT}`);

/**
 * Bakes every group to one node with one primitive per material:
 *   body      everything that is not a wheel or a part (baked into car space)
 *   wheel_XX  pivot stays at the wheel centre so the game can spin and steer it
 *   part_*    swappable parts, kept separate so the game can show one per slot
 */
function restructure(doc: Document, lod: Lod) {
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0]!;
  const buffer = root.listBuffers()[0] ?? doc.createBuffer();

  // master materials by slot; custom materials are kept as they are
  const slotMaterials = new Map<Slot, Material>();
  const materialFor = (slot: Slot | "custom", original: Material | null): Material | null => {
    if (slot === "custom") return original;
    let m = slotMaterials.get(slot);
    if (!m) {
      const [r, g, b, a] = SLOT_COLORS[slot];
      m = doc.createMaterial(slot).setBaseColorFactor([r, g, b, a]);
      if (a < 1) m.setAlphaMode("BLEND");
      slotMaterials.set(slot, m);
    }
    return m;
  };

  type Group = { name: string; pivot: Node | null; prims: Primitive[] };
  const groups: Group[] = [];
  const body: Group = { name: "body", pivot: null, prims: [] };
  groups.push(body);
  const wheels: CarMeta["wheels"] = [];
  const parts: string[] = [];

  const collect = (node: Node, group: Group, groupRoot: Node | null, prefix: string) => {
    for (const child of node.listChildren()) collect(child, group, groupRoot, prefix);
    const mesh = node.getMesh();
    if (!mesh) return;
    // bake into the group's space: car space for the body, wheel space for wheels
    if (groupRoot === null) clearNodeParent(node);
    let n: Node | null = node;
    const chain: Node[] = [];
    while (n && n !== groupRoot) {
      chain.push(n);
      n = n.getParentNode();
    }
    for (const c of chain.reverse()) clearNodeTransform(c);
    const nameForSlot = prefix && node.getName().startsWith(prefix) ? node.getName().slice(prefix.length) : node.getName();
    const slot = slotOf(nameForSlot);
    if (lod.drop.includes(slot)) return;
    for (const prim of node.getMesh()!.listPrimitives()) {
      if (prim.getMode() !== 4) continue; // triangles only
      if (!prim.getIndices()) {
        const count = prim.getAttribute("POSITION")!.getCount();
        prim.setIndices(doc.createAccessor().setArray(Uint32Array.from({ length: count }, (_, i) => i)).setBuffer(buffer));
      }
      smoothNormals(doc, prim);
      prim.setMaterial(materialFor(slot, prim.getMaterial()));
      group.prims.push(prim);
    }
  };

  for (const top of [...scene.listChildren()]) {
    const name = top.getName();
    const wheel = WHEEL.exec(name);
    if (wheel) {
      const t = top.getWorldTranslation();
      const tyre = { r: 0, minX: Infinity, maxX: -Infinity };
      const group: Group = { name, pivot: top, prims: [] };
      collect(top, lod.mergeWheels ? body : group, lod.mergeWheels ? null : top, `${name}_`);
      // measure from the wheel-space geometry (before merging, positions are relative to the pivot)
      for (const prim of group.prims) {
        if (prim.getMaterial()?.getName() !== "tyre") continue;
        const p = prim.getAttribute("POSITION")!.getArray()!;
        for (let i = 0; i < p.length; i += 3) {
          tyre.r = Math.max(tyre.r, Math.hypot(p[i + 1]!, p[i + 2]!));
          tyre.minX = Math.min(tyre.minX, p[i]!);
          tyre.maxX = Math.max(tyre.maxX, p[i]!);
        }
      }
      wheels.push({ name, x: t[0], y: t[1], z: t[2], radius: tyre.r || t[1], width: Number.isFinite(tyre.minX) ? tyre.maxX - tyre.minX : 0.25 });
      if (!lod.mergeWheels) groups.push(group);
      continue;
    }
    if (name.startsWith("part_")) {
      parts.push(name);
      const group: Group = { name, pivot: null, prims: [] };
      collect(top, group, null, "");
      groups.push(group);
      continue;
    }
    collect(top, body, null, "");
  }

  // body bounds in car space (before any node is removed)
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const prim of body.prims) {
    const p = prim.getAttribute("POSITION")!.getArray()!;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, p[i + k]!);
        max[k] = Math.max(max[k]!, p[i + k]!);
      }
    }
  }

  // rebuild the scene: one node per group, one primitive per material
  const fresh: Node[] = [];
  for (const group of groups) {
    if (!group.prims.length) continue;
    const byMaterial = new Map<Material | null, Primitive[]>();
    for (const prim of group.prims) {
      const list = byMaterial.get(prim.getMaterial()) ?? [];
      list.push(prim);
      byMaterial.set(prim.getMaterial(), list);
    }
    const mesh = doc.createMesh(group.name);
    for (const [material, prims] of byMaterial) {
      // only attributes every primitive has can be joined
      const shared = prims
        .map((p) => new Set(p.listSemantics()))
        .reduce((a, b) => new Set([...a].filter((s) => b.has(s))));
      for (const p of prims) for (const s of p.listSemantics()) if (!shared.has(s)) p.setAttribute(s, null);
      for (const p of prims) for (const t of p.listTargets()) p.removeTarget(t);
      const joined = prims.length === 1 ? prims[0]!.clone() : joinPrimitives(prims);
      joined.setMaterial(material);
      mesh.addPrimitive(joined);
    }
    const node = doc.createNode(group.name).setMesh(mesh);
    if (group.pivot) node.setTranslation(group.pivot.getWorldTranslation());
    fresh.push(node);
  }
  const keep = new Set(fresh);
  for (const node of root.listNodes()) if (!keep.has(node)) node.dispose();
  for (const node of fresh) scene.addChild(node);
  return { bounds: { min, max }, wheels, parts };
}

function countTriangles(doc: Document): number {
  let n = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) n += (prim.getIndices()?.getCount() ?? 0) / 3;
  }
  return n;
}
