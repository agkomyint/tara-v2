/**
 * One-time import of the v1 cars (the repaired GLBs from web-racer) into editable masters:
 *
 *   bun tools/cars/import-v1.ts <folder with repaired .glb files>
 *
 * Writes assets/cars/<id>/model.glb (renamed to the naming rules in assets/cars/README.md,
 * with normals and one material per slot) and assets/cars/<id>/car.json (name, engine, handling).
 * Existing masters are never overwritten, so this is safe to re-run after you start editing.
 */
import { Document, NodeIO, type Material, type Node } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SLOT_COLORS, type Slot } from "./slots.ts";
import { smoothNormals } from "./normals.ts";

const src = process.argv[2];
if (!src) throw new Error("usage: bun tools/cars/import-v1.ts <folder with repaired .glb files>");
const OUT = join(import.meta.dir, "../../assets/cars");

/** File name → [id, display name, class, drive]. */
const CARS: Record<string, [string, string, CarClass, Drive]> = {
  audia4: ["audia4", "Audi A4", "sedan", "awd"],
  audir8: ["audir8", "Audi R8", "super", "awd"],
  audittrs: ["audittrs", "Audi TT RS", "sport", "awd"],
  bmw_1: ["bmw1", "BMW 1 Series", "compact", "rwd"],
  bmw_e30: ["bmwe30", "BMW E30", "sedan", "rwd"],
  bmw_e39: ["bmwe39", "BMW E39", "sedan", "rwd"],
  bmw_m4: ["bmwm4", "BMW M4", "sport", "rwd"],
  bmw_m4_csl: ["bmwm4csl", "BMW M4 CSL", "sport", "rwd"],
  chevroletcamaro: ["camaro", "Chevrolet Camaro", "muscle", "rwd"],
  chevroletcamaroz28: ["camaroz28", "Chevrolet Camaro Z28", "muscle", "rwd"],
  dodgechallangerhemi: ["challenger", "Dodge Challenger Hemi", "muscle", "rwd"],
  ferrari488: ["ferrari488", "Ferrari 488", "super", "rwd"],
  fordfiesta: ["fiesta", "Ford Fiesta", "compact", "fwd"],
  fordfocusrs: ["focusrs", "Ford Focus RS", "compact", "awd"],
  fordmustangboss: ["mustangboss", "Ford Mustang Boss", "muscle", "rwd"],
  formula1: ["formula", "Formula Racer", "open-wheel", "rwd"],
  gulia: ["giulia", "Alfa Romeo Giulia", "sedan", "rwd"],
  hondacrx: ["crx", "Honda CR-X", "compact", "fwd"],
  hondas2000: ["s2000", "Honda S2000", "sport", "rwd"],
  lamborghinihurcan: ["huracan", "Lamborghini Huracán", "super", "awd"],
  mazdamx5: ["mx5", "Mazda MX-5", "sport", "rwd"],
  minicooper: ["mini", "Mini Cooper", "compact", "fwd"],
  mitsubishilancerevox: ["evox", "Mitsubishi Lancer Evo X", "sport", "awd"],
  nissan370z: ["370z", "Nissan 370Z", "sport", "rwd"],
  nissanskyliner34: ["skyliner34", "Nissan Skyline R34", "sport", "awd"],
  porche911: ["porsche911", "Porsche 911", "sport", "rwd"],
  rangeroverauto: ["rangerover", "Range Rover", "suv", "awd"],
  renaultmeganecoupe: ["megane", "Renault Mégane Coupé", "compact", "fwd"],
  seatleonfr: ["leonfr", "SEAT León FR", "compact", "fwd"],
  smart_fortwo: ["fortwo", "Smart ForTwo", "compact", "rwd"],
  subaruimpreza22bsti: ["impreza22b", "Subaru Impreza 22B STI", "sport", "awd"],
  toyotagt86: ["gt86", "Toyota GT86", "sport", "rwd"],
  vwamarok_: ["amarok", "VW Amarok", "suv", "awd"],
  vwgolfr: ["golfr", "VW Golf R", "compact", "awd"],
  vwscirocco: ["scirocco", "VW Scirocco", "compact", "fwd"],
};

