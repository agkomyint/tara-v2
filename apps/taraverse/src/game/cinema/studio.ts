import { ArcRotateCamera, Vector3 } from "@babylonjs/core";
import { onRebase } from "../origin";
import { heightAt, origin } from "../terrain";

/**
 * The camera studio (K): up to nine cameras placed around the world, switched live with 1–9 (0 returns to your
 * own view), cut or blended, with an auto director that cuts between the ones that can see you, and a recorder
 * that saves the picture (and the game's sound) as a video file.
 *
 * Each camera is one of:
 *   tripod   stands still and looks where it looked when placed
 *   tracking stands still and turns to keep you in frame
 *   mounted  rides with you (or your car) at the same offset
 *   orbit    circles you
 *   drone    flies high behind you
 * Cameras are kept in map coordinates (they survive the floating origin) and saved in this browser.
 */
export type CamKind = "tripod" | "tracking" | "mounted" | "orbit" | "drone";
export const CAM_KINDS: CamKind[] = ["tripod", "tracking", "mounted", "orbit", "drone"];
const KIND_NAME: Record<CamKind, string> = { tripod: "Tripod", tracking: "Tracking", mounted: "Mounted", orbit: "Orbit", drone: "Drone" };

type V3 = [number, number, number];
export interface Cam {
  kind: CamKind;
  /** Where it stood and looked when placed (map coordinates). */
  at: V3;
  look: V3;
  /** The same, relative to you: [right, up, forward] metres. */
  rel: V3;
  relLook: V3;
  fov: number; // degrees
  shake: boolean;
}

/** What the cameras film: you, or your car. Local coordinates. */
export interface Subject {
  pos: Vector3;
  yaw: number;
}

export interface StudioHooks {
  subject(): Subject;
  /** Hands the camera back to the game; true if the game set the whole view itself (the car's chase camera). */
  reset(): boolean;
  letterbox(on: boolean): void;
  sound(): MediaStream | undefined;
  toast(text: string): void;
}

const KEY = "taraverse.cams.v1";
const smooth = (k: number) => k * k * (3 - 2 * k);
const local = (v: V3) => new Vector3(v[0] - origin.x, v[1], v[2] - origin.z);

export class Studio {
  cams: (Cam | null)[] = Array.from({ length: 9 }, () => null);
  /** The live camera (0–8), or -1 for the gameplay camera. */
  live = -1;
  auto = false;
  smoothCuts = false;
  bars = false;
  private t = 0;
  private nextCut = 0;
  private saved: { alpha: number; beta: number; radius: number; fov: number; limits: [number | null, number | null, number | null, number | null] } | null = null;
  private pos = new Vector3();
  private look = new Vector3();
  private yaw = 0;
  private blend: { pos: Vector3; look: Vector3; fov: number; t: number; secs: number } | null = null;
  private fresh = true;
  private rec: MediaRecorder | null = null;
  private recStart = 0;
  private panel: HTMLDivElement;
  private recEl: HTMLDivElement;

