import { ArcRotateCamera, Vector3 } from "@babylonjs/core";
import { RAPIER } from "../physics";
import { heightAt, WATER_Y } from "../terrain";
import type { Vehicle } from "./vehicle";

export type CameraView = "near" | "far" | "hood" | "cockpit";
const VIEWS: CameraView[] = ["near", "far", "hood", "cockpit"];
const BASE_FOV = 0.8;

/**
 * Driving camera in the GTA style: a spring arm behind the car that lags a little, swings round to the
 * direction of travel, pulls in when a wall is in the way, stays above the ground and widens its view at speed.
 * V cycles chase near / chase far / hood / cockpit; C (held) looks back; dragging the mouse orbits for a moment.
 *
 * It drives the game's single ArcRotateCamera (the graphics pipeline is attached to it), so first-person
 * views are an orbit with a tiny radius around a point just ahead of the eye.
 */
export class ChaseCamera {
  view: CameraView = "near";
  lookBack = false;
  private lastLook = -10;
  private radius = 6;
  private heading = 0;
  private targetY = 0;
  private eyeY = 0;
  private car: Vehicle | undefined;

  constructor(private cam: ArcRotateCamera, private physics: RAPIER.World, canvas: HTMLCanvasElement) {
    canvas.addEventListener("pointermove", (e) => {
      if (e.buttons) this.lastLook = performance.now() / 1000;
    });
  }

  cycle(): CameraView {
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length]!;
    this.snap();
    return this.view;
  }

  get firstPerson(): boolean {
    return this.view === "hood" || this.view === "cockpit";
  }

  /** Takes over the camera for a car. */
  attach(car: Vehicle): void {
    this.car = car;
    const c = this.cam;
    c.lowerRadiusLimit = 0.2;
    c.upperRadiusLimit = 40;
    c.lowerBetaLimit = 0.05;
    c.upperBetaLimit = Math.PI - 0.05;
    c.minZ = 0.05;
    this.snap();
  }

  /** Hands the camera back to the on-foot settings. */
  detach(): void {
    this.car = undefined;
    const c = this.cam;
    c.fov = BASE_FOV;
    c.lowerRadiusLimit = 3;
    c.upperRadiusLimit = 22;
    c.lowerBetaLimit = 0.25;
    c.upperBetaLimit = 1.55;
    c.minZ = 0.1;
    c.radius = 9;
    c.beta = Math.min(c.beta, 1.3);
  }

  private snap(): void {
    if (!this.car) return;
    this.radius = this.armLength();
    const f = this.car.viewForward();
    this.heading = Math.atan2(f.x, f.z);
    this.update(1, true);
  }

  private dims() {
    const b = this.car!.meta.bounds;
    return { width: b.max[0] - b.min[0], height: b.max[1] - b.min[1], length: b.max[2] - b.min[2], midZ: (b.max[2] + b.min[2]) / 2 };
  }

  private armLength(): number {
    const { length, height } = this.dims();
    const base = length * 0.75 + height * 1.3 + 0.8;
    return this.view === "far" ? base * 1.55 : base;
  }

  update(dt: number, snap = false): void {
    const car = this.car;
    if (!car) return;
    const c = this.cam;
    const speed = Math.abs(car.speed);
    // exponential smoothing: the same feel at 30, 60 or 144 fps
    const k = (rate: number) => (snap ? 1 : 1 - Math.exp(-rate * dt));
    const { height, length, midZ, width } = this.dims();
    const tuned = car.meta.camera;
    const fast = Math.min(1, speed / 60);

    // field of view widens a little with speed
    c.fov += (BASE_FOV + fast * 0.2 - c.fov) * k(2);

    // everything follows the rendered (interpolated) car, so camera and car never judder against each other
    if (this.firstPerson) {
      const eye =
        this.view === "hood"
          ? car.viewPoint(tuned?.hood?.[0] ?? 0, tuned?.hood?.[1] ?? height * 0.78, tuned?.hood?.[2] ?? midZ + length * 0.22)
          : // left-hand drive: the driver sits on the car's left (game -x)
            car.viewPoint(tuned?.cockpit?.[0] ?? -width * 0.2, tuned?.cockpit?.[1] ?? height * 0.8, tuned?.cockpit?.[2] ?? midZ + length * 0.02);
      const fw = car.viewForward();
      const dir = this.lookBack ? fw.scale(-1) : fw;
      c.target.copyFrom(eye.add(dir.scale(0.6)));
      c.setPosition(eye);
      return;
    }

    const pos = car.viewPos;
    const fw = car.viewForward();

    // heading the arm sits behind: the car's nose, eased toward the direction of travel at speed (not while sliding slowly)
    const vel = car.velocity();
    const flat = new Vector3(vel.x, 0, vel.z);
    let dir = new Vector3(fw.x, 0, fw.z).normalize();
    if (car.speed > 8) dir = Vector3.Lerp(dir, flat.normalize(), 0.3 * Math.min(1, (car.speed - 8) / 10)).normalize();
    if (this.lookBack) dir.scaleInPlace(-1);
    const want = Math.atan2(dir.x, dir.z);
    let d = want - this.heading;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.heading += this.lookBack || snap ? d : d * k(3 + speed * 0.05);

    // target: horizontal tracks the car tightly, vertical is heavily damped so bumps and suspension don't bob the view
    const ty = pos.y + height * 0.75;
    if (snap) this.targetY = ty;
    else this.targetY += (ty - this.targetY) * k(3.5);
    const ahead = flat.scale(Math.min(0.1, 5 / Math.max(1, flat.length())));
    const target = new Vector3(pos.x + ahead.x, this.targetY, pos.z + ahead.z);

    // arm: behind and above; a bit longer at speed but never lower
    const arm = this.armLength() * (1 + fast * 0.1);
    const lift = height * 0.7 + 1.1;
    const pitch = Math.atan2(lift, arm);
    const back = new Vector3(-Math.sin(this.heading) * Math.cos(pitch), Math.sin(pitch), -Math.cos(this.heading) * Math.cos(pitch));

    // walls and buildings pull the arm in (quickly but smoothly); the ground is handled separately below
    let reach = arm;
    const hit = this.physics.castRay(new RAPIER.Ray(target, back), arm, true, undefined, undefined, undefined, car.body, (col) =>
      col.shape.type !== RAPIER.ShapeType.HeightField && !!col.parent()?.isFixed(),
    );
    if (hit) reach = Math.max(1.5, hit.timeOfImpact - 0.4);
    this.radius += (reach - this.radius) * (snap ? 1 : reach < this.radius ? k(14) : k(2.5));

    const looking = !snap && !this.lookBack && performance.now() / 1000 - this.lastLook < 1.6;
    if (looking) {
      // mouse orbit: keep the user's angles, just follow the car
      c.target.copyFrom(target);
      c.radius = this.radius;
      this.eyeY = c.position.y;
      return;
    }

    const eye = target.add(back.scale(this.radius));
    // stay above the ground and the sea, eased so slopes don't jolt the view
    const floor = Math.max(heightAt(eye.x, eye.z), WATER_Y) + 1.0;
    const eyeGoal = Math.max(eye.y, floor);
    this.eyeY = snap ? eyeGoal : this.eyeY + (eyeGoal - this.eyeY) * k(eyeGoal > this.eyeY ? 12 : 4);
    eye.y = Math.max(this.eyeY, floor - 0.4);
    c.target.copyFrom(target);
    c.setPosition(eye);
  }
}
