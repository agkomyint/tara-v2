import { Color3, Quaternion, Scene, StandardMaterial, TransformNode, Vector3, type Mesh } from "@babylonjs/core";
import { RAPIER } from "../physics";
import { waterHeight } from "../waves";
import type { CarMeta } from "./catalog";
import { Drivetrain, engineOf, handlingOf, type DriveOutput, type Handling } from "./handling";
import { cloneGroup, loadTemplate, slotMaterial } from "./models";

const REST = 0.3; // suspension rest length
const G = 9.81;
const LOD_DIST = [35, 90]; // metres: lod0 below the first, lod1 below the second, lod2 beyond

/** Player controls: pedals 0..1, steer -1 (left) .. 1 (right). */
export type DriveInput = { throttle: number; brake: number; steer: number; handbrake: boolean; analog?: boolean };

/** Driving aids. Arcade is GTA-like and forgiving; Realistic leaves more to the driver. */
export type Assists = {
  name: string;
  abs: boolean; // brakes never lock, so the car still steers under hard braking
  tcs: number; // traction control strength 0..1 (cuts power while the driven wheels spin)
  esc: number; // stability control strength 0..1 (catches spins)
  airControl: number; // steer and pitch the car in the air
  upright: number; // seconds on its side or roof before the car rights itself
};
export const ARCADE: Assists = { name: "Arcade", abs: true, tcs: 0.7, esc: 1, airControl: 1, upright: 1.2 };
export const REALISTIC: Assists = { name: "Realistic", abs: true, tcs: 0.3, esc: 0, airControl: 0, upright: 4 };

type WheelRig = {
  node: TransformNode;
  spin: TransformNode;
  front: boolean;
  left: boolean;
  driven: number; // share of the drive force
  connY: number;
  radius: number;
  lastRot: number;
  surface: number; // tyre surface speed (m/s)
  slide: number; // 0 gripping … 1 sliding
};

const PARKED: DriveOutput = { force: 0, brake: 1, coast: false, rpm: 0, gear: 0, limiter: false };
const tmpQ = new Quaternion();

/**
 * A drivable car built from its definition: the chassis colliders, wheel positions and suspension come
 * from the model's measurements and the handling from its class and car.json, so an edited model
 * drives correctly after `bun run cars`.
 *
 * Physics runs in fixed steps (`step`, called before every world step); visuals update per frame (`frame`).
 */
export class Vehicle {
  readonly root: TransformNode;
  private prevT = new Vector3();
  private prevR = new Quaternion();
  private havePrev = false;
  readonly body: RAPIER.RigidBody;
  readonly handling: Handling;
  readonly drivetrain: Drivetrain;
  private controller: RAPIER.DynamicRayCastVehicleController;
  private wheels: WheelRig[] = [];
  private visual: Mesh[] = [];
  private lod = -1;
  private loading = -1;
  private steerIn = 0;
  private steer = 0;
  private tcs = 1;
  private flipTime = 0;
  private dragK: number;
  private wheelbase: number;
  private inertia: Vector3;
  private paint: StandardMaterial;
  private tail: StandardMaterial;
  private corners: Vector3[];
  private buoyVolume: number;
  private disposed = false;
  private out: DriveOutput = PARKED;
  private driving = false;
  active = true;
  speed = 0; // signed m/s along the car's forward axis
  inWater = false;
  airborne = false;
  /** Share of the tyres currently sliding (0..1): skid sounds, smoke, marks. */
  skid = 0;

