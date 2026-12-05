/**
 * Material slots. A mesh's slot is the first word of its name (paint_bonnet → paint).
 * The game gives every slot its own look; "paint" and "paint2" take the car's colours.
 * Anything else keeps the material you gave it in your 3D tool.
 */
export const SLOTS = [
  "paint",
  "paint2",
  "glass",
  "chrome",
  "trim",
  "interior",
  "headlight",
  "taillight",
  "lightglass",
  "plate",
  "tyre",
  "rim",
] as const;
export type Slot = (typeof SLOTS)[number];

/** Preview colours written into the masters, so slots are easy to see in Blender. */
export const SLOT_COLORS: Record<Slot, [number, number, number, number]> = {
  paint: [0.6, 0.05, 0.04, 1],
  paint2: [0.1, 0.1, 0.12, 1],
  glass: [0.05, 0.08, 0.1, 0.6],
  chrome: [0.8, 0.8, 0.82, 1],
  trim: [0.04, 0.04, 0.05, 1],
  interior: [0.08, 0.08, 0.09, 1],
  headlight: [1, 0.95, 0.8, 1],
  taillight: [0.6, 0.02, 0.03, 1],
  lightglass: [1, 1, 1, 0.3],
  plate: [0.9, 0.9, 0.85, 1],
  tyre: [0.03, 0.03, 0.03, 1],
  rim: [0.7, 0.72, 0.75, 1],
};

export function slotOf(name: string): Slot | "custom" {
  const first = name.toLowerCase().split(/[_.\s-]/)[0] ?? "";
  return (SLOTS as readonly string[]).includes(first) ? (first as Slot) : "custom";
}
