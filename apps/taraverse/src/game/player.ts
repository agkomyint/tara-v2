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
export class Player {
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

    const fwd = this.pos.subtract(this.camera.position);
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
    this.camera.target = Vector3.Lerp(this.camera.target, this.pos.add(new Vector3(0, 0.5, 0)), Math.min(1, dt * 12));
  }

  setDriving(on: boolean): void {
    this.driving = on;
    this.character.root.setEnabled(!on);
    this.collider.setEnabled(!on);
    this.vel.setAll(0);
    this.camera.radius = on ? 6 : 9;
    this.camera.upperRadiusLimit = on ? 16 : 22;
    this.camera.lowerRadiusLimit = on ? 4 : 3;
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