  constructor(private scene: Scene, private physics: RAPIER.World, readonly meta: CarMeta, x: number, y: number, z: number, yaw = 0, paint?: Color3) {
    const { bounds } = meta;
    const h = (this.handling = handlingOf(meta));
    this.drivetrain = new Drivetrain(h, engineOf(meta));
    this.root = new TransformNode(`vehicle_${meta.id}`, scene);
    this.paint = slotMaterial(scene, "paint")!.clone(`paint_${meta.id}`) as StandardMaterial;
    if (paint) this.paint.diffuseColor = paint;
    this.tail = slotMaterial(scene, "taillight")!.clone(`tail_${meta.id}`) as StandardMaterial;

    const width = bounds.max[0] - bounds.min[0];
    const length = bounds.max[2] - bounds.min[2];
    const height = bounds.max[1] - bounds.min[1];
    const midZ = (bounds.max[2] + bounds.min[2]) / 2;
    const radius = meta.wheels.reduce((r, w) => Math.max(r, w.radius), 0.3);
    const m = h.mass;
    // a box's inertia, a little reduced (mass sits towards the middle of a car)
    this.inertia = new Vector3((m / 14) * (height * height + length * length), (m / 14) * (width * width + length * length), (m / 14) * (width * width + height * height));

    this.body = physics.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
        .setAdditionalMassProperties(m, { x: 0, y: h.comHeight, z: midZ + h.comFront }, this.inertia, { x: 0, y: 0, z: 0, w: 1 })
        .setLinearDamping(0) // aero drag and rolling resistance are applied in step()
        .setAngularDamping(0.3)
        .setCanSleep(false),
    );
    // the colliders give the shape only; mass and balance come from the handling above
    const lowY0 = radius * 0.5, lowY1 = Math.max(lowY0 + 0.2, height * 0.55);
    physics.createCollider(
      RAPIER.ColliderDesc.cuboid(width * 0.45, (lowY1 - lowY0) / 2, length * 0.48).setTranslation(0, (lowY0 + lowY1) / 2, midZ).setDensity(0).setFriction(0.4),
      this.body,
    );
    const capY0 = lowY1, capY1 = Math.max(capY0 + 0.1, height * 0.95);
    physics.createCollider(
      RAPIER.ColliderDesc.cuboid(width * 0.36, (capY1 - capY0) / 2, length * 0.25).setTranslation(0, (capY0 + capY1) / 2, midZ - length * 0.05).setDensity(0).setFriction(0.4),
      this.body,
    );

    this.controller = physics.createVehicleController(this.body);
    const sag = G / (4 * h.stiffness);
    const critical = Math.sqrt(h.stiffness); // critical damping per kg for one corner
    let fz = 0, rz = 0, nf = 0, nr = 0;
    for (const w of meta.wheels) {
      const front = w.z > midZ;
      const bx = -w.x; // glTF +x is the car's left; the game's +x is its right
      const connY = w.y + REST - sag;
      const node = new TransformNode(`${w.name}_steer`, scene);
      node.parent = this.root;
      node.position.set(bx, w.y, w.z);
      const spin = new TransformNode(`${w.name}_spin`, scene);
      spin.parent = node;
      if (front) (fz += w.z), nf++;
      else (rz += w.z), nr++;
      this.wheels.push({ node, spin, front, left: bx < 0, driven: 0, connY, radius: w.radius, lastRot: 0, surface: 0, slide: 0 });
      this.controller.addWheel({ x: bx, y: connY, z: w.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, REST, w.radius);
    }
    this.wheelbase = Math.max(1.5, fz / Math.max(1, nf) - rz / Math.max(1, nr));
    // how the drive force is shared between the wheels
    const frontShare = h.drive === "fwd" ? 1 : h.drive === "rwd" ? 0 : h.awdFront;
    for (const w of this.wheels) w.driven = (w.front ? frontShare / Math.max(1, nf) : (1 - frontShare) / Math.max(1, nr));
    this.wheels.forEach((w, i) => {
      this.controller.setWheelSuspensionStiffness(i, h.stiffness);
      this.controller.setWheelSuspensionCompression(i, h.damping * critical * 0.85);
      this.controller.setWheelSuspensionRelaxation(i, h.damping * critical * 1.15);
      this.controller.setWheelMaxSuspensionTravel(i, h.travel);
      this.controller.setWheelMaxSuspensionForce(i, m * 60);
      this.controller.setWheelFrictionSlip(i, h.grip);
      this.controller.setWheelSideFrictionStiffness(i, 1);
    });
    // aero drag balanced so the top gear tops out at the car's top speed
    this.dragK = Math.max(0.1, (this.drivetrain.topGearForce() - 0.012 * m * G) / (h.topSpeed * h.topSpeed));

    const cy = radius * 0.6;
    const hx = width * 0.42, hz = length * 0.42;
    this.corners = [new Vector3(-hx, cy, midZ + hz), new Vector3(hx, cy, midZ + hz), new Vector3(-hx, cy, midZ - hz), new Vector3(hx, cy, midZ - hz)];
    this.buoyVolume = (m / 1000) * 1.55;
    this.frame();
  }