  constructor(private cam: ArcRotateCamera, private canvas: HTMLCanvasElement, private hooks: StudioHooks) {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as (Cam | null)[] | null;
      if (Array.isArray(saved)) saved.slice(0, 9).forEach((c, i) => (this.cams[i] = c));
    } catch {
      /* a broken save: start empty */
    }
    onRebase((dx, dz) => {
      for (const v of [this.pos, this.look, this.blend?.pos, this.blend?.look]) {
        if (!v) continue;
        v.x -= dx;
        v.z -= dz;
      }
    });
    this.panel = document.createElement("div");
    this.panel.className = "tv-panel";
    Object.assign(this.panel.style, { top: "12px", left: "14px", width: "360px", maxHeight: "calc(100vh - 24px)", overflowY: "auto", padding: "14px", display: "none" });
    this.panel.addEventListener("keydown", (e) => e.target instanceof HTMLInputElement && e.stopPropagation());
    this.panel.addEventListener("click", (e) => this.onClick(e));
    this.panel.addEventListener("change", (e) => this.onChange(e));
    document.body.append(this.panel);
    this.recEl = document.createElement("div");
    this.recEl.className = "tv-panel";
    Object.assign(this.recEl.style, { top: "14px", left: "50%", transform: "translateX(-50%)", padding: "6px 14px", display: "none", pointerEvents: "none", fontWeight: "600" });
    document.body.append(this.recEl);
  }

  get isLive(): boolean {
    return this.live >= 0;
  }

  get recording(): boolean {
    return !!this.rec;
  }

  /** The gameplay camera's heading while a studio camera is live (movement keeps following it). */
  get gameAlpha(): number | null {
    return this.saved ? this.saved.alpha : null;
  }

  togglePanel(): void {
    const show = this.panel.style.display === "none";
    this.panel.style.display = show ? "block" : "none";
    if (show) this.render();
  }

  /** Puts the current view in a slot (the first free one if none is given). */
  place(slot?: number): number {
    const i = slot ?? this.cams.findIndex((c) => !c);
    if (i < 0) {
      this.hooks.toast("All nine cameras are placed. Replace one (Shift+1–9) or delete one.");
      return -1;
    }
    const c = this.cam;
    const s = this.hooks.subject();
    const at = c.position, look = c.target;
    const rel = (p: Vector3): V3 => {
      const dx = p.x - s.pos.x, dz = p.z - s.pos.z;
      return [dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw), p.y - s.pos.y, dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw)];
    };
    this.cams[i] = {
      kind: this.cams[i]?.kind ?? "tracking",
      at: [at.x + origin.x, at.y, at.z + origin.z],
      look: [look.x + origin.x, look.y, look.z + origin.z],
      rel: rel(at),
      relLook: rel(look),
      fov: Math.round((c.fov * 180) / Math.PI),
      shake: this.cams[i]?.shake ?? false,
    };
    this.save();
    this.hooks.toast(`Camera ${i + 1} placed here (${KIND_NAME[this.cams[i]!.kind]}). Press ${i + 1} to cut to it.`);
    this.render();
    return i;
  }

  /** Goes live on camera `i`, or back to the gameplay view for -1. */
  cut(i: number, blend = this.smoothCuts): void {
    if (i >= 0 && !this.cams[i]) return void this.hooks.toast(`No camera ${i + 1} yet. Shift+${i + 1} puts one where you are looking.`);
    if (i === this.live) return;
    if (i < 0) return this.toGameplay();
    const c = this.cam;
    if (!this.saved) {
      this.saved = {
        alpha: c.alpha, beta: c.beta, radius: c.radius, fov: c.fov,
        limits: [c.lowerRadiusLimit, c.upperRadiusLimit, c.lowerBetaLimit, c.upperBetaLimit],
      };
      c.lowerRadiusLimit = 0.01;
      c.upperRadiusLimit = null;
      c.lowerBetaLimit = 0.01;
      c.upperBetaLimit = Math.PI - 0.01;
    }
    this.blend = blend && this.live !== i ? { pos: c.position.clone(), look: c.target.clone(), fov: c.fov, t: 0, secs: 0.9 } : null;
    this.live = i;
    this.fresh = true;
    this.render();
  }

  private toGameplay(): void {
    const s = this.saved;
    this.live = -1;
    this.blend = null;
    this.saved = null;
    if (s) {
      const c = this.cam;
      [c.lowerRadiusLimit, c.upperRadiusLimit, c.lowerBetaLimit, c.upperBetaLimit] = s.limits;
      if (!this.hooks.reset()) {
        c.alpha = s.alpha;
        c.beta = s.beta;
        c.radius = s.radius;
        c.fov = s.fov;
      }
    }
    this.render();
  }

  /** Called every frame, after the gameplay cameras and before the cutscene director. */
  update(dt: number): void {
    this.t += dt;
    if (this.rec) this.recEl.textContent = `● REC ${fmt(this.t - this.recStart)}`;
    if (this.auto) this.direct();
    if (this.live < 0) return;
    const cam = this.cams[this.live];
    if (!cam) return this.toGameplay();
    const s = this.hooks.subject();
    // Follow the subject's heading smoothly, so a mounted camera does not jitter with every bump.
    let dy = s.yaw - this.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yaw = this.fresh ? s.yaw : this.yaw + dy * Math.min(1, dt * 6);
    const fromRel = (r: V3) => {
      const c = Math.cos(this.yaw), n = Math.sin(this.yaw);
      return new Vector3(s.pos.x + r[0] * c + r[2] * n, s.pos.y + r[1], s.pos.z - r[0] * n + r[2] * c);
    };
    const chest = s.pos.add(new Vector3(0, 0.7, 0));
    let pos: Vector3, look: Vector3;
    let lag = 0;
    switch (cam.kind) {
      case "tripod":
        pos = local(cam.at);
        look = local(cam.look);
        break;
      case "tracking":
        pos = local(cam.at);
        look = chest;
        lag = 5;
        break;
      case "mounted":
        pos = fromRel(cam.rel);
        look = fromRel(cam.relLook);
        break;
      case "orbit": {
        const r = Math.max(3, Math.hypot(cam.rel[0], cam.rel[2]));
        const a = Math.atan2(cam.rel[0], cam.rel[2]) + this.t * 0.22;
        pos = new Vector3(s.pos.x + Math.sin(a) * r, s.pos.y + Math.max(0.5, cam.rel[1]), s.pos.z + Math.cos(a) * r);
        look = chest;
        break;
      }
      case "drone":
        pos = new Vector3(s.pos.x - Math.sin(this.yaw) * 16, s.pos.y + 20, s.pos.z - Math.cos(this.yaw) * 16);
        look = s.pos.clone();
        lag = 2.5;
        break;
    }
    if (cam.kind !== "tripod" && cam.kind !== "tracking") pos.y = Math.max(pos.y, heightAt(pos.x, pos.z) + 0.6);
    if (this.fresh || !lag) {
      this.pos.copyFrom(pos);
      this.look.copyFrom(look);
    } else {
      const k = Math.min(1, dt * lag);
      if (cam.kind === "drone") Vector3.LerpToRef(this.pos, pos, k, this.pos);
      else this.pos.copyFrom(pos);
      Vector3.LerpToRef(this.look, look, k, this.look);
    }
    this.fresh = false;
    let P = this.pos.clone(), L = this.look.clone();
    let fov = (cam.fov * Math.PI) / 180;
    if (cam.shake) {
      // A hand holding the camera: slow, uneven sway.
      const t = this.t;
      L.addInPlace(new Vector3(Math.sin(t * 1.3) * 0.05 + Math.sin(t * 3.1) * 0.02, Math.sin(t * 1.7 + 1) * 0.04 + Math.sin(t * 4.3) * 0.015, Math.cos(t * 1.1) * 0.05));
    }
    if (this.blend) {
      const b = this.blend;
      b.t += dt;
      const k = smooth(Math.min(1, b.t / b.secs));
      P = Vector3.Lerp(b.pos, P, k);
      L = Vector3.Lerp(b.look, L, k);
      fov = b.fov + (fov - b.fov) * k;
      if (k >= 1) this.blend = null;
    }
    const c = this.cam;
    c.setTarget(L);
    c.setPosition(P);
    c.fov = fov;
  }

  /** The auto director: every few seconds, cut to another camera that can see you (sometimes your own view). */
  private direct(): void {
    if (this.t < this.nextCut) return;
    this.nextCut = this.t + 3.5 + Math.random() * 4.5;
    const s = this.hooks.subject();
    const ok: number[] = [];
    this.cams.forEach((c, i) => {
      if (!c || i === this.live) return;
      if ((c.kind === "tripod" || c.kind === "tracking") && local(c.at).subtract(s.pos).length() > 140) return;
      ok.push(i);
    });
    if (this.live >= 0 && Math.random() < 0.2) ok.push(-1);
    if (!ok.length) return;
    this.cut(ok[Math.floor(Math.random() * ok.length)]!, this.smoothCuts && Math.random() < 0.5);
  }

  // ---------- recording ----------

  toggleRecord(): void {
    if (this.rec) return void this.rec.stop();
    if (typeof MediaRecorder === "undefined") return void this.hooks.toast("This browser cannot record video.");
    const stream = this.canvas.captureStream(30);
    for (const t of this.hooks.sound()?.getAudioTracks() ?? []) stream.addTrack(t);
    const types = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 16_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      for (const t of stream.getVideoTracks()) t.stop();
      const type = rec.mimeType || "video/webm";
      download(new Blob(chunks, { type }), `taraverse-${stamp()}.${type.includes("mp4") ? "mp4" : "webm"}`);
      this.hooks.toast(`Saved a ${fmt(this.t - this.recStart)} video to your downloads.`);
      this.rec = null;
      this.recEl.style.display = "none";
      this.render();
    };
    rec.start(1000);
    this.rec = rec;
    this.recStart = this.t;
    this.recEl.style.display = "block";
    this.recEl.style.color = "#ff7b72";
    this.render();
  }

  // ---------- the panel ----------

  private save(): void {
    localStorage.setItem(KEY, JSON.stringify(this.cams));
  }

  private render(): void {
    if (this.panel.style.display === "none") return;
    const on = (b: boolean) => (b ? "on" : "");
    const rows = this.cams
      .map((c, i) => {
        if (!c) return `<div class="tv-muted" style="padding:4px 0">${i + 1} · empty <button class="tv-btn" data-place="${i}">Place here</button></div>`;
        return (
          `<div style="padding:6px 0;border-bottom:1px solid rgb(255 255 255 / .06)">` +
          `<button class="tv-btn ${on(this.live === i)}" data-cut="${i}"><b>${i + 1}</b></button>` +
          `<select class="tv-input" style="width:auto;margin:0 4px" data-kind="${i}">${CAM_KINDS.map((k) => `<option value="${k}" ${c.kind === k ? "selected" : ""}>${KIND_NAME[k]}</option>`).join("")}</select>` +
          `<label class="tv-muted">lens <input class="tv-input" style="width:52px;margin:0" type="number" min="10" max="110" value="${c.fov}" data-fov="${i}">°</label> ` +
          `<label class="tv-muted"><input type="checkbox" data-shake="${i}" ${c.shake ? "checked" : ""}> handheld</label><br>` +
          `<button class="tv-btn" data-place="${i}">Move here</button><button class="tv-btn warn" data-del="${i}">Delete</button></div>`
        );
      })
      .join("");
    this.panel.innerHTML =
      `<div style="display:flex;justify-content:space-between;align-items:baseline"><h3>Cameras</h3><span class="tv-muted">K closes</span></div>` +
      `<div class="tv-muted" style="font-size:12px">Look where you want a camera, then place it. 1–9 cut live · 0 your own view · Shift+1–9 place in that slot · F8 record.</div>` +
      `<div style="margin:8px 0"><button class="tv-btn on" data-act="add">Place a camera here</button><button class="tv-btn ${on(this.live < 0)}" data-cut="-1">0 · Your view</button></div>` +
      `<div><button class="tv-btn ${on(this.auto)}" data-act="auto">Auto director</button><button class="tv-btn ${on(this.smoothCuts)}" data-act="smooth">${this.smoothCuts ? "Smooth moves" : "Hard cuts"}</button><button class="tv-btn ${on(this.bars)}" data-act="bars">Cinema bars</button></div>` +
      `<div style="margin-top:4px"><button class="tv-btn ${this.rec ? "warn" : "play"}" data-act="rec">${this.rec ? "■ Stop and save" : "● Record video"}</button>` +
      `<span class="tv-muted" style="font-size:12px"> records the picture and sound, without these panels</span></div>` +
      `<h4>Your cameras</h4>${rows}`;
  }

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act],[data-cut],[data-place],[data-del]");
    if (!el) return;
    const d = el.dataset;
    if (d.cut !== undefined) this.cut(Number(d.cut));
    else if (d.place !== undefined) {
      const i = Number(d.place);
      if (this.live === i) this.cut(-1);
      this.place(i);
    } else if (d.del !== undefined) {
      const i = Number(d.del);
      if (this.live === i) this.cut(-1);
      this.cams[i] = null;
      this.save();
    } else if (d.act === "add") this.place();
    else if (d.act === "auto") {
      this.auto = !this.auto;
      this.nextCut = this.t;
      if (!this.auto) this.cut(-1);
    } else if (d.act === "smooth") this.smoothCuts = !this.smoothCuts;
    else if (d.act === "bars") this.hooks.letterbox((this.bars = !this.bars));
    else if (d.act === "rec") this.toggleRecord();
    this.render();
  }

  private onChange(e: Event): void {
    const el = e.target as HTMLInputElement;
    const d = el.dataset;
    const i = Number(d.kind ?? d.fov ?? d.shake);
    const c = this.cams[i];
    if (!c) return;
    if (d.kind !== undefined) c.kind = el.value as CamKind;
    if (d.fov !== undefined) c.fov = Math.max(10, Math.min(110, Number(el.value) || 60));
    if (d.shake !== undefined) c.shake = el.checked;
    if (this.live === i) this.fresh = true;
    this.save();
  }
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
