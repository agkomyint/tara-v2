import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, Vector3 } from "@babylonjs/core";
import type { Input } from "./input";
import { onRebase } from "./origin";

export interface Line {
  who: string;
  text: string;
}

interface Wait {
  pos: Vector3;
  radius: number;
  prompt: string | null; // null = trigger on arrival, otherwise press E
  resolve: () => void;
}

const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) => Object.assign(el.style, s);

/** Dialogue box, objective tracker, waypoint beam, title cards and "press E" interactions. */
export class Story {
  busy = false;
  /** Bumped by reset(); calls from an older generation hang forever so a cancelled scene can't leak into the new one. */
  private gen = 0;
  private box = document.createElement("div");
  private nameEl = document.createElement("div");
  private textEl = document.createElement("div");
  private obj = document.createElement("div");
  private prompt = document.createElement("div");
  private card = document.createElement("div");
  private advance: (() => void) | null = null;
  private objective: string | null = null;
  private beam: Mesh;
  private wait: Wait | null = null;
  private lastPlayer = Vector3.Zero();

  constructor(scene: Scene, private input: Input) {
    // Waypoints are local positions: follow the floating origin (the beam mesh is moved with the scene).
    onRebase((dx, dz) => {
      if (this.wait) {
        this.wait.pos.x -= dx;
        this.wait.pos.z -= dz;
      }
    });
    const font = "system-ui, sans-serif";
    css(this.box, { position: "fixed", left: "50%", bottom: "70px", transform: "translateX(-50%)", width: "min(720px, 90vw)", background: "rgba(8,12,22,.82)", border: "1px solid rgba(255,227,160,.35)", borderRadius: "10px", padding: "14px 20px", color: "#f1f4f8", font: `16px/1.5 ${font}`, display: "none", zIndex: "5", cursor: "pointer", boxSizing: "border-box" });
    css(this.nameEl, { color: "#ffe3a0", fontWeight: "700", letterSpacing: ".12em", fontSize: "13px", marginBottom: "4px" });
    const hint = document.createElement("div");
    hint.textContent = "Enter / click to continue";
    css(hint, { fontSize: "11px", opacity: ".5", textAlign: "right", marginTop: "6px" });
    this.box.append(this.nameEl, this.textEl, hint);
    css(this.obj, { position: "fixed", top: "14px", left: "50%", transform: "translateX(-50%)", color: "#fff", font: `600 15px ${font}`, textShadow: "0 1px 4px #000", textAlign: "center", pointerEvents: "none", display: "none", zIndex: "4" });
    css(this.prompt, { position: "fixed", bottom: "140px", left: "50%", transform: "translateX(-50%)", color: "#ffe3a0", font: `600 15px ${font}`, textShadow: "0 1px 4px #000", pointerEvents: "none", display: "none", zIndex: "4" });
    css(this.card, { position: "fixed", inset: "0", background: "#05070d", color: "#f1f4f8", display: "none", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "10px", font: `300 34px ${font}`, letterSpacing: ".3em", zIndex: "8", opacity: "0", transition: "opacity 1s", pointerEvents: "none", textAlign: "center" });
    document.body.append(this.box, this.obj, this.prompt, this.card);

    const next = () => this.advance?.();
    this.box.addEventListener("click", next);
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      if (this.busy && (e.code === "Enter" || e.code === "KeyE" || e.code === "KeyF" || e.code === "Space")) next();
      else if (e.code === "KeyE" && !this.busy && this.wait?.prompt && this.near(this.wait, this.lastPlayer)) this.finishWait();
    });

    this.beam = MeshBuilder.CreateCylinder("waypoint", { diameter: 1.4, height: 60, tessellation: 16 }, scene);
    const m = new StandardMaterial("wp", scene);
    m.emissiveColor = new Color3(1, 0.85, 0.35);
    m.diffuseColor = Color3.Black();
    m.alpha = 0.22;
    m.disableLighting = true;
    this.beam.material = m;
    this.beam.isPickable = false;
    this.beam.setEnabled(false);
  }

  private async sleep(ms: number, g: number): Promise<void> {
    await new Promise((r) => setTimeout(r, ms));
    if (g !== this.gen) await new Promise<void>(() => {});
  }

  /** Cancel whatever scene is running and clear all story UI (used by checkpoint jumps). */
  reset(): void {
    this.gen++;
    this.advance = null;
    this.wait = null;
    this.objective = null;
    this.busy = false;
    this.input.locked = false;
    this.box.style.display = "none";
    this.prompt.style.display = "none";
    this.obj.style.display = "none";
    this.card.style.display = "none";
    this.card.style.opacity = "0";
    this.beam.setEnabled(false);
  }

  /** Show dialogue lines one by one; resolves after the last. Movement is locked meanwhile. */
  async say(lines: Line[]): Promise<void> {
    const g = this.gen;
    this.busy = true;
    this.input.locked = true;
    this.box.style.display = "block";
    for (const line of lines) {
      this.nameEl.textContent = line.who;
      this.textEl.textContent = "";
      let shown = 0;
      let done = false;
      const timer = window.setInterval(() => {
        shown += 2;
        this.textEl.textContent = line.text.slice(0, shown);
        if (shown >= line.text.length) {
          done = true;
          window.clearInterval(timer);
        }
      }, 22);
      await new Promise<void>((resolve) => {
        this.advance = () => {
          if (!done) {
            window.clearInterval(timer);
            shown = line.text.length;
            this.textEl.textContent = line.text;
            done = true;
            return;
          }
          this.advance = null;
          resolve();
        };
      });
    }
    this.box.style.display = "none";
    await this.sleep(150, g); // swallow the key that closed the last line
    this.input.locked = false;
    this.busy = false;
  }

  setObjective(text: string | null): void {
    this.objective = text;
    this.obj.style.display = text ? "block" : "none";
    if (text) this.obj.textContent = `OBJECTIVE  ·  ${text}`;
  }

  /** Full-screen title card that fades in, holds, fades out. */
  async titleCard(title: string, sub: string, holdMs = 3200): Promise<void> {
    const g = this.gen;
    this.input.locked = true;
    this.card.replaceChildren();
    const a = document.createElement("div");
    a.textContent = title;
    const b = document.createElement("div");
    b.textContent = sub;
    css(b, { fontSize: "15px", opacity: ".7", letterSpacing: ".4em" });
    this.card.append(a, b);
    this.card.style.display = "flex";
    await this.sleep(30, g);
    this.card.style.opacity = "1";
    await this.sleep(1000 + holdMs, g);
    this.card.style.opacity = "0";
    await this.sleep(1000, g);
    this.card.style.display = "none";
    this.input.locked = false;
  }

  /** Resolves when the player presses E within `radius` of `pos`. */
  useAt(pos: Vector3, radius: number, prompt: string): Promise<void> {
    return new Promise((resolve) => {
      this.wait = { pos: pos.clone(), radius, prompt, resolve };
    });
  }

  /** Resolves when the player walks within `radius` of `pos`; optionally shows a beam there. */
  reach(pos: Vector3, radius: number, beam = true): Promise<void> {
    if (beam) {
      this.beam.position.set(pos.x, pos.y + 30, pos.z);
      this.beam.setEnabled(true);
    }
    return new Promise((resolve) => {
      this.wait = {
        pos: pos.clone(),
        radius,
        prompt: null,
        resolve: () => {
          this.beam.setEnabled(false);
          resolve();
        },
      };
    });
  }

  private near(w: Wait, p: Vector3): boolean {
    return Math.hypot(p.x - w.pos.x, p.z - w.pos.z) < w.radius;
  }

  private finishWait(): void {
    const w = this.wait;
    this.wait = null;
    this.prompt.style.display = "none";
    w?.resolve();
  }

  update(dt: number, player: Vector3): void {
    this.lastPlayer = player;
    this.beam.rotation.y += dt;
    const w = this.wait;
    if (!w || this.busy) {
      this.prompt.style.display = "none";
      return;
    }
    const near = this.near(w, player);
    if (w.prompt === null) {
      if (near) this.finishWait();
      else if (this.objective) {
        const d = Math.hypot(player.x - w.pos.x, player.z - w.pos.z);
        this.obj.textContent = `OBJECTIVE  ·  ${this.objective}  ·  ${d.toFixed(0)} m`;
      }
    } else {
      this.prompt.style.display = near ? "block" : "none";
      this.prompt.textContent = `E  —  ${w.prompt}`;
    }
  }
}