  /** Interpolated (rendered) position: use for the camera so it moves exactly with what is drawn. */
  get viewPos(): Vector3 {
    return this.root.position.clone();
  }

  /** A point in the car's frame placed on the rendered (interpolated) car. */
  viewPoint(x: number, y: number, z: number): Vector3 {
    return new Vector3(x, y, z).applyRotationQuaternion(this.root.rotationQuaternion!).addInPlace(this.root.position);
  }

  viewForward(): Vector3 {
    return new Vector3(0, 0, 1).applyRotationQuaternion(this.root.rotationQuaternion!);
  }

  get pos(): Vector3 {
    const t = this.body.translation();
    return new Vector3(t.x, t.y, t.z);
  }

  get yaw(): number {
    const f = this.forward();
    return Math.atan2(f.x, f.z);
  }

  get rpm(): number {
    return this.out.rpm;
  }

  get gear(): number {
    return this.out.gear;
  }

  get limiter(): boolean {
    return this.out.limiter;
  }

  get braking(): boolean {
    return this.driving && this.out.brake > 0.05;
  }

  /** Unit forward vector in world space. */
  forward(): Vector3 {
    return this.rotate(0, 0, 1);
  }

  /** A point in the car's frame (x right, y up, z forward; origin on the ground) in world space. */
  point(x: number, y: number, z: number): Vector3 {
    return this.rotate(x, y, z).addInPlace(this.pos);
  }

  velocity(): Vector3 {
    const v = this.body.linvel();
    return new Vector3(v.x, v.y, v.z);
  }

  private rotate(x: number, y: number, z: number): Vector3 {
    const r = this.body.rotation();
    tmpQ.set(r.x, r.y, r.z, r.w);
    return new Vector3(x, y, z).applyRotationQuaternion(tmpQ);
  }

  /** Physics off (frozen in place) when the car is far away or its ground hasn't streamed in. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    this.body.setEnabled(on);
    if (!on) this.speed = 0;
  }

  /** Picks the detail level for a camera distance; loads it in the background if needed. */
  setDistance(d: number): void {
    const want = d < LOD_DIST[0]! ? 0 : d < LOD_DIST[1]! ? 1 : 2;
    if (want === this.lod || want === this.loading) return;
    this.loading = want;
    void loadTemplate(this.scene, this.meta, want).then((t) => {
      // a newer request wins, but anything beats showing nothing
      if (this.disposed || (this.loading !== want && this.lod !== -1)) return;
      if (this.loading === want) this.loading = -1;
      for (const m of this.visual) m.dispose();
      const own = (slot: string) => (slot === "paint" ? this.paint : slot === "taillight" ? this.tail : undefined);
      this.visual = cloneGroup(t.body, this.root, own);
      for (const w of this.wheels) {
        const meshes = t.wheels.get(this.meta.wheels[this.wheels.indexOf(w)]!.name);
        if (meshes) this.visual.push(...cloneGroup(meshes, w.spin, own));
      }
      // swappable parts (part_<slot>_<n>): the first of each slot until the garage picks one
      const shown = new Set<string>();
      for (const [name, meshes] of [...t.parts].sort(([a], [b]) => a.localeCompare(b))) {
        const slot = name.replace(/_\d+$/, "");
        if (shown.has(slot)) continue;
        shown.add(slot);
        this.visual.push(...cloneGroup(meshes, this.root, own));
      }
      this.lod = want;
    });
  }

