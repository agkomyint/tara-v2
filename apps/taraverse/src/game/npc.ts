import { Scene, TransformNode, Vector3 } from "@babylonjs/core";
import { Character, type Gesture, type Palette } from "./character";
import { onRebase } from "./origin";
import { heightAt } from "./terrain";

/**
 * A story character. It stands, turns to face the player when they come close, and can be directed in
 * cutscenes: walk or run to a point, face something, play a gesture.
 */
export class Npc {
  readonly root: TransformNode;
  private character: Character;
  private yawNow: number;
  private faceYaw: number | null = null;
  private goal: { x: number; z: number; run: boolean; done: () => void } | null = null;
  private speed = 0;
  private unlisten: () => void;
  /** Turn toward the player when they are close (off while directed). */
  lookAtPlayer = true;

  constructor(scene: Scene, readonly name: string, x: number, z: number, yawDeg: number, pal: Palette, scale = 1.45) {
    this.root = new TransformNode(`npc-${name}`, scene);
    this.root.position.set(x, heightAt(x, z), z);
    this.root.scaling.setAll(scale);
    this.yawNow = (yawDeg * Math.PI) / 180;
    this.root.rotation.y = this.yawNow;
    this.character = new Character(scene, this.root, 0, pal);
    this.unlisten = onRebase((dx, dz) => {
      if (this.goal) {
        this.goal.x -= dx;
        this.goal.z -= dz;
      }
    });
  }

  get pos(): Vector3 {
    return this.root.position;
  }

  /** Heading in radians (0 = +z). */
  get yaw(): number {
    return this.yawNow;
  }

  /** Walks (or runs) to a point; resolves on arrival. */
  walkTo(x: number, z: number, run = false): Promise<void> {
    this.goal?.done();
    return new Promise((done) => (this.goal = { x, z, run, done }));
  }

  /** Jumps straight to the end of the current walk. */
  finishMove(): void {
    const g = this.goal;
    if (!g) return;
    const p = this.root.position;
    const a = Math.atan2(g.x - p.x, g.z - p.z);
    if (Math.hypot(g.x - p.x, g.z - p.z) > 0.05) this.yawNow = a;
    p.set(g.x, heightAt(g.x, g.z), g.z);
    this.goal = null;
    this.speed = 0;
    g.done();
  }

  /** Turns to face a point (or a heading in degrees); null goes back to normal. */
  face(to: Vector3 | number | null): void {
    if (to === null) this.faceYaw = null;
    else if (typeof to === "number") this.faceYaw = (to * Math.PI) / 180;
    else this.faceYaw = Math.atan2(to.x - this.root.position.x, to.z - this.root.position.z);
  }

  /** Turns at once (for setting up a shot). */
  snapFace(to: Vector3 | number): void {
    this.face(to);
    this.yawNow = this.faceYaw!;
  }

  gesture(g: Gesture): void {
    this.character.setGesture(g);
  }

  /** Turns the head toward a point without turning the body (null looks straight ahead). */
  lookAt(at: Vector3 | null): void {
    if (!at) {
      this.character.headYaw = 0;
      return;
    }
    const a = Math.atan2(at.x - this.root.position.x, at.z - this.root.position.z);
    const d = Math.atan2(Math.sin(a - this.yawNow), Math.cos(a - this.yawNow));
    this.character.headYaw = Math.max(-1.1, Math.min(1.1, d));
  }

  dispose(): void {
    this.goal?.done();
    this.unlisten();
    this.root.dispose();
  }

  update(dt: number, player: Vector3): void {
    const p = this.root.position;
    let want: number | null = this.faceYaw;
    let speed = 0;
    if (this.goal) {
      const g = this.goal;
      const dx = g.x - p.x, dz = g.z - p.z;
      const d = Math.hypot(dx, dz);
      const v = g.run ? 4.6 : 1.7;
      if (d < 0.12) this.finishMove();
      else {
        want = Math.atan2(dx, dz);
        const step = Math.min(d, v * Math.min(1, d / 0.6 + 0.35) * dt);
        p.x += (dx / d) * step;
        p.z += (dz / d) * step;
        speed = step / Math.max(dt, 1e-4);
      }
    } else if (want === null && this.lookAtPlayer) {
      const dx = player.x - p.x, dz = player.z - p.z;
      if (dx * dx + dz * dz < 36) want = Math.atan2(dx, dz);
    }
    p.y = heightAt(p.x, p.z);
    if (want !== null) {
      const d = Math.atan2(Math.sin(want - this.yawNow), Math.cos(want - this.yawNow));
      this.yawNow += d * Math.min(1, dt * (this.goal ? 8 : 4));
    }
    this.root.rotation.y = this.yawNow;
    this.speed += (speed - this.speed) * Math.min(1, dt * 10);
    // The pose is for a 1.2 m kid; adults are scaled up, so their stride speed is in kid metres.
    const s = this.speed / this.root.scaling.y;
    this.character.update(dt, { speed: s, running: !!this.goal?.run, grounded: true, swimming: false, vy: 0 });
  }
}
