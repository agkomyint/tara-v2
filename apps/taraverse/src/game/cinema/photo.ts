import { ArcRotateCamera, ColorCurves, CreateScreenshotAsync, Engine, Vector3 } from "@babylonjs/core";
import type { Gesture } from "../character";
import type { Graphics } from "../graphics";
import type { Input } from "../input";
import { heightAt } from "../terrain";
import { download } from "./studio";

/**
 * Photo mode (P): the world stops, the camera flies free (WASD, Q/E down and up, Shift faster, drag to look,
 * wheel to zoom) up to 120 m from you, and the picture takes a lens, focus, light, colour and a pose before
 * you save it (Enter). Everything is put back as it was when you leave.
 */
interface Look {
  fov: number;
  focus: boolean;
  focusOnYou: boolean;
  focusDist: number;
  fStop: number;
  exposure: number;
  contrast: number;
  saturation: number;
  warmth: number; // -100 cool .. 100 warm
  vignette: number;
  grain: number;
  fringe: number;
}

const BASE: Look = { fov: 46, focus: false, focusOnYou: true, focusDist: 8, fStop: 2.8, exposure: 1.15, contrast: 1.1, saturation: 0, warmth: 0, vignette: 1.5, grain: 0, fringe: 0 };

const FILTERS: Record<string, Partial<Look>> = {
  Natural: {},
  Golden: { warmth: 55, saturation: 18, exposure: 1.25, vignette: 2.2 },
  Cool: { warmth: -50, saturation: -5, contrast: 1.15 },
  Vivid: { saturation: 45, contrast: 1.25 },
  Film: { saturation: -25, contrast: 0.95, grain: 28, exposure: 1.25, warmth: 15, vignette: 2.5 },
  Noir: { saturation: -100, contrast: 1.55, grain: 18, vignette: 3 },
  Dream: { saturation: 10, exposure: 1.4, contrast: 0.85, fringe: 35, warmth: 25 },
};

const POSES: [Gesture, string][] = [["none", "Stand"], ["wave", "Wave"], ["point", "Point"], ["nod", "Nod"], ["shrug", "Shrug"], ["talk", "Talk"], ["cross", "Arms crossed"], ["salute", "Salute"]];

export interface PhotoHooks {
  /** Your position (local), to keep the camera near and to focus on. */
  you(): Vector3;
  pose(g: Gesture): void;
  hideYou(hide: boolean): void;
  /** Hands the camera back to the game; true if the game set the whole view itself. */
  reset(): boolean;
  toast(text: string): void;
}

export class PhotoMode {
  active = false;
  /** The time of day shown while in photo mode, or null to keep the world's. */
  hour: number | null = null;
  private look: Look = { ...BASE };
  private filter = "Natural";
  private poseNow: Gesture = "none";
  private hidden = false;
  private uiHidden = false;
  private saved: { alpha: number; beta: number; radius: number; target: Vector3; fov: number; minZ: number; limits: [number | null, number | null, number | null, number | null]; pipe: Record<string, unknown> } | null = null;
  private panel: HTMLDivElement;
  private flash: HTMLDivElement;
  private hud: { el: HTMLElement; v: string }[] = [];

