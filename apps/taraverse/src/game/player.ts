import {
  ArcRotateCamera,
  MeshBuilder,
  Scene,
  Vector3,
  type Mesh,
} from "@babylonjs/core";
import { Character } from "./character";
import { RAPIER } from "./physics";
import type { Input } from "./input";
import { waterHeight } from "./waves";
import { onRebase } from "./origin";

const WALK = 4.5;
const RUN = 8.5;
const SWIM = 2.6;
const SWIM_FAST = 4.2;
const GRAVITY = -28;
const JUMP = 9;
const HALF = 0.3; // capsule half height (cylinder part)
const RADIUS = 0.3;
const FEET = HALF + RADIUS; // centre -> feet
const HEIGHT = FEET * 2;

/** The boy: a kinematic capsule driven by Rapier's character controller, with wading and swimming. */
/** On-foot camera views (V): close, wide, over the shoulder, through the eyes. */
export type FootView = "near" | "far" | "shoulder" | "first";
const FOOT_VIEWS: FootView[] = ["near", "far", "shoulder", "first"];

export class Player {
  view: FootView = "near";
  /** When a studio camera is live, movement follows this heading (the gameplay camera's alpha) instead. */
  controlAlpha: number | null = null;
  private lastDrag = -10;
  readonly mesh: Mesh;
  readonly camera: ArcRotateCamera;
  readonly pos: Vector3;
  swimming = false;
  submerged = 0; // 0..1 how much of the body is under water
  vel = new Vector3();
  grounded = false;
  driving = false;
  /** Held in place (while travelling and the ground under the destination streams in). */
  frozen = false;
  readonly character: Character;
  private body: RAPIER.RigidBody;
  private collider: RAPIER.Collider;
  private cc: RAPIER.KinematicCharacterController;
  private spawn: Vector3;