  /**
   * One fixed physics step. `input` null = parked: engine off, brakes on.
   * Call before `world.step()`, with the same dt as the world's timestep.
   */
  step(dt: number, input: DriveInput | null, time: number, assists: Assists): void {
    if (!this.active) return;
    // remember the pose before this physics step so frames between steps can be interpolated
    const pt = this.body.translation(), pr = this.body.rotation();
    this.prevT.set(pt.x, pt.y, pt.z);
    this.prevR.set(pr.x, pr.y, pr.z, pr.w);
    this.havePrev = true;
    const h = this.handling;
    const c = this.controller;
    const b = this.body;
    const m = h.mass;
    const fwd = this.forward();
    const up = this.rotate(0, 1, 0);
    const right = Vector3.Cross(up, fwd);
    const lv = b.linvel();
    const vel = new Vector3(lv.x, lv.y, lv.z);
    const v = vel.length();
    this.speed = Vector3.Dot(vel, fwd);
    this.driving = input !== null;

    // steering: keyboard-friendly ramp, quicker back to centre; the lock narrows with speed
    const target = input?.steer ?? 0;
    const back = target === 0 || Math.sign(target) !== Math.sign(this.steerIn);
    const rate = (input?.analog ? 12 : back ? 6 : 3.2) * dt; // a stick is already smooth
    this.steerIn += Math.max(-rate, Math.min(rate, target - this.steerIn));
    this.steer = this.steerIn * (h.steerLock / (1 + Math.abs(this.speed) / 16));

    // tyre surface speeds from the wheel spin
    let wheelSum = 0;
    let contacts = 0;
    this.wheels.forEach((w, i) => {
      const rot = c.wheelRotation(i) ?? 0;
      w.surface = ((rot - w.lastRot) / dt) * w.radius;
      w.lastRot = rot;
      wheelSum += w.surface * w.driven;
      if (c.wheelIsInContact(i)) contacts++;
    });
    this.airborne = contacts === 0;

    // engine, gearbox, traction control
    const out = input ? this.drivetrain.update(dt, Math.max(0, input.throttle), Math.max(0, input.brake), this.speed, wheelSum) : PARKED;
    this.out = out;
    if (assists.tcs > 0 && out.force !== 0 && !this.airborne) {
      const slip = (Math.abs(wheelSum) - Math.abs(this.speed)) / Math.max(4, Math.abs(this.speed));
      this.tcs = slip > 0.2 ? Math.max(1 - assists.tcs, this.tcs - dt * 8) : Math.min(1, this.tcs + dt * 2.5);
    } else this.tcs = Math.min(1, this.tcs + dt * 4);
    const force = out.force * this.tcs;
    const handbrake = !!input?.handbrake;

    // per wheel: grip (drops while sliding), brakes, drive
    const brakeTotal = out.brake * (input ? h.brake : 0.8) * m * G;
    let sliding = 0;
    this.wheels.forEach((w, i) => {
      let slideTarget = w.slide > 0.5 ? 1 : 0;
      if (c.wheelIsInContact(i)) {
        const p = c.wheelContactPoint(i)!;
        const pv = b.velocityAtPoint(p);
        const s = w.front ? this.steer : 0;
        const dir = fwd.scale(Math.cos(s)).addInPlace(right.scale(Math.sin(s)));
        const axle = Vector3.Cross(up, dir);
        const vf = pv.x * dir.x + pv.y * dir.y + pv.z * dir.z;
        const vs = pv.x * axle.x + pv.y * axle.y + pv.z * axle.z;
        const angle = Math.abs(Math.atan2(vs, Math.max(Math.abs(vf), 2)));
        const spin = Math.abs(w.surface - vf) / Math.max(Math.abs(vf), 3);
        if (Math.hypot(vf, vs) < 2) slideTarget = 0;
        else if (angle > 0.17 || spin > 0.6) slideTarget = 1;
        else if (angle < 0.1 && spin < 0.3) slideTarget = 0;
      } else slideTarget = 0;
      w.slide += (slideTarget - w.slide) * Math.min(1, dt * (slideTarget > w.slide ? 6 : 3));
      sliding += w.slide;

      let grip = h.grip * (w.front ? 1 : h.rearGrip) * (1 - (1 - h.gripSlide) * w.slide);
      if (handbrake && !w.front) grip *= h.handbrakeGrip;
      c.setWheelFrictionSlip(i, grip);

      let brake = (brakeTotal * (w.front ? h.brakeBias : 1 - h.brakeBias)) / 2;
      if (out.coast && w.driven > 0) brake += 0.05 * m * G * w.driven; // engine braking
      if (assists.abs && input) {
        // keep each wheel just under lock-up: the limit is the tyre's grip times its load
        const load = c.wheelSuspensionForce(i) ?? (m * G) / 4;
        brake = Math.min(brake, load * grip * 0.9);
      }
      if (handbrake && !w.front) brake = Math.max(brake, 0.4 * m * G);
      const drive = handbrake && !w.front ? 0 : force * w.driven;
      c.setWheelEngineForce(i, drive);
      c.setWheelBrake(i, drive !== 0 ? 0 : brake * dt);
      c.setWheelSteering(i, w.front ? this.steer : 0);
    });
    this.skid = sliding / this.wheels.length;

    // anti-roll bars: resist one side compressing more than the other
    for (const front of [true, false]) {
      const l = this.wheels.findIndex((w) => w.front === front && w.left);
      const r = this.wheels.findIndex((w) => w.front === front && !w.left);
      if (l < 0 || r < 0 || (!c.wheelIsInContact(l) && !c.wheelIsInContact(r))) continue;
      const diff = (c.wheelSuspensionLength(r) ?? REST) - (c.wheelSuspensionLength(l) ?? REST); // > 0: left is more compressed
      const f = h.antiRoll * m * diff * dt;
      const pl = c.wheelHardPoint(l)!, pr = c.wheelHardPoint(r)!;
      b.applyImpulseAtPoint({ x: up.x * f, y: up.y * f, z: up.z * f }, pl, true);
      b.applyImpulseAtPoint({ x: -up.x * f, y: -up.y * f, z: -up.z * f }, pr, true);
    }

    // aero drag, rolling resistance and downforce
    if (v > 0.3) {
      const drag = (this.dragK * v * v + (this.airborne ? 0 : 0.012 * m * G)) * dt;
      b.applyImpulse({ x: (-vel.x / v) * drag, y: (-vel.y / v) * drag, z: (-vel.z / v) * drag }, true);
    }
    if (!this.airborne) {
      const down = h.downforce * this.speed * this.speed * dt;
      b.applyImpulse({ x: -up.x * down, y: -up.y * down, z: -up.z * down }, true);
    }

    const av = b.angvel();
    const yawRate = av.x * up.x + av.y * up.y + av.z * up.z;
    // stability control: damp yaw beyond what the steering asks for, unless the handbrake is held
    if (assists.esc > 0 && !this.airborne && !handbrake && v > 5) {
      const latMax = (1.2 * G) / v;
      const want = Math.max(-latMax, Math.min(latMax, (this.speed * Math.tan(this.steer)) / this.wheelbase));
      const err = yawRate - want;
      const excess = Math.abs(err) - 0.35;
      if (excess > 0) {
        const t = -Math.sign(err) * excess * 2.5 * assists.esc * this.inertia.y * dt;
        b.applyTorqueImpulse({ x: up.x * t, y: up.y * t, z: up.z * t }, true);
      }
    }
    // air control: throttle/brake pitch, steering yaws
    if (this.airborne && input && assists.airControl > 0) {
      const pitch = (input.throttle - input.brake) * 2.2 * this.inertia.x * dt * assists.airControl;
      const yaw = input.steer * 1.8 * this.inertia.y * dt * assists.airControl;
      b.applyTorqueImpulse({ x: right.x * pitch + up.x * yaw, y: right.y * pitch + up.y * yaw, z: right.z * pitch + up.z * yaw }, true);
    }
    // on its side or roof and nearly stopped: roll back onto the wheels
    if (up.y < 0.45 && v < 3) this.flipTime += dt;
    else if (up.y > 0.85) this.flipTime = 0;
    if (this.flipTime > assists.upright) {
      let axis = Vector3.Cross(up, Vector3.Up());
      if (axis.length() < 0.2) axis = fwd.clone(); // upside down exactly: pick a side
      axis.normalize();
      const t = 9 * this.inertia.z * dt;
      b.applyTorqueImpulse({ x: axis.x * t, y: axis.y * t, z: axis.z * t }, true);
      if (up.y < 0.3) b.applyImpulse({ x: 0, y: m * G * 0.7 * dt, z: 0 }, true);
    }

    c.updateVehicle(dt);
    this.buoyancy(dt, time);
  }

