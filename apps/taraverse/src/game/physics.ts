import RAPIER from "@dimforge/rapier3d-compat";

export { RAPIER };

/** Loads the Rapier WASM module and creates the physics world. */
export async function createPhysics(): Promise<RAPIER.World> {
  await RAPIER.init();
  return new RAPIER.World({ x: 0, y: -9.81, z: 0 });
}
