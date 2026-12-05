import { TransformNode, type Scene } from "@babylonjs/core";
import type { RAPIER } from "./physics";
import { origin } from "./terrain";

/**
 * Floating origin. The island is 160 km across but 32-bit floats (GPU and Rapier) only keep millimetres
 * within a few km of zero, so the scene is re-centred on the player now and then: every body and every
 * root node moves by the same whole number of chunks, and `origin` (map coordinates of local 0,0) moves
 * the other way. Anything that remembers local positions outside the scene graph listens to `onRebase`.
 */
type Listener = (dx: number, dz: number) => void;
const listeners: Listener[] = [];

/** Called after every shift with the amount subtracted from local coordinates. */
export function onRebase(fn: Listener): () => void {
  listeners.push(fn);
  return () => {
    const i = listeners.indexOf(fn);
    if (i >= 0) listeners.splice(i, 1);
  };
}

/** Moves the local origin by (dx, dz) metres (multiples of the chunk size keep chunk keys whole). */
export function rebase(scene: Scene, physics: RAPIER.World, dx: number, dz: number): void {
  if (!dx && !dz) return;
  origin.x += dx;
  origin.z += dz;
  physics.forEachRigidBody((b) => {
    const t = b.translation();
    b.setTranslation({ x: t.x - dx, y: t.y, z: t.z - dz }, false);
    if (b.isKinematic()) b.setNextKinematicTranslation({ x: t.x - dx, y: t.y, z: t.z - dz });
  });
  for (const node of scene.rootNodes) {
    if (!(node instanceof TransformNode)) continue; // cameras and lights follow their targets
    if (node.parent) continue; // children move with their parent (never shift twice)
    if ((node.metadata as { template?: boolean } | null)?.template) continue; // hidden car templates stay at 0,0
    if ((node as { infiniteDistance?: boolean }).infiniteDistance) continue;
    node.position.x -= dx;
    node.position.z -= dz;
  }
  // Frozen world matrices don't see a parent move: thaw, recompute, refreeze.
  for (const m of scene.meshes) {
    if (m.isWorldMatrixFrozen) {
      m.unfreezeWorldMatrix();
      m.parent?.computeWorldMatrix(true);
      m.computeWorldMatrix(true);
      m.freezeWorldMatrix();
    }
  }
  physics.propagateModifiedBodyPositionsToColliders();
  for (const fn of listeners) fn(dx, dz);
}
