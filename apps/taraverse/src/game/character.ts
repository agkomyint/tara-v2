import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode } from "@babylonjs/core";

export interface Palette { skin: [number, number, number]; hair: [number, number, number]; shirt: [number, number, number]; pants: [number, number, number]; shoe?: [number, number, number]; pack?: [number, number, number] | null }

export interface PoseState {
  speed: number; // horizontal m/s
  running: boolean;
  grounded: boolean;
  swimming: boolean;
  vy: number;
}

/** Upper-body acting for cutscenes; it blends over the walk cycle. */
export type Gesture = "none" | "wave" | "point" | "nod" | "shrug" | "talk" | "cross" | "salute";

const PIV = 0.6; // body pivot height above the feet (about the waist/centre of mass)

/** A procedural kid, ~1.2 m tall: head, hair, torso, arms, legs, shoes and a backpack, animated by pose. +Z is forward. */
export class Character {
  readonly root: TransformNode;
  private body: TransformNode;
  private head: TransformNode;
  private armL: TransformNode;
  private armR: TransformNode;
  private legL: TransformNode;
  private legR: TransformNode;
  private phase = 0;
  private swimBlend = 0;
  private airBlend = 0;
  private moveBlend = 0;
  private t = 0;
  private gesture: Gesture = "none";
  private gestureT = 0;
  private gestureBlend = 0;
  /** Extra head turn (radians, + = left) for looking at someone. */
  headYaw = 0;

  constructor(scene: Scene, parent: TransformNode, feetOffset: number, pal?: Palette) {
    const mat = (r: number, g: number, b: number): StandardMaterial => {
      const m = new StandardMaterial("cm", scene);
      m.diffuseColor = new Color3(r, g, b);
      m.specularColor = Color3.Black();
      return m;
    };
    const skin = pal ? mat(...pal.skin) : mat(0.93, 0.74, 0.58);
    const hair = pal ? mat(...pal.hair) : mat(0.14, 0.09, 0.06);
    const shirt = pal ? mat(...pal.shirt) : mat(0.86, 0.38, 0.2);
    const pants = pal ? mat(...pal.pants) : mat(0.2, 0.28, 0.45);
    const shoe = pal?.shoe ? mat(...pal.shoe) : mat(0.9, 0.9, 0.88);
    const pack = mat(...(pal?.pack ?? [0.15, 0.5, 0.52]));
    const dark = mat(0.03, 0.03, 0.04);

    this.root = new TransformNode("boyRig", scene);
    this.root.parent = parent;
    this.root.position.y = feetOffset;
    this.rootBase = feetOffset;
    this.body = new TransformNode("boyBody", scene);
    this.body.parent = this.root;
    this.body.position.y = PIV;

    const add = (m: Mesh, p: TransformNode, material: StandardMaterial, x: number, y: number, z: number): Mesh => {
      m.material = material;
      m.parent = p;
      m.position.set(x, y, z);
      return m;
    };
    // Coordinates below are absolute heights above the feet; the body pivot sits at PIV.
    const pivot = (name: string, x: number, y: number, parentNode: TransformNode = this.body) => {
      const n = new TransformNode(name, scene);
      n.parent = parentNode;
      n.position.set(x, y - (parentNode === this.body ? PIV : 0), 0);
      return n;
    };

    // Torso and backpack.
    add(MeshBuilder.CreateBox("torso", { width: 0.3, height: 0.4, depth: 0.18 }, scene), this.body, shirt, 0, 0.72 - PIV, 0);
    if (pal?.pack !== null) {
      add(MeshBuilder.CreateBox("pack", { width: 0.24, height: 0.3, depth: 0.12 }, scene), this.body, pack, 0, 0.74 - PIV, -0.15);
    add(MeshBuilder.CreateBox("strapL", { width: 0.04, height: 0.32, depth: 0.2 }, scene), this.body, dark, -0.09, 0.74 - PIV, -0.0);
    add(MeshBuilder.CreateBox("strapR", { width: 0.04, height: 0.32, depth: 0.2 }, scene), this.body, dark, 0.09, 0.74 - PIV, -0.0);
    }

    // Head, hair cap, eyes.
    this.head = pivot("head", 0, 0.94);
    add(MeshBuilder.CreateSphere("skull", { diameter: 0.27, segments: 16 }, scene), this.head, skin, 0, 0.12, 0);
    add(MeshBuilder.CreateSphere("hair", { diameter: 0.29, segments: 16, slice: 0.55 }, scene), this.head, hair, 0, 0.145, -0.005);
    for (const sx of [-0.05, 0.05]) add(MeshBuilder.CreateSphere("eye", { diameter: 0.032, segments: 6 }, scene), this.head, dark, sx, 0.12, 0.128);

    // Arms hang from the shoulders: sleeve then skin.
    const arm = (side: number): TransformNode => {
      const a = pivot("arm", side * 0.2, 0.9);
      add(MeshBuilder.CreateCylinder("sleeve", { diameter: 0.09, height: 0.16, tessellation: 8 }, scene), a, shirt, 0, -0.08, 0);
      add(MeshBuilder.CreateCylinder("forearm", { diameter: 0.075, height: 0.2, tessellation: 8 }, scene), a, skin, 0, -0.26, 0);
      add(MeshBuilder.CreateSphere("hand", { diameter: 0.08, segments: 6 }, scene), a, skin, 0, -0.38, 0);
      return a;
    };
    this.armL = arm(-1);
    this.armR = arm(1);

    // Legs hang from the hips, with shoes.
    const leg = (side: number): TransformNode => {
      const l = pivot("leg", side * 0.08, 0.52);
      add(MeshBuilder.CreateCylinder("thigh", { diameter: 0.11, height: 0.46, tessellation: 8 }, scene), l, pants, 0, -0.23, 0);
      add(MeshBuilder.CreateBox("shoe", { width: 0.1, height: 0.07, depth: 0.19 }, scene), l, shoe, 0, -0.485, 0.04);
      return l;
    };
    this.legL = leg(-1);
    this.legR = leg(1);
  }