  constructor(
    scene: Scene,
    canvas: HTMLCanvasElement,
    private input: Input,
    private physics: RAPIER.World,
    spawn: Vector3,
    private time: () => number,
  ) {
    this.spawn = spawn.clone();
    this.pos = spawn.clone();

    this.mesh = MeshBuilder.CreateCapsule("boy", { height: HEIGHT, radius: RADIUS }, scene);
    // The capsule is just the physics/yaw proxy; the visible boy is a parented rig.
    this.mesh.isVisible = false;
    this.character = new Character(scene, this.mesh, -FEET);

    this.body = physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z));
    this.collider = physics.createCollider(RAPIER.ColliderDesc.capsule(HALF, RADIUS), this.body);
    this.cc = physics.createCharacterController(0.02);
    this.cc.setUp({ x: 0, y: 1, z: 0 });
    this.cc.enableAutostep(0.4, 0.15, true);
    this.cc.enableSnapToGround(0.25);
    this.cc.setMaxSlopeClimbAngle((55 * Math.PI) / 180);
    this.cc.setMinSlopeSlideAngle((65 * Math.PI) / 180);
    this.cc.setApplyImpulsesToDynamicBodies(true);
    this.cc.setCharacterMass(45);

    this.camera = new ArcRotateCamera("cam", -Math.PI / 2, 1.2, 9, spawn.clone(), scene);
    this.camera.attachControl(canvas, true);
    this.camera.lowerRadiusLimit = 3;
    this.camera.upperRadiusLimit = 22;
    this.camera.lowerBetaLimit = 0.25;
    this.camera.upperBetaLimit = 1.55;
    this.camera.wheelPrecision = 30;
    this.camera.panningSensibility = 0;
    this.camera.minZ = 0.4;
    this.camera.maxZ = 200000; // the whole island is in view from the summits
    canvas.addEventListener("pointermove", (e) => {
      if (e.buttons) this.lastDrag = performance.now() / 1000;
    });
    this.mesh.position.copyFrom(this.pos);
    onRebase((dx, dz) => {
      for (const v of [this.pos, this.spawn, this.camera.target]) {
        v.x -= dx;
        v.z -= dz;
      }
    });
  }

  /** Where respawn() puts the player (local). */
  setSpawn(p: Vector3): void {
    this.spawn.copyFrom(p);
  }

  update(dt: number): void {
    if (this.frozen) {
      this.vel.setAll(0);
      this.mesh.position.copyFrom(this.pos);
      this.camera.target.copyFrom(this.pos);
      return;
    }
    if (this.driving) {
      // Position is driven by the car; just keep the proxy mesh and the camera on it.
      this.mesh.position.copyFrom(this.pos);
      return; // the chase camera in main.ts owns the view while driving
    }
    const t = this.time();
    const { x, y } = this.input.axes();

    const surface = waterHeight(this.pos.x, this.pos.z, t);
    const feetY = this.pos.y - FEET;
    this.submerged = Math.min(1, Math.max(0, (surface - feetY) / HEIGHT));
    // Wade when shallow, swim once the water reaches the chest.
    this.swimming = this.submerged > 0.7;

    const ca = this.controlAlpha;
    const fwd = ca === null ? this.pos.subtract(this.camera.position) : new Vector3(-Math.cos(ca), 0, -Math.sin(ca));
    fwd.y = 0;
    fwd.normalize();
    const right = new Vector3(fwd.z, 0, -fwd.x);
    const dir = fwd.scale(y).add(right.scale(x));
    const moving = dir.lengthSquared() > 0;
    if (moving) {
      dir.normalize();
      let diff = Math.atan2(dir.x, dir.z) - this.mesh.rotation.y;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.mesh.rotation.y += diff * Math.min(1, dt * 14);
    }

    let speed = this.input.run ? RUN : WALK;
    if (this.swimming) speed = this.input.run ? SWIM_FAST : SWIM;
    else speed *= 1 - 0.45 * this.submerged; // wading drag
    const targetX = dir.x * speed, targetZ = dir.z * speed;
    const accel = this.swimming ? 4 : 14;
    const k = Math.min(1, accel * dt);
    this.vel.x += (targetX - this.vel.x) * k;
    this.vel.z += (targetZ - this.vel.z) * k;

    if (this.swimming) {
      // Buoyancy: float with the head just above the surface; Ctrl dives, Space pushes up.
      let targetY = surface - 0.35 - FEET + 0.6;
      if (this.input.down("ControlLeft") || this.input.down("KeyC")) targetY = this.pos.y - 3;
      else if (this.input.jump) targetY = surface + 0.4;
      this.vel.y += (Math.max(-2.5, Math.min(3, (targetY - this.pos.y) * 3.5)) - this.vel.y) * Math.min(1, 6 * dt);
    } else {
      if (this.grounded && this.input.jump) {
        this.vel.y = JUMP;
        this.grounded = false;
      }
      this.vel.y += GRAVITY * dt * (1 - 0.35 * this.submerged);
      if (this.grounded && this.vel.y < 0) this.vel.y = -1;
    }

    this.cc.computeColliderMovement(this.collider, { x: this.vel.x * dt, y: this.vel.y * dt, z: this.vel.z * dt });
    const m = this.cc.computedMovement();
    this.grounded = this.cc.computedGrounded();
    // Blocked vertically -> stop vertical speed (landing or hitting a ceiling).
    if (Math.abs(m.y - this.vel.y * dt) > 1e-4 && !this.swimming) {
      if (this.vel.y < 0) this.grounded = true;
      this.vel.y = 0;
    }
    this.pos.x += m.x;
    this.pos.y += m.y;
    this.pos.z += m.z;

    if (this.pos.y < -40) this.respawn();

    this.body.setNextKinematicTranslation(this.pos);
    this.mesh.position.copyFrom(this.pos);
    this.character.update(dt, { speed: Math.hypot(this.vel.x, this.vel.z), running: this.input.run, grounded: this.grounded, swimming: this.swimming, vy: this.vel.y });
    this.aim(dt, right, moving && y > 0);
  }

  /** Where the camera looks for the current view, plus the drift behind you and the wider view when running. */
  private aim(dt: number, right: Vector3, forward: boolean): void {
    const c = this.camera;
    const v = this.view;
    const goal = this.pos.add(new Vector3(0, v === "first" ? 0.5 : v === "shoulder" ? 0.62 : 0.5, 0));
    if (v === "shoulder") goal.addInPlace(right.scale(0.55));
    if (v === "first") goal.addInPlace(new Vector3(Math.sin(this.mesh.rotation.y), 0, Math.cos(this.mesh.rotation.y)).scale(0.12));
    c.target = Vector3.Lerp(c.target, goal, Math.min(1, dt * (v === "first" ? 30 : 12)));
    if (this.controlAlpha !== null) return;
    // Not steering the camera for a while and walking on: it swings round behind you, slowly.
    if (forward && v !== "first" && performance.now() / 1000 - this.lastDrag > 2.5) {
      const yaw = this.mesh.rotation.y;
      const behind = Math.atan2(-Math.cos(yaw), -Math.sin(yaw));
      let d = behind - c.alpha;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      c.alpha += d * Math.min(1, dt * 0.9);
    }
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const fov = 0.8 + (this.input.run && speed > 3 && v !== "first" ? 0.09 : 0);
    c.fov += (fov - c.fov) * Math.min(1, dt * 3);
  }

  /** Next on-foot view (V). */
  cycleView(): FootView {
    this.view = FOOT_VIEWS[(FOOT_VIEWS.indexOf(this.view) + 1) % FOOT_VIEWS.length]!;
    this.applyView();
    return this.view;
  }

  /** Camera limits and distance for the current on-foot view. */
  applyView(): void {
    const c = this.camera;
    const L: Record<FootView, [number, number, number, number, number]> = {
      // radius, lower, upper, lowest beta, highest beta
      near: [6.5, 3, 22, 0.25, 1.55],
      far: [13, 6, 32, 0.25, 1.5],
      shoulder: [2.4, 1.6, 4, 0.35, 1.75],
      first: [0.15, 0.1, 0.2, 0.15, 2.9],
    };
    const [r, lo, hi, b0, b1] = L[this.view];
    c.lowerRadiusLimit = lo;
    c.upperRadiusLimit = hi;
    c.lowerBetaLimit = b0;
    c.upperBetaLimit = b1;
    c.radius = r;
    c.minZ = this.view === "first" ? 0.05 : 0.4;
    this.character.root.setEnabled(!this.driving && this.view !== "first");
  }

  setDriving(on: boolean): void {
    this.driving = on;
    this.character.root.setEnabled(!on);
    this.collider.setEnabled(!on);
    this.vel.setAll(0);
    if (!on) this.applyView();
  }

  teleport(p: Vector3): void {
    this.pos.copyFrom(p);
    this.vel.setAll(0);
    this.body.setTranslation(this.pos, true);
    this.mesh.position.copyFrom(this.pos);
  }

  respawn(): void {
    this.pos.copyFrom(this.spawn);
    this.vel.setAll(0);
    this.body.setTranslation(this.pos, true);
  }
}