  private buoyancy(dt: number, time: number): void {
    const r = this.body.rotation();
    tmpQ.set(r.x, r.y, r.z, r.w);
    const c = this.pos;
    let wet = 0;
    for (const corner of this.corners) {
      const wp = corner.applyRotationQuaternion(tmpQ).addInPlace(c);
      const frac = Math.min(1, Math.max(0, (waterHeight(wp.x, wp.z, time) - wp.y) / 1.0 + 0.1));
      if (frac <= 0) continue;
      wet += frac;
      const f = (1000 * G * this.buoyVolume * frac) / 4;
      this.body.applyImpulseAtPoint({ x: 0, y: f * dt, z: 0 }, { x: wp.x, y: wp.y, z: wp.z }, true);
    }
    this.inWater = wet > 0.5;
    const s = wet / 4;
    this.body.setLinearDamping(1.5 * s);
    this.body.setAngularDamping(0.3 + 2 * s);
  }

  /**
   * Moves the visuals to the physics state. Call once per rendered frame with alpha = how far the render time
   * sits between the last two physics steps (0..1), so the car glides smoothly at any frame rate.
   */
  /** Floating-origin shift (the body and root were already moved). */
  shift(dx: number, dz: number): void {
    this.prevT.x -= dx;
    this.prevT.z -= dz;
  }