  /** Smoothly blend toward the current pose and drive the limb swing from distance travelled. */
  update(dt: number, s: PoseState): void {
    this.t += dt;
    const k = (r: number) => Math.min(1, r * dt);
    const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
    this.swimBlend = lerp(this.swimBlend, s.swimming ? 1 : 0, k(6));
    this.airBlend = lerp(this.airBlend, !s.grounded && !s.swimming ? 1 : 0, k(10));
    this.moveBlend = lerp(this.moveBlend, Math.min(1, s.speed / 3), k(10));

    // Stride cadence follows speed so feet don't skate.
    this.phase += dt * (s.swimming ? 2.5 + s.speed * 0.8 : 3 + s.speed * 1.15);
    const sw = Math.sin(this.phase);
    const run = s.running ? 1 : 0.7;

    const walkAmp = 0.75 * this.moveBlend * run * (1 - this.airBlend) * (1 - this.swimBlend);
    const legSwing = sw * walkAmp;
    const armSwing = -sw * walkAmp * 0.9;
    const breathe = Math.sin(this.t * 1.8) * 0.02 * (1 - this.moveBlend);

    // Swimming: lie forward, crawl arms, flutter kick.
    const crawl = Math.sin(this.phase * 0.9);
    const swimAmp = this.swimBlend * (0.4 + 0.6 * Math.min(1, s.speed / 2));
    this.body.rotation.x = 1.25 * this.swimBlend + 0.12 * this.moveBlend * (s.running ? 1 : 0.5) * (1 - this.swimBlend);
    this.root.position.y = lerp(this.root.position.y, this.swimBlend > 0.5 ? this.baseY + 0.14 : this.baseY, k(8));

    // Jump / fall: arms up and out, legs apart; falling flails a little more.
    const air = this.airBlend;
    const up = s.vy > 0 ? 1 : 0.6;
    const armX = armSwing * (1 - this.swimBlend) + crawl * 2.6 * swimAmp - air * 2.3 * up;
    this.armL.rotation.x = armX;
    this.armR.rotation.x = (armSwing * -1) * (1 - this.swimBlend) - crawl * 2.6 * swimAmp - air * 2.3 * up;
    this.armL.rotation.z = -0.08 - air * 0.5 * (1 - this.swimBlend);
    this.armR.rotation.z = 0.08 + air * 0.5 * (1 - this.swimBlend);
    if (this.swimBlend > 0.3) {
      this.armL.rotation.x += Math.PI * this.swimBlend; // arms reach overhead while lying forward
      this.armR.rotation.x += Math.PI * this.swimBlend;
    }

    const kick = Math.sin(this.phase * 2.2) * 0.45 * swimAmp * this.swimBlend;
    this.legL.rotation.x = legSwing * (1 - air) + air * 0.5 + kick;
    this.legR.rotation.x = -legSwing * (1 - air) - air * 0.3 - kick;

    // Head bob and look-ahead.
    this.head.rotation.x = -0.12 * this.moveBlend - 0.6 * this.swimBlend;
    this.body.position.y = PIV + breathe + Math.abs(Math.cos(this.phase)) * 0.03 * walkAmp;
    this.head.rotation.y = lerp(this.head.rotation.y, this.headYaw, k(6));
    this.act(dt);
  }

  /** Plays a gesture ("none" returns to the plain pose). */
  setGesture(g: Gesture): void {
    if (g !== this.gesture) this.gestureT = 0;
    this.gesture = g;
  }

  private act(dt: number): void {
    this.gestureT += dt;
    const on = this.gesture !== "none";
    this.gestureBlend += ((on ? 1 : 0) - this.gestureBlend) * Math.min(1, dt * 7);
    const b = this.gestureBlend;
    if (b < 0.01) return;
    const t = this.gestureT;
    const mix = (n: TransformNode, axis: "x" | "y" | "z", v: number) => (n.rotation[axis] += (v - n.rotation[axis]) * b);
    switch (this.gesture) {
      case "wave":
        mix(this.armR, "x", -0.4);
        mix(this.armR, "z", 2.6 + Math.sin(t * 9) * 0.35);
        break;
      case "point":
        mix(this.armR, "x", -1.5);
        mix(this.armR, "z", 0.15);
        break;
      case "salute":
        mix(this.armR, "x", -2.3);
        mix(this.armR, "z", -0.9);
        break;
      case "nod":
        mix(this.head, "x", 0.12 + Math.max(0, Math.sin(t * 7)) * 0.3 * Math.max(0, 1 - t / 1.6));
        break;
      case "shrug":
        mix(this.armL, "x", -0.5);
        mix(this.armR, "x", -0.5);
        mix(this.armL, "z", -0.55);
        mix(this.armR, "z", 0.55);
        mix(this.head, "z", 0.15);
        break;
      case "talk":
        mix(this.armR, "x", -0.7 + Math.sin(t * 3.1) * 0.25);
        mix(this.armL, "x", -0.25 + Math.sin(t * 2.3 + 1) * 0.15);
        mix(this.head, "x", Math.sin(t * 4.3) * 0.05);
        break;
      case "cross":
        mix(this.armL, "x", -1.2);
        mix(this.armR, "x", -1.2);
        mix(this.armL, "y", 0.9);
        mix(this.armR, "y", -0.9);
        break;
    }
  }

  private rootBase = 0;
  private get baseY(): number {
    return this.rootBase;
  }
}
