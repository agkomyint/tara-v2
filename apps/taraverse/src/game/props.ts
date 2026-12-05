import { Color3, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial, Vector3 } from "@babylonjs/core";
import { RAPIER } from "./physics";
import { waterHeight } from "./waves";

const RHO_WATER = 1000;
const G = 9.81;

interface Prop {
  mesh: Mesh;
  body: RAPIER.RigidBody;
  points: Vector3[]; // buoyancy sample points in local space
  volume: number;
  size: number;
}

/** Dynamic crates and barrels. They collide, can be pushed, and float with per-point buoyancy. */
export class Props {
  private props: Prop[] = [];
  private crateMat: StandardMaterial;
  private barrelMat: StandardMaterial;

  constructor(private scene: Scene, private physics: RAPIER.World) {
    const mat = (r: number, g: number, b: number) => {
      const m = new StandardMaterial("pm", scene);
      m.diffuseColor = new Color3(r, g, b);
      m.specularColor = Color3.Black();
      return m;
    };
    this.crateMat = mat(0.62, 0.42, 0.2);
    this.barrelMat = mat(0.7, 0.2, 0.18);
  }

  addCrate(x: number, y: number, z: number, size = 0.9, density = 350): void {
    const mesh = MeshBuilder.CreateBox("crate", { size }, this.scene);
    mesh.material = this.crateMat;
    const body = this.physics.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(0.05).setAngularDamping(0.2));
    this.physics.createCollider(RAPIER.ColliderDesc.cuboid(size / 2, size / 2, size / 2).setDensity(density).setFriction(0.7).setRestitution(0.1), body);
    const h = size / 2;
    const points: Vector3[] = [];
    for (const sx of [-h, h]) for (const sy of [-h, h]) for (const sz of [-h, h]) points.push(new Vector3(sx, sy, sz));
    this.props.push({ mesh, body, points, volume: size ** 3, size });
  }

  addBarrel(x: number, y: number, z: number, radius = 0.35, height = 1, density = 300): void {
    const mesh = MeshBuilder.CreateCylinder("barrel", { diameter: radius * 2, height, tessellation: 16 }, this.scene);
    mesh.material = this.barrelMat;
    const body = this.physics.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinearDamping(0.05).setAngularDamping(0.3));
    this.physics.createCollider(RAPIER.ColliderDesc.cylinder(height / 2, radius).setDensity(density).setFriction(0.6).setRestitution(0.1), body);
    const points: Vector3[] = [];
    for (const sy of [-height / 2, height / 2]) {
      points.push(new Vector3(0, sy, 0));
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        points.push(new Vector3(Math.cos(a) * radius, sy, Math.sin(a) * radius));
      }
    }
    this.props.push({ mesh, body, points, volume: Math.PI * radius * radius * height, size: height });
  }

  /** Apply buoyancy + water drag as impulses, then copy physics transforms to meshes. */
  update(dt: number, time: number): void {
    for (const p of this.props) {
      const rot = p.body.rotation();
      const q = new Quaternion(rot.x, rot.y, rot.z, rot.w);
      const t = p.body.translation();
      const centre = new Vector3(t.x, t.y, t.z);
      let wet = 0;
      for (const lp of p.points) {
        const wp = lp.applyRotationQuaternion(q).add(centre);
        const depth = waterHeight(wp.x, wp.z, time) - wp.y;
        // Each point stands for a slab of the body one object-size tall, so its wet fraction ramps over that
        // height. Averaged over top and bottom points this equals (submerged depth / size), i.e. Archimedes.
        const frac = Math.min(1, Math.max(0, depth / p.size + 0.5));
        if (frac <= 0) continue;
        wet += frac;
        const f = (RHO_WATER * G * p.volume * frac) / p.points.length;
        p.body.applyImpulseAtPoint({ x: 0, y: f * dt, z: 0 }, { x: wp.x, y: wp.y, z: wp.z }, true);
      }
      const submerged = wet / p.points.length;
      p.body.setLinearDamping(0.05 + 2.2 * submerged);
      p.body.setAngularDamping(0.2 + 1.8 * submerged);

      p.mesh.position.copyFrom(centre);
      p.mesh.rotationQuaternion = q;
    }
  }
}