type CarClass = "super" | "sport" | "muscle" | "suv" | "compact" | "sedan" | "open-wheel";
type Drive = "rwd" | "fwd" | "awd";

/** Starting handling per class; tune per car in car.json. Force is the total drive force in newtons. */
const HANDLING: Record<CarClass, { mass: number; force: number; topSpeed: number; grip: number }> = {
  super: { mass: 1500, force: 15000, topSpeed: 78, grip: 5.2 },
  sport: { mass: 1400, force: 12000, topSpeed: 68, grip: 4.7 },
  muscle: { mass: 1700, force: 13500, topSpeed: 66, grip: 4.1 },
  suv: { mass: 2200, force: 14000, topSpeed: 52, grip: 4.2 },
  compact: { mass: 1200, force: 9000, topSpeed: 58, grip: 4.5 },
  sedan: { mass: 1500, force: 10500, topSpeed: 62, grip: 4.4 },
  "open-wheel": { mass: 750, force: 13000, topSpeed: 95, grip: 7.5 },
};

/** Engine sound character, same groups as the web-racer garage. */
type Engine = { idleRpm: number; redline: number; cylinders: number; gears: number; grit: number; tone: number };
const ENGINES: [Engine, string[]][] = [
  [{ idleRpm: 3800, redline: 13000, cylinders: 6, gears: 8, grit: 0.55, tone: 1.6 }, ["formula"]],
  [{ idleRpm: 1000, redline: 8500, cylinders: 10, gears: 7, grit: 0.5, tone: 1.3 }, ["huracan", "audir8"]],
  [{ idleRpm: 950, redline: 8000, cylinders: 8, gears: 7, grit: 0.45, tone: 1.2 }, ["ferrari488"]],
  [{ idleRpm: 700, redline: 6500, cylinders: 8, gears: 6, grit: 0.85, tone: 0.75 }, ["camaro", "camaroz28", "challenger", "mustangboss"]],
  [{ idleRpm: 700, redline: 4600, cylinders: 6, gears: 6, grit: 0.7, tone: 0.55 }, ["rangerover", "amarok"]],
  [{ idleRpm: 850, redline: 7400, cylinders: 6, gears: 6, grit: 0.4, tone: 1.05 }, ["bmwm4", "bmwm4csl", "bmwe39", "370z", "skyliner34", "porsche911", "giulia"]],
  [{ idleRpm: 850, redline: 7000, cylinders: 5, gears: 6, grit: 0.55, tone: 1.0 }, ["audittrs"]],
  [{ idleRpm: 950, redline: 8800, cylinders: 4, gears: 6, grit: 0.5, tone: 1.25 }, ["s2000", "crx", "gt86", "mx5", "impreza22b", "evox"]],
  [{ idleRpm: 900, redline: 6200, cylinders: 3, gears: 5, grit: 0.6, tone: 0.95 }, ["fortwo"]],
];
const DEFAULT_ENGINE: Engine = { idleRpm: 850, redline: 6800, cylinders: 4, gears: 6, grit: 0.45, tone: 1 };

/** Slot for a v1 body part, from the names the original models used. */
function v1Slot(name: string): Slot {
  const n = name.toLowerCase();
  if (n.includes("body_interior")) return "paint";
  if (n.includes("light_glass") || n.includes("lamp_glass")) return "lightglass";
  if (n.includes("light_front") || n.includes("headlamp")) return "headlight";
  if (n.includes("light_back") || n.includes("backlamp") || n.includes("tail")) return "taillight";
  if (n.includes("glass") || n.includes("window")) return "glass";
  if (n.includes("chrome") || n.includes("mirror") || n.includes("exhaust")) return "chrome";
  if (/interior|dashboard|ster|seat|pointer/.test(n)) return "interior";
  if (/plastic|grill|wiper/.test(n)) return "trim";
  if (n.includes("plate")) return "plate";
  return "paint";
}