  constructor(private cam: ArcRotateCamera, private gfx: Graphics, private engine: Engine, private input: Input, private canvas: HTMLCanvasElement, private hooks: PhotoHooks) {
    this.panel = document.createElement("div");
    this.panel.className = "tv-panel";
    this.panel.dataset.photo = "1";
    Object.assign(this.panel.style, { top: "12px", right: "14px", width: "290px", maxHeight: "calc(100vh - 24px)", overflowY: "auto", padding: "14px", display: "none", zIndex: "7" });
    this.panel.addEventListener("input", (e) => this.onInput(e));
    this.panel.addEventListener("click", (e) => this.onClick(e));
    document.body.append(this.panel);
    this.flash = document.createElement("div");
    this.flash.dataset.photo = "1";
    Object.assign(this.flash.style, { position: "fixed", inset: "0", background: "#fff", opacity: "0", pointerEvents: "none", transition: "opacity .35s", zIndex: "9" });
    document.body.append(this.flash);
    canvas.addEventListener(
      "wheel",
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        this.look.fov = Math.max(8, Math.min(100, this.look.fov + Math.sign(e.deltaY) * 3));
        this.apply();
        this.render();
      },
      { passive: false },
    );
    window.addEventListener("keydown", (e) => {
      if (!this.active || e.repeat) return;
      if (e.code === "Enter") void this.shoot();
      if (e.code === "KeyH") this.toggleUi();
    });
  }

  toggle(): void {
    if (this.active) this.exit();
    else this.enter();
  }

  private enter(): void {
    const c = this.cam;
    const p = this.gfx.pipe, ip = p.imageProcessing;
    this.saved = {
      alpha: c.alpha, beta: c.beta, radius: c.radius, target: c.target.clone(), fov: c.fov, minZ: c.minZ,
      limits: [c.lowerRadiusLimit, c.upperRadiusLimit, c.lowerBetaLimit, c.upperBetaLimit],
      pipe: {
        exposure: ip.exposure, contrast: ip.contrast, vignetteWeight: ip.vignetteWeight, vignetteEnabled: ip.vignetteEnabled,
        curves: ip.colorCurvesEnabled, dof: p.depthOfFieldEnabled, grain: p.grainEnabled, fringe: p.chromaticAberrationEnabled,
      },
    };
    // Fly from where the camera is: orbit a point just ahead of the lens, so dragging looks around.
    const ahead = c.target.subtract(c.position).normalize().scale(0.3);
    const eye = c.position.clone();
    c.lowerRadiusLimit = c.upperRadiusLimit = 0.3;
    c.lowerBetaLimit = 0.02;
    c.upperBetaLimit = Math.PI - 0.02;
    c.minZ = 0.05;
    c.setTarget(eye.add(ahead));
    c.setPosition(eye);
    this.look = { ...BASE, fov: Math.round((c.fov * 180) / Math.PI) };
    this.filter = "Natural";
    this.active = true;
    this.hud = [];
    for (const el of Array.from(document.body.children) as HTMLElement[]) {
      if (el === this.canvas || el.contains(this.canvas) || el.dataset.photo || el.tagName === "SCRIPT" || el.tagName === "STYLE") continue;
      this.hud.push({ el, v: el.style.visibility });
      el.style.visibility = "hidden";
    }
    this.uiHidden = false;
    this.panel.style.display = "block";
    this.apply();
    this.render();
  }

  private exit(): void {
    const s = this.saved;
    this.active = false;
    this.panel.style.display = "none";
    for (const h of this.hud) h.el.style.visibility = h.v;
    this.hud = [];
    this.hour = null;
    this.hooks.pose("none");
    this.hooks.hideYou(false);
    this.hidden = false;
    if (!s) return;
    const c = this.cam;
    const p = this.gfx.pipe, ip = p.imageProcessing;
    const q = s.pipe as { exposure: number; contrast: number; vignetteWeight: number; vignetteEnabled: boolean; curves: boolean; dof: boolean; grain: boolean; fringe: boolean };
    ip.exposure = q.exposure;
    ip.contrast = q.contrast;
    ip.vignetteWeight = q.vignetteWeight;
    ip.vignetteEnabled = q.vignetteEnabled;
    ip.colorCurvesEnabled = q.curves;
    p.depthOfFieldEnabled = q.dof;
    p.grainEnabled = q.grain;
    p.chromaticAberrationEnabled = q.fringe;
    [c.lowerRadiusLimit, c.upperRadiusLimit, c.lowerBetaLimit, c.upperBetaLimit] = s.limits;
    c.minZ = s.minZ;
    if (!this.hooks.reset()) {
      c.setTarget(s.target);
      c.alpha = s.alpha;
      c.beta = s.beta;
      c.radius = s.radius;
      c.fov = s.fov;
    }
    this.saved = null;
  }

  /** Every frame while active, with the real frame time (the world itself is stopped). */
  update(dt: number): void {
    if (!this.active) return;
    const c = this.cam;
    const fwd = c.target.subtract(c.position).normalize();
    const right = new Vector3(fwd.z, 0, -fwd.x).normalize();
    const { x, y } = this.input.axes();
    const up = (this.input.down("KeyE") ? 1 : 0) - (this.input.down("KeyQ") ? 1 : 0);
    const speed = this.input.down("ShiftLeft") || this.input.down("ShiftRight") ? 22 : 6;
    const move = fwd.scale(y).add(right.scale(x)).add(new Vector3(0, up, 0)).scale(speed * dt);
    const t = c.target.add(move);
    // Stay within reach of your body, and above the ground.
    const you = this.hooks.you();
    const off = t.subtract(you);
    if (off.length() > 120) t.copyFrom(you.add(off.normalize().scale(120)));
    t.y = Math.max(t.y, heightAt(t.x, t.z) + 0.35);
    c.target.copyFrom(t);
    if (this.look.focus && this.look.focusOnYou) this.gfx.pipe.depthOfField.focusDistance = Math.max(0.3, Vector3.Distance(c.position, you)) * 1000;
  }

  private apply(): void {
    const L = this.look;
    const p = this.gfx.pipe, ip = p.imageProcessing;
    this.cam.fov = (L.fov * Math.PI) / 180;
    ip.exposure = L.exposure;
    ip.contrast = L.contrast;
    ip.vignetteEnabled = L.vignette > 0;
    ip.vignetteWeight = L.vignette;
    const curves = L.saturation !== 0 || L.warmth !== 0;
    ip.colorCurvesEnabled = curves;
    if (curves) {
      const cc = new ColorCurves();
      cc.globalSaturation = L.saturation;
      cc.globalHue = L.warmth >= 0 ? 30 : 210;
      cc.globalDensity = Math.abs(L.warmth) * 0.6;
      ip.colorCurves = cc;
    }
    p.depthOfFieldEnabled = L.focus;
    if (L.focus) {
      p.depthOfField.focalLength = 120;
      p.depthOfField.fStop = L.fStop;
      if (!L.focusOnYou) p.depthOfField.focusDistance = L.focusDist * 1000;
    }
    p.grainEnabled = L.grain > 0;
    if (L.grain > 0) {
      p.grain.intensity = L.grain;
      p.grain.animated = false;
    }
    p.chromaticAberrationEnabled = L.fringe > 0;
    if (L.fringe > 0) p.chromaticAberration.aberrationAmount = L.fringe;
  }

  private async shoot(): Promise<void> {
    const url = await CreateScreenshotAsync(this.engine, this.cam, { precision: 1 });
    const blob = await (await fetch(url)).blob();
    download(blob, `taraverse-photo-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}.png`);
    this.flash.style.transition = "none";
    this.flash.style.opacity = "0.8";
    requestAnimationFrame(() => {
      this.flash.style.transition = "opacity .35s";
      this.flash.style.opacity = "0";
    });
    this.hooks.toast("Photo saved to your downloads.");
  }

  private toggleUi(): void {
    this.uiHidden = !this.uiHidden;
    this.panel.style.display = this.uiHidden ? "none" : "block";
  }

  private render(): void {
    const L = this.look;
    const slider = (key: keyof Look, label: string, min: number, max: number, step: number, show = (v: number) => String(v)) =>
      `<label style="display:block;margin:4px 0">${label} <span class="tv-muted" data-val="${key}">${show(L[key] as number)}</span>` +
      `<input type="range" style="width:100%" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${L[key] as number}"></label>`;
    const on = (b: boolean) => (b ? "on" : "");
    const h = this.hour;
    this.panel.innerHTML =
      `<div style="display:flex;justify-content:space-between;align-items:baseline"><h3>Photo</h3><span class="tv-muted">P leaves</span></div>` +
      `<div class="tv-muted" style="font-size:12px">The world is stopped. WASD fly · Q/E down, up · Shift faster · drag to look · wheel zooms · H hides this · Enter saves the photo</div>` +
      `<button class="tv-btn play" data-act="shoot" style="width:100%;margin-top:8px">Take photo (Enter)</button>` +
      `<h4>Filter</h4>${Object.keys(FILTERS).map((f) => `<button class="tv-btn ${on(this.filter === f)}" data-filter="${f}">${f}</button>`).join("")}` +
      `<h4>Lens</h4>${slider("fov", "Field of view", 8, 100, 1, (v) => `${v}°`)}` +
      `<button class="tv-btn ${on(L.focus)}" data-act="focus">Depth of field</button>` +
      (L.focus
        ? `<button class="tv-btn ${on(L.focusOnYou)}" data-act="focusyou">Focus on you</button>` +
          (L.focusOnYou ? "" : slider("focusDist", "Focus distance", 0.5, 80, 0.5, (v) => `${v} m`)) +
          slider("fStop", "Aperture (lower blurs more)", 1, 16, 0.1, (v) => `f/${v}`)
        : "") +
      `<h4>Light and colour</h4>` +
      slider("exposure", "Exposure", 0.4, 2.6, 0.05) + slider("contrast", "Contrast", 0.5, 2, 0.05) + slider("saturation", "Saturation", -100, 100, 1) +
      slider("warmth", "Warmth", -100, 100, 1) + slider("vignette", "Vignette", 0, 5, 0.1) + slider("grain", "Grain", 0, 60, 1) + slider("fringe", "Colour fringe", 0, 80, 1) +
      `<label style="display:block;margin:4px 0">Time of day <span class="tv-muted" data-val="hour">${h === null ? "the world's" : `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`}</span>` +
      `<input type="range" style="width:100%" data-hour="1" min="0" max="23.9" step="0.1" value="${h ?? 12}"></label>` +
      (h !== null ? `<button class="tv-btn" data-act="worldtime">Back to the world's time</button>` : "") +
      `<h4>You</h4>${POSES.map(([g, n]) => `<button class="tv-btn ${on(this.poseNow === g)}" data-pose="${g}">${n}</button>`).join("")}` +
      `<div><button class="tv-btn ${on(this.hidden)}" data-act="hide">${this.hidden ? "Show yourself" : "Hide yourself"}</button></div>` +
      `<div style="margin-top:8px"><button class="tv-btn" data-act="reset">Reset the look</button></div>`;
  }

  private onInput(e: Event): void {
    const el = e.target as HTMLInputElement;
    if (el.dataset.hour) {
      this.hour = Number(el.value);
      const v = this.panel.querySelector('[data-val="hour"]');
      if (v) v.textContent = `${Math.floor(this.hour)}:${String(Math.round((this.hour % 1) * 60)).padStart(2, "0")}`;
      return;
    }
    const k = el.dataset.k as keyof Look | undefined;
    if (!k) return;
    (this.look as unknown as Record<string, number>)[k] = Number(el.value);
    const v = this.panel.querySelector(`[data-val="${k}"]`);
    if (v) v.textContent = k === "fov" ? `${el.value}°` : k === "fStop" ? `f/${el.value}` : k === "focusDist" ? `${el.value} m` : el.value;
    this.apply();
  }

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act],[data-filter],[data-pose]");
    if (!el) return;
    const d = el.dataset;
    if (d.filter) {
      this.filter = d.filter;
      const fov = this.look.fov, focus = this.look.focus, focusOnYou = this.look.focusOnYou, focusDist = this.look.focusDist, fStop = this.look.fStop;
      this.look = { ...BASE, ...FILTERS[d.filter], fov, focus, focusOnYou, focusDist, fStop };
    }
    if (d.pose) {
      this.poseNow = d.pose as Gesture;
      this.hooks.pose(this.poseNow);
    }
    if (d.act === "shoot") void this.shoot();
    if (d.act === "focus") this.look.focus = !this.look.focus;
    if (d.act === "focusyou") this.look.focusOnYou = !this.look.focusOnYou;
    if (d.act === "hide") this.hooks.hideYou((this.hidden = !this.hidden));
    if (d.act === "worldtime") this.hour = null;
    if (d.act === "reset") {
      this.look = { ...BASE, fov: this.look.fov };
      this.filter = "Natural";
    }
    this.apply();
    this.render();
  }
}