  frame(alpha = 1): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.root.rotationQuaternion ??= new Quaternion();
    tmpQ.set(r.x, r.y, r.z, r.w);
    if (this.havePrev && alpha < 1) {
      this.root.position.set(t.x, t.y, t.z);
      Vector3.LerpToRef(this.prevT, this.root.position, alpha, this.root.position);
      Quaternion.SlerpToRef(this.prevR, tmpQ, alpha, this.root.rotationQuaternion);
    } else {
      this.root.position.set(t.x, t.y, t.z);
      this.root.rotationQuaternion.copyFrom(tmpQ);
    }
    const sag = G / (4 * this.handling.stiffness);
    this.wheels.forEach((w, i) => {
      const len = this.controller.wheelSuspensionLength(i) ?? REST - sag;
      w.node.position.y = w.connY - len;
      w.node.rotation.y = w.front ? this.steer : 0;
      w.spin.rotation.x = -(this.controller.wheelRotation(i) ?? 0);
    });
    const glow = this.braking ? 1 : this.driving ? 0.3 : 0.12;
    this.tail.emissiveColor.set(glow, 0.02, 0.02);
  }

  respawnAt(x: number, y: number, z: number, yaw = Math.PI / 2): void {
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.flipTime = 0;
    this.havePrev = false;
    this.frame();
  }

  dispose(): void {
    this.disposed = true;
    this.physics.removeVehicleController(this.controller);
    this.physics.removeRigidBody(this.body);
    this.root.dispose();
    this.paint.dispose();
    this.tail.dispose();
  }
}