function tidy(name: string): string {
  let n = name.replace(/^body:/, "").toLowerCase();
  // the converter doubled names ("a_b_c_a_b_c"); keep one half
  const half = (n.length - 1) / 2;
  if (Number.isInteger(half) && n.slice(0, half) === n.slice(half + 1)) n = n.slice(0, half);
  return n.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
mkdirSync(OUT, { recursive: true });
let made = 0;

for (const file of readdirSync(src).filter((f) => f.endsWith(".glb"))) {
  const key = file.replace(/\.glb$/, "");
  const entry = CARS[key];
  if (!entry) {
    console.log(`skip ${file} (not in the car list)`);
    continue;
  }
  const [id, name, cls, drive] = entry;
  const dir = join(OUT, id);
  if (existsSync(join(dir, "model.glb"))) {
    console.log(`keep ${id} (master already exists)`);
    continue;
  }

  const doc: Document = await io.read(join(src, file));
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0]!;

  // one material per slot, named after the slot, so the game (and Blender) can tell them apart
  const materials = new Map<Slot, Material>();
  const slotMaterial = (slot: Slot) => {
    let m = materials.get(slot);
    if (!m) {
      const [r, g, b, a] = SLOT_COLORS[slot];
      m = doc.createMaterial(slot).setBaseColorFactor([r, g, b, a]).setRoughnessFactor(0.6).setMetallicFactor(0);
      if (a < 1) m.setAlphaMode("BLEND");
      materials.set(slot, m);
    }
    return m;
  };

  const wheelGroups = new Map<string, Node>();
  for (const node of [...scene.listChildren()]) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const wheel = /^wheel([FB])([LR]):(tyre|rim)$/.exec(node.getName());
    if (wheel) {
      const t = node.getTranslation();
      // glTF: +Z is the front, +X is the car's left
      const pos = `${t[2] > 0 ? "F" : "R"}${t[0] > 0 ? "L" : "R"}`;
      const part = wheel[3] as "tyre" | "rim";
      let group = wheelGroups.get(pos);
      if (!group) {
        group = doc.createNode(`wheel_${pos}`).setTranslation(t);
        scene.addChild(group);
        wheelGroups.set(pos, group);
      }
      const g = group.getTranslation();
      scene.removeChild(node);
      group.addChild(node);
      node.setTranslation([t[0] - g[0], t[1] - g[1], t[2] - g[2]]).setName(`wheel_${pos}_${part}`);
      mesh.setName(`wheel_${pos}_${part}`);
      for (const prim of mesh.listPrimitives()) prim.setMaterial(slotMaterial(part));
      continue;
    }
    const slot = v1Slot(node.getName());
    const clean = `${slot}_${tidy(node.getName())}`;
    node.setName(clean);
    mesh.setName(clean);
    for (const prim of mesh.listPrimitives()) prim.setMaterial(slotMaterial(slot));
  }

  for (const texture of root.listTextures()) texture.dispose();
  for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) smoothNormals(doc, prim);
  await doc.transform(prune());

  mkdirSync(dir, { recursive: true });
  await io.write(join(dir, "model.glb"), doc);
  const engine = ENGINES.find(([, ids]) => ids.includes(id))?.[0] ?? DEFAULT_ENGINE;
  const def = { name, class: cls, handling: { ...HANDLING[cls], drive }, engine };
  writeFileSync(join(dir, "car.json"), JSON.stringify(def, null, 2) + "\n");
  console.log(`made ${id} (${wheelGroups.size} wheels)`);
  made++;
}
console.log(`${made} new masters in ${OUT}`);
