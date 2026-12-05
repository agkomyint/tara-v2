/** Car definitions produced by `bun run cars` (tools/cars/build.ts). */
export type Drive = "rwd" | "fwd" | "awd";

export type CarMeta = {
  id: string;
  name: string;
  class: string;
  handling: { mass: number; force: number; topSpeed: number; grip: number; drive: Drive };
  engine: Record<string, number>;
  /** Optional camera eye points in the game frame (x right, y up, z forward), metres. */
  camera?: { hood?: [number, number, number]; cockpit?: [number, number, number] };
  /** glTF axes: +Y up, +Z front, +X the car's left. Origin on the ground under the car. */
  bounds: { min: [number, number, number]; max: [number, number, number] };
  wheels: { name: string; x: number; y: number; z: number; radius: number; width: number }[];
  parts: string[];
  lods: string[];
  triangles: number[];
  version: number;
};

let catalog: Promise<Map<string, CarMeta>> | undefined;

export function loadCatalog(): Promise<Map<string, CarMeta>> {
  catalog ??= fetch("/cars/index.json")
    .then((r) => {
      if (!r.ok) throw new Error(`cars/index.json: ${r.status} (run \`bun run cars\`)`);
      return r.json() as Promise<CarMeta[]>;
    })
    .then((list) => new Map(list.map((c) => [c.id, c])));
  return catalog;
}
