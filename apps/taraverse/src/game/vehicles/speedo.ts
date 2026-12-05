import type { Vehicle } from "./vehicle";

const SEGMENTS = 24;

/** Driving HUD in the corner: speed, gear and a segmented rev bar that turns hot near the redline. */
export class Speedo {
  private root = document.createElement("div");
  private speed = document.createElement("div");
  private gear = document.createElement("div");
  private bar = document.createElement("div");
  private info = document.createElement("div");
  private segs: HTMLDivElement[] = [];
  private shown = false;
  private last = "";

  constructor() {
    const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) => Object.assign(el.style, s);
    css(this.root, {
      position: "fixed", right: "18px", bottom: "52px", zIndex: "6", display: "none", padding: "10px 14px 9px",
      background: "rgba(6,10,20,.62)", border: "1px solid rgba(0,240,255,.35)", borderRadius: "4px",
      font: "600 13px ui-monospace, Consolas, monospace", color: "#dff", letterSpacing: ".06em", minWidth: "190px",
      clipPath: "polygon(0 0, 100% 0, 100% 78%, 92% 100%, 0 100%)", pointerEvents: "none",
    });
    const top = document.createElement("div");
    css(top, { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "12px" });
    css(this.speed, { font: "700 38px ui-monospace, Consolas, monospace", lineHeight: "1", color: "#fff", textShadow: "0 0 10px rgba(0,240,255,.6)" });
    css(this.gear, { font: "700 26px ui-monospace, Consolas, monospace", color: "#e8ff2a", minWidth: "26px", textAlign: "right" });
    const unit = document.createElement("span");
    unit.textContent = " KM/H";
    css(unit, { fontSize: "11px", opacity: ".6" });
    const left = document.createElement("div");
    left.append(this.speed, unit);
    top.append(left, this.gear);
    css(this.bar, { display: "flex", gap: "2px", margin: "8px 0 5px", height: "8px" });
    for (let i = 0; i < SEGMENTS; i++) {
      const s = document.createElement("div");
      css(s, { flex: "1", background: "rgba(255,255,255,.1)", transform: "skewX(-20deg)" });
      this.segs.push(s);
      this.bar.append(s);
    }
    css(this.info, { fontSize: "10px", opacity: ".55" });
    this.root.append(top, this.bar, this.info);
    document.body.append(this.root);
  }

  update(car: Vehicle | undefined, view: string, assists: string): void {
    if (!car) {
      if (this.shown) this.root.style.display = "none";
      this.shown = false;
      return;
    }
    if (!this.shown) this.root.style.display = "block";
    this.shown = true;
    const e = car.drivetrain.engine;
    const kmh = Math.round(Math.abs(car.speed) * 3.6);
    const gear = car.gear < 0 ? "R" : Math.abs(car.speed) < 0.5 && car.rpm < e.idleRpm * 1.3 ? "N" : String(car.gear);
    const lit = Math.round((car.rpm / e.redline) * SEGMENTS);
    const key = `${kmh}|${gear}|${lit}|${car.limiter}|${view}|${assists}`;
    if (key === this.last) return; // DOM writes only on change
    this.last = key;
    this.speed.textContent = String(kmh);
    this.gear.textContent = gear;
    this.segs.forEach((s, i) => {
      const hot = i >= SEGMENTS * 0.82;
      s.style.background = i < lit ? (hot ? (car.limiter ? "#fff" : "#ff2bd6") : "#00f0ff") : "rgba(255,255,255,.1)";
    });
    this.info.textContent = `${Math.round(car.rpm)} RPM · ${view.toUpperCase()} CAM · ${assists.toUpperCase()}`;
  }
}
