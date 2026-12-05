import { Color3, LoadAssetContainerAsync, Matrix, Mesh, Scene, StandardMaterial, TransformNode, type Node } from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import type { CarMeta } from "./catalog";

/**
 * One loaded detail level of a car, baked into the game's (left-handed) car space:
 * +z front, +y up, origin on the ground. Wheel meshes are baked around their own centre.
 * Vehicles clone these meshes, which shares the geometry on the GPU.
 */
export type Template = {
  body: Mesh[];
  wheels: Map<string, Mesh[]>;
  parts: Map<string, Mesh[]>;
};

export const LOD_COUNT = 3;
const cache = new Map<string, Promise<Template>>();
/** Model downloads started / finished, for the loading screen. */
export const modelLoads = { started: 0, done: 0 };

export function loadTemplate(scene: Scene, meta: CarMeta, lod: number): Promise<Template> {
  const url = `${meta.lods[lod]}?v=${meta.version}`;
  let t = cache.get(url);
  if (!t) {
    modelLoads.started++;
    t = build(scene, meta, url).finally(() => modelLoads.done++);
    cache.set(url, t);
  }
  return t;
}

/** Shared look of each material slot. Paint and tail lights are cloned per vehicle. */
let slotMats: Map<string, StandardMaterial> | undefined;
export function slotMaterial(scene: Scene, slot: string): StandardMaterial | undefined {
  if (!slotMats) {
    slotMats = new Map();
    const mk = (name: string, rgb: [number, number, number], o: Partial<{ spec: number; power: number; alpha: number; emissive: [number, number, number]; twoSided: boolean }> = {}) => {
      const m = new StandardMaterial(`car_${name}`, scene);
      m.diffuseColor = new Color3(...rgb);
      m.specularColor = new Color3(o.spec ?? 0.2, o.spec ?? 0.2, o.spec ?? 0.2);
      m.specularPower = o.power ?? 32;
      if (o.alpha !== undefined) m.alpha = o.alpha;
      if (o.emissive) m.emissiveColor = new Color3(...o.emissive);
      if (o.twoSided) {
        m.backFaceCulling = false;
        m.twoSidedLighting = true;
      }
      slotMats!.set(name, m);
    };
    mk("paint", [0.72, 0.08, 0.06], { spec: 0.9, power: 96, twoSided: true });
    mk("paint2", [0.08, 0.08, 0.09], { spec: 0.6, power: 64, twoSided: true });
    mk("glass", [0.04, 0.06, 0.08], { spec: 1, power: 128, alpha: 0.55, twoSided: true });
    mk("chrome", [0.75, 0.76, 0.8], { spec: 1, power: 128 });
    mk("trim", [0.05, 0.05, 0.055], { spec: 0.15, twoSided: true });
    mk("interior", [0.07, 0.07, 0.075], { spec: 0.05, twoSided: true });
    mk("headlight", [1, 0.97, 0.88], { spec: 1, power: 128, emissive: [0.55, 0.52, 0.45] });
    mk("taillight", [0.55, 0.03, 0.03], { spec: 0.8, emissive: [0.3, 0.01, 0.01] });
    mk("lightglass", [0.9, 0.92, 0.95], { spec: 1, power: 128, alpha: 0.25, twoSided: true });
    mk("plate", [0.88, 0.88, 0.84], { spec: 0.1 });
    mk("tyre", [0.035, 0.035, 0.035], { spec: 0.05 });
    mk("rim", [0.68, 0.7, 0.73], { spec: 0.9, power: 80 });
  }
  return slotMats.get(slot);
}

const GROUP = /^(body|wheel_(?:FL|FR|RL|RR)|part_.+)$/;

async function build(scene: Scene, meta: CarMeta, url: string): Promise<Template> {
  const container = await LoadAssetContainerAsync(url, scene, { pluginExtension: ".glb" });
  container.addAllToScene();
  const template: Template = { body: [], wheels: new Map(), parts: new Map() };
  const groupOf = (n: Node | null): string | undefined => {
    for (; n; n = n.parent) if (GROUP.test(n.name)) return n.name;
    return undefined;
  };
  for (const mesh of container.meshes) {
    if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
    const group = groupOf(mesh);
    if (!group) continue;
    const world = mesh.computeWorldMatrix(true).clone();
    if (group.startsWith("wheel_")) {
      const w = meta.wheels.find((x) => x.name === group);
      // glTF x maps to -x in the game; bake the wheel around its own centre
      if (w) world.multiplyToRef(Matrix.Translation(w.x, -w.y, -w.z), world);
    }
    mesh.makeGeometryUnique(); // shared vertex data must not be baked twice
    mesh.setParent(null);
    mesh.position.setAll(0);
    mesh.rotationQuaternion = null;
    mesh.rotation.setAll(0);
    mesh.scaling.setAll(1);
    mesh.bakeTransformIntoVertices(world);
    const slot = mesh.material?.name ?? "custom";
    mesh.metadata = { slot, template: true }; // hidden source mesh: never moved by the floating origin
    const own = slotMaterial(scene, slot);
    if (own) mesh.material = own;
    mesh.name = `${meta.id}_${group}_${slot}`;
    mesh.isPickable = false;
    mesh.setEnabled(false);
    if (group === "body") template.body.push(mesh);
    else if (group.startsWith("wheel_")) push(template.wheels, group, mesh);
    else push(template.parts, group, mesh);
  }
  const keep = new Set<unknown>([...template.body, ...[...template.wheels.values()].flat(), ...[...template.parts.values()].flat()]);
  for (const mesh of container.meshes) if (!keep.has(mesh)) mesh.dispose(false, false);
  for (const node of container.transformNodes) node.dispose();
  for (const m of container.materials) if (!m.name.startsWith("car_")) {
    let used = false;
    for (const mesh of keep) if ((mesh as Mesh).material === m) used = true;
    if (!used) m.dispose();
  }
  return template;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Clones a template group under a parent, giving it the vehicle's own materials where needed. */
export function cloneGroup(meshes: Mesh[], parent: TransformNode, own: (slot: string) => StandardMaterial | undefined): Mesh[] {
  return meshes.map((src) => {
    const m = src.clone(src.name, parent, true) as Mesh;
    m.metadata = { slot: src.metadata?.slot };
    m.position.setAll(0); // sits exactly on the car's root, whatever happened to the template
    const mat = own(src.metadata?.slot ?? "");
    if (mat) m.material = mat;
    m.setEnabled(true);
    return m;
  });
}
