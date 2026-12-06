import { Scene, Vector3, type Node } from "@babylonjs/core";
import type { Palette } from "../game/character";
import { Npc } from "../game/npc";
import { onRebase } from "../game/origin";
import { hash2 } from "../game/rand";
import { origin } from "../game/terrain";
import type { Person, Sim } from "./world";

/**
 * 3D bodies for the people near the player. Everyone else stays as data in the simulation; a body appears as
 * someone comes within range and walks to wherever their brain sends them.
 */
const SHOW = 200; // metres
const HIDE = 240;
const MAX = 36;

const SKIN: [number, number, number][] = [[0.96, 0.8, 0.66], [0.87, 0.67, 0.5], [0.72, 0.52, 0.36], [0.55, 0.38, 0.25], [0.4, 0.27, 0.18]];
const HAIR: [number, number, number][] = [[0.08, 0.06, 0.05], [0.2, 0.13, 0.08], [0.35, 0.22, 0.12], [0.55, 0.4, 0.22]];
const SHIRT: Record<string, [number, number, number]> = { farmer: [0.36, 0.55, 0.25], fisher: [0.2, 0.42, 0.7], worker: [0.85, 0.5, 0.15], guard: [0.5, 0.1, 0.12] };
const PANTS: [number, number, number][] = [[0.2, 0.22, 0.28], [0.35, 0.3, 0.24], [0.15, 0.2, 0.35], [0.4, 0.4, 0.42]];

/** Families share a skin tone (by surname); hair greys with age; the shirt shows the job. */
function palette(sim: Sim, p: Person): Palette {
  // hash2 can be negative: make it unsigned before using it as an index.
  const h = hash2(p.id, 17) >>> 0, fam = hash2(p.last.length * 31 + p.last.charCodeAt(0), p.last.charCodeAt(1) || 0) >>> 0;
  const age = sim.age(p);
  const pastel: [number, number, number] = [0.5 + ((h >>> 3) % 50) / 100, 0.5 + ((h >>> 9) % 50) / 100, 0.5 + ((h >>> 15) % 50) / 100];
  return {
    skin: SKIN[fam % SKIN.length]!,
    hair: age > 60 ? [0.75, 0.73, 0.7] : HAIR[(fam >>> 4) % HAIR.length]!,
    shirt: SHIRT[p.job] ?? pastel,
    pants: PANTS[(h >>> 5) % PANTS.length]!,
    pack: age < 16 ? [0.15, 0.5, 0.52] : null,
  };
}

/** The rig is a 1.2 m kid at scale 1: grown-ups are 1.45, children grow into it. */
const scaleFor = (age: number) => (age >= 18 ? 1.45 : 0.55 + (Math.max(0, age) / 18) * 0.9);

interface Body { npc: Npc; tx: number; tz: number; scale: number }

export class Bodies {
  private shown = new Map<number, Body>();
  private wait = 0;

  constructor(private scene: Scene, private sim: Sim) {
    onRebase((dx, dz) => {
      for (const b of this.shown.values()) {
        b.tx -= dx;
        b.tz -= dz;
      }
    });
  }

  /** The person a picked mesh belongs to, if it is one of the bodies. */
  personOf(node: Node | null): Person | undefined {
    for (let n: Node | null = node; n; n = n.parent) {
      const id = (n.metadata as { person?: number } | null)?.person;
      if (id !== undefined) return this.sim.get(id);
    }
    return undefined;
  }

  /** The closest shown person within `r` metres of a local point. */
  nearest(at: Vector3, r: number): Person | undefined {
    let best: Person | undefined, bd = r;
    for (const [id, b] of this.shown) {
      if (!b.npc.root.isEnabled()) continue;
      const d = Math.hypot(b.npc.pos.x - at.x, b.npc.pos.z - at.z);
      if (d < bd) {
        bd = d;
        best = this.sim.get(id);
      }
    }
    return best;
  }

  /** Where a person's body stands (local), if shown. */
  bodyPos(id: number): Vector3 | undefined {
    return this.shown.get(id)?.npc.pos;
  }

  update(dt: number, player: Vector3): void {
    this.wait -= dt;
    if (this.wait <= 0) {
      this.wait = 0.5;
      this.refresh(player);
    }
    for (const [id, b] of this.shown) {
      const p = this.sim.get(id);
      if (!p?.alive || p.brain === "human") {
        b.npc.dispose();
        this.shown.delete(id);
        continue;
      }
      const lx = p.at.x - origin.x, lz = p.at.z - origin.z;
      if (Math.abs(lx - b.tx) + Math.abs(lz - b.tz) > 0.5) {
        b.tx = lx;
        b.tz = lz;
        const d = Math.hypot(b.npc.pos.x - lx, b.npc.pos.z - lz);
        void b.npc.walkTo(lx, lz, d > 40);
        if (d > 150) b.npc.finishMove(); // too far to watch them walk
      }
      // Asleep at home: indoors, out of sight.
      const indoors = p.doing === "sleep" && Math.hypot(b.npc.pos.x - lx, b.npc.pos.z - lz) < 1;
      b.npc.root.setEnabled(!indoors);
      const s = scaleFor(this.sim.age(p));
      if (Math.abs(s - b.scale) > 0.02) {
        b.scale = s;
        b.npc.root.scaling.setAll(s);
      }
      b.npc.update(dt, player);
    }
  }

  private refresh(player: Vector3): void {
    const px = player.x + origin.x, pz = player.z + origin.z;
    const near: { p: Person; d: number }[] = [];
    for (const p of this.sim.people) {
      if (!p.alive || p.brain === "human") continue;
      const d = Math.hypot(p.at.x - px, p.at.z - pz);
      if (d < HIDE) near.push({ p, d });
    }
    near.sort((a, b) => a.d - b.d);
    const keep = new Set(near.slice(0, MAX).map((n) => n.p.id));
    for (const [id, b] of this.shown) {
      if (!keep.has(id)) {
        b.npc.dispose();
        this.shown.delete(id);
      }
    }
    for (const { p, d } of near.slice(0, MAX)) {
      if (this.shown.has(p.id) || d > SHOW) continue;
      const lx = p.at.x - origin.x, lz = p.at.z - origin.z;
      const scale = scaleFor(this.sim.age(p));
      const npc = new Npc(this.scene, `${p.first}-${p.id}`, lx, lz, ((hash2(p.id, 3) >>> 0) % 360), palette(this.sim, p), scale);
      npc.root.metadata = { person: p.id };
      this.shown.set(p.id, { npc, tx: lx, tz: lz, scale });
    }
  }
}
