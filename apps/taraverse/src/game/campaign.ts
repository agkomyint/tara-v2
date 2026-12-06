import { Color3, Scene, Vector3 } from "@babylonjs/core";
import type { Palette } from "./character";
import type { Director } from "./cinema/director";
import { heightAt, origin } from "./terrain";
import type { VehicleManager } from "./vehicles/manager";
import type { Vehicle } from "./vehicles/vehicle";
import { Npc } from "./npc";
import type { Player } from "./player";
import type { Story } from "./story";

/** What a mission script gets to work with. */
export interface MissionContext {
  story: Story;
  player: Player;
  scene: Scene;
  /** Spawns a named character for this mission; it is removed again when the mission ends or is skipped. */
  npc(name: string, x: number, z: number, facingDeg: number, look: Palette): Npc;
  /** Cutscenes: cameras, dialogue, sound, actors (see cinema/director.ts). */
  cine: Director;
  vehicles: VehicleManager;
  /** Places a car for this mission (local x, z; heading in radians); removed when the mission ends unless the player drives off in it. */
  car(id: string, x: number, z: number, yaw: number, paint?: string): Vehicle;
  /** Map coordinates (metres from the island's origin) to local scene coordinates. Compute positions at run time: the origin moves. */
  local(mx: number, mz: number): Vector3;
}

/**
 * One playable, testable section of the story. Missions run in list order; each chapter is a group of missions.
 * Every mission can be started directly from the F2 menu (or #cp=<id>), so long stories stay easy to test.
 */
export interface Mission {
  id: string;
  chapter: string;
  title: string;
  /** Where the player stands when the mission starts (feet position, local), or a function computing it at start time. */
  at?: Vector3 | (() => Vector3);
  /** Or a map point (metres) anywhere on the island: the game fast-travels there (streams the ground, brings the player's car). */
  map?: () => { x: number; z: number };
  /** Camera orbit when the mission starts: alpha (radians) and distance. */
  cam?: { alpha: number; radius: number };
  run: (ctx: MissionContext) => Promise<void>;
}

const SAVE_KEY = "taraverse.campaign.reached";

/** Runs the story missions in order from any point, with an F2 menu grouped by chapter and a remembered furthest mission. */
export class Campaign {
  private run = 0;
  private menu = document.createElement("div");
  private status = document.createElement("div");
  private spawned: Npc[] = [];
  private cars: Vehicle[] = [];

  constructor(private missions: Mission[], private story: Story, private player: Player, private scene: Scene, private cine: Director, private vehicles: VehicleManager, private travel: (mx: number, mz: number) => Promise<void>) {
    Object.assign(this.menu.style, {
      position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)", background: "rgba(8,12,22,.94)",
      border: "1px solid rgba(255,227,160,.4)", borderRadius: "10px", padding: "16px 18px", color: "#f1f4f8",
      font: "14px system-ui, sans-serif", display: "none", zIndex: "20", minWidth: "340px", maxHeight: "80vh", overflowY: "auto",
    } satisfies Partial<CSSStyleDeclaration>);
    const title = document.createElement("div");
    title.textContent = "STORY  ·  F2 to close";
    Object.assign(title.style, { color: "#ffe3a0", fontWeight: "700", letterSpacing: ".1em", marginBottom: "10px", fontSize: "12px" });
    this.menu.append(title);
    if (!missions.length) {
      const empty = document.createElement("div");
      empty.textContent = "No missions yet. Add them in src/game/missions/.";
      Object.assign(empty.style, { opacity: ".7" });
      this.menu.append(empty);
    }
    let chapter = "";
    for (const m of missions) {
      if (m.chapter !== chapter) {
        chapter = m.chapter;
        const h = document.createElement("div");
        h.textContent = chapter;
        Object.assign(h.style, { margin: "12px 0 4px", fontSize: "12px", fontWeight: "700", opacity: ".75", letterSpacing: ".08em" });
        this.menu.append(h);
      }
      const b = document.createElement("button");
      b.textContent = m.title;
      Object.assign(b.style, { display: "block", width: "100%", textAlign: "left", margin: "4px 0", padding: "8px 10px", background: "#1a2236", color: "#f1f4f8", border: "1px solid #2c3858", borderRadius: "6px", cursor: "pointer", font: "inherit" });
      b.addEventListener("click", () => void this.start(m.id));
      this.menu.append(b);
    }
    Object.assign(this.status.style, { position: "fixed", bottom: "34px", left: "14px", color: "#ffe3a0", font: "12px system-ui, sans-serif", opacity: ".8", pointerEvents: "none", textShadow: "0 1px 3px #000" });
    document.body.append(this.menu, this.status);
    window.addEventListener("keydown", (e) => {
      if (e.code === "F2") {
        e.preventDefault();
        this.menu.style.display = this.menu.style.display === "none" ? "block" : "none";
      }
    });
  }

  get empty(): boolean {
    return this.missions.length === 0;
  }

  /** Furthest mission the player has reached (per browser); the first mission if none. */
  get resumeId(): string | undefined {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(SAVE_KEY);
    } catch {
      /* storage blocked: start from the beginning */
    }
    return this.missions.find((m) => m.id === saved)?.id ?? this.missions[0]?.id;
  }

  private clearNpcs(): void {
    for (const n of this.spawned) n.dispose();
    this.spawned = [];
    for (const c of this.cars) this.vehicles.remove(c);
    this.cars = [];
  }

  /** Jump to a mission (cancelling whatever is running) and play on from there to the end of the story. */
  async start(id: string): Promise<void> {
    const i = this.missions.findIndex((m) => m.id === id);
    if (i < 0) return;
    const me = ++this.run;
    this.menu.style.display = "none";
    this.story.reset();
    this.cine.reset();
    this.clearNpcs();
    const first = this.missions[i]!;
    if (first.map) {
      const p = first.map();
      await this.travel(p.x, p.z);
      if (me !== this.run) return;
    } else if (first.at) {
      const at = typeof first.at === "function" ? first.at() : first.at;
      this.player.teleport(at.add(new Vector3(0, 1.2, 0)));
    }
    if (first.cam) {
      this.player.camera.alpha = first.cam.alpha;
      this.player.camera.radius = first.cam.radius;
      this.player.camera.beta = 1.0;
    }
    const ctx: MissionContext = {
      story: this.story,
      player: this.player,
      scene: this.scene,
      npc: (name, x, z, facing, look) => {
        const n = new Npc(this.scene, name, x, z, facing, look);
        this.spawned.push(n);
        return n;
      },
      cine: this.cine,
      vehicles: this.vehicles,
      car: (id, x, z, yaw, paint) => {
        const v = this.vehicles.place(id, x, heightAt(x, z) + 0.6, z, yaw, paint ? Color3.FromHexString(paint) : undefined)!;
        this.cars.push(v);
        return v;
      },
      local: (mx, mz) => {
        const x = mx - origin.x, z = mz - origin.z;
        return new Vector3(x, heightAt(x, z), z);
      },
    };
    for (let k = i; k < this.missions.length; k++) {
      if (me !== this.run) return;
      const m = this.missions[k]!;
      try {
        localStorage.setItem(SAVE_KEY, m.id);
      } catch {
        /* progress just isn't remembered */
      }
      this.status.textContent = `${m.chapter} · ${m.title}   (F2 story menu)`;
      await m.run(ctx);
      if (me !== this.run) return;
      this.clearNpcs();
    }
    if (me === this.run) this.status.textContent = "";
  }

  /** Called every frame so mission characters can animate and face the player. */
  update(dt: number, player: Vector3): void {
    for (const n of this.spawned) n.update(dt, player);
  }
}
