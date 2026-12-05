import { mapHalf, meta, nearestRoad, roadsNear, type Road } from "./terrain";
import { compassPoint, nearestPlace, PLACES, placeXZ, type PlaceKey } from "./places";

const MAJOR = new Set(["motorway", "trunk", "primary", "secondary", "motorway_link", "trunk_link", "primary_link"]);
const roadStyle = (r: Road): [string, number] =>
  MAJOR.has(r.c) ? ["#f4d58a", 7] : r.c === "track" ? ["#9a8462", 3] : r.c === "service" ? ["#d8d2c6", 3.5] : ["#f2efe8", 5];

/**
 * Corner minimap: rotates with the camera, roads drawn live from the OSM data, a compass ring (N/E/S/W),
 * the heading in degrees, the road under you and the nearest town with its direction.
 * Island map (M): the baked preview with place names; click anywhere to travel there.
 */
export class Minimap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private info: HTMLDivElement;
  private preview = new Image();
  private big = false;
  private radiusM = 320; // metres from centre to rim on the small map
  private infoTick = 0;

  constructor(private getYaw: () => number, private onTravel: (mx: number, mz: number) => void) {
    this.preview.src = "/map/bigisland/preview.png";
    this.canvas = document.createElement("canvas");
    Object.assign(this.canvas.style, {
      position: "fixed", top: "14px", right: "14px", borderRadius: "50%",
      border: "3px solid rgba(255,255,255,.85)", boxShadow: "0 2px 12px rgba(0,0,0,.5)",
      background: "#2e5a3a", pointerEvents: "none", zIndex: "5",
    });
    this.info = document.createElement("div");
    Object.assign(this.info.style, {
      position: "fixed", top: "214px", right: "14px", width: "196px", textAlign: "center",
      font: "600 12px system-ui", color: "#fff", textShadow: "0 1px 3px rgba(0,0,0,.9)",
      pointerEvents: "none", zIndex: "5", lineHeight: "1.45", whiteSpace: "pre",
    });
    this.resize();
    document.body.append(this.canvas, this.info);
    this.ctx = this.canvas.getContext("2d")!;
    window.addEventListener("keydown", (e) => {
      if (e.code === "KeyM") { this.big = !this.big; this.resize(); }
      if (e.code === "Escape" && this.big) { this.big = false; this.resize(); }
    });
    this.canvas.addEventListener("click", (e) => {
      if (!this.big) return;
      const rect = this.canvas.getBoundingClientRect();
      const H = mapHalf();
      const mx = -H + ((e.clientX - rect.left) / rect.width) * 2 * H;
      const mz = H - ((e.clientY - rect.top) / rect.height) * 2 * H;
      this.big = false;
      this.resize();
      this.onTravel(mx, mz);
    });
  }

  get open(): boolean {
    return this.big;
  }

  private resize(): void {
    const css = this.big ? Math.min(820, Math.min(innerWidth, innerHeight) - 40) : 190;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = css * dpr;
    this.canvas.height = css * dpr;
    this.canvas.style.width = css + "px";
    this.canvas.style.height = css + "px";
    this.canvas.style.borderRadius = this.big ? "14px" : "50%";
    this.canvas.style.pointerEvents = this.big ? "auto" : "none";
    this.canvas.style.cursor = this.big ? "crosshair" : "";
    this.info.style.display = this.big ? "none" : "block";
    if (this.big) { this.canvas.style.top = "50%"; this.canvas.style.right = "50%"; this.canvas.style.transform = "translate(50%,-50%)"; }
    else { this.canvas.style.top = "14px"; this.canvas.style.right = "14px"; this.canvas.style.transform = ""; }
  }

  /** mx,mz = player map position; camYaw = camera heading (atan2(fx, fz)); speedKmh shown when driving. */
  draw(mx: number, mz: number, camYaw: number, swimming: boolean): void {
    const g = this.ctx;
    const W = this.canvas.width;
    const c = W / 2;
    const H = mapHalf();
    g.clearRect(0, 0, W, W);
    g.save();
    if (this.big) this.drawBig(g, W, H, mx, mz, swimming);
    else {
      g.beginPath();
      g.arc(c, c, c, 0, Math.PI * 2);
      g.clip();
      const s = c / this.radiusM; // canvas px per metre
      g.translate(c, c);
      g.rotate(-camYaw);
      // Terrain backdrop: the preview image (80 m per pixel), then the roads on top.
      if (this.preview.complete && this.preview.width) {
        const k = this.preview.width / (2 * H);
        const R = this.radiusM * 1.5;
        g.imageSmoothingEnabled = true;
        g.drawImage(this.preview, (mx + H) * k - R * k, (H - mz) * k - R * k, 2 * R * k, 2 * R * k, -R * s, -R * s, 2 * R * s, 2 * R * s);
      }
      g.lineCap = "round";
      const batches = new Map<string, number[]>();
      roadsNear(mx, mz, this.radiusM * 1.45, (ax, az, bx, bz, road) => {
        const [col, w] = roadStyle(road);
        const key = `${w}|${col}`;
        let b = batches.get(key);
        if (!b) batches.set(key, (b = []));
        b.push((ax - mx) * s, (mz - az) * s, (bx - mx) * s, (mz - bz) * s);
      });
      for (const [key, b] of [...batches].sort((a, z) => parseFloat(a[0]) - parseFloat(z[0]))) {
        const [w, col] = key.split("|");
        g.strokeStyle = col!;
        g.lineWidth = Number(w) * s * 1.3 + 1.5;
        g.beginPath();
        for (let i = 0; i < b.length; i += 4) { g.moveTo(b[i]!, b[i + 1]!); g.lineTo(b[i + 2]!, b[i + 3]!); }
        g.stroke();
      }
      // Arrow towards the nearest town when it is off the map.
      const place = nearestPlace(mx, mz);
      if (place.d > this.radiusM) {
        const p = placeXZ(place.key);
        const ang = Math.atan2(p.x - mx, p.z - mz);
        const rr = this.radiusM * s * 0.7;
        g.fillStyle = "#ffcf5a";
        g.save();
        g.translate(Math.sin(ang) * rr, -Math.cos(ang) * rr);
        g.rotate(ang);
        g.beginPath();
        g.moveTo(0, -W / 28);
        g.lineTo(W / 50, 0);
        g.lineTo(-W / 50, 0);
        g.fill();
        g.restore();
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      // Compass ring: dark band with N (red), E, S, W riding the rim as the camera turns.
      g.lineWidth = W * 0.13;
      g.strokeStyle = "rgba(0,0,0,.38)";
      g.beginPath();
      g.arc(c, c, c, 0, Math.PI * 2);
      g.stroke();
      g.font = `bold ${W / 13}px system-ui`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      for (const [label, deg] of [["N", 0], ["E", 90], ["S", 180], ["W", 270]] as const) {
        const a = (deg * Math.PI) / 180 - camYaw;
        g.fillStyle = label === "N" ? "#ff5a4d" : "#fff";
        g.fillText(label, c + Math.sin(a) * (c * 0.88), c - Math.cos(a) * (c * 0.88));
      }
      g.fillStyle = "rgba(255,255,255,.7)";
      for (let deg = 45; deg < 360; deg += 90) {
        const a = (deg * Math.PI) / 180 - camYaw;
        g.beginPath();
        g.arc(c + Math.sin(a) * (c * 0.88), c - Math.cos(a) * (c * 0.88), W / 90, 0, Math.PI * 2);
        g.fill();
      }
      this.arrow(g, c, c, this.getYaw() - camYaw, swimming, W / 16);
    }
    g.restore();

    // Text under the map: heading, road, nearest town (a few times a second is plenty).
    if (!this.big && ++this.infoTick % 10 === 0) {
      const heading = ((((this.getYaw() * 180) / Math.PI) % 360) + 360) % 360;
      const road = nearestRoad(mx, mz, 12);
      const place = nearestPlace(mx, mz);
      const where = place.d < 1500 ? place.name : `${place.name} ${(place.d / 1000).toFixed(1)} km ${compassPoint(place.bearing)}`;
      this.info.textContent = `${compassPoint(heading)} ${heading.toFixed(0)}°\n${road?.road.n ?? (road ? road.road.c.replace(/_/g, " ") + " road" : "off road")}\n${where}`;
    }
  }

  private drawBig(g: CanvasRenderingContext2D, W: number, H: number, mx: number, mz: number, swimming: boolean): void {
    if (this.preview.complete) g.drawImage(this.preview, 0, 0, W, W);
    const toPx = (x: number, z: number) => [((x + H) / (2 * H)) * W, ((H - z) / (2 * H)) * W] as const;
    g.font = `600 ${Math.round(W / 60)}px system-ui`;
    g.textAlign = "center";
    for (const key of Object.keys(PLACES) as PlaceKey[]) {
      const p = placeXZ(key);
      const [x, y] = toPx(p.x, p.z);
      const peak = "peak" in PLACES[key];
      g.fillStyle = peak ? "#fff" : "#ffcf5a";
      g.beginPath();
      if (peak) { g.moveTo(x, y - 6); g.lineTo(x + 5, y + 4); g.lineTo(x - 5, y + 4); }
      else g.arc(x, y, 4, 0, Math.PI * 2);
      g.fill();
      g.lineWidth = 3;
      g.strokeStyle = "rgba(0,0,0,.65)";
      g.strokeText(PLACES[key].name, x, y - 10);
      g.fillStyle = "#fff";
      g.fillText(PLACES[key].name, x, y - 10);
    }
    // Compass rose, top-left.
    const r = W / 22, cx = W / 14, cy = W / 14;
    g.fillStyle = "rgba(0,0,0,.45)";
    g.beginPath();
    g.arc(cx, cy, r * 1.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#ff5a4d";
    g.beginPath(); g.moveTo(cx, cy - r); g.lineTo(cx + r * 0.3, cy); g.lineTo(cx - r * 0.3, cy); g.fill();
    g.fillStyle = "#fff";
    g.beginPath(); g.moveTo(cx, cy + r); g.lineTo(cx + r * 0.3, cy); g.lineTo(cx - r * 0.3, cy); g.fill();
    g.font = `bold ${Math.round(r * 0.6)}px system-ui`;
    g.textBaseline = "middle";
    g.fillText("N", cx, cy - r * 1.25);
    g.fillText("S", cx, cy + r * 1.25);
    g.fillText("E", cx + r * 1.2, cy);
    g.fillText("W", cx - r * 1.2, cy);
    g.textBaseline = "alphabetic";
    // Scale bar: 10 km.
    const km10 = (10000 / (2 * H)) * W;
    g.fillStyle = "#fff";
    g.fillRect(W - km10 - W / 40, W / 18, km10, 3);
    g.font = `${Math.round(W / 70)}px system-ui`;
    g.fillText("10 km", W - km10 / 2 - W / 40, W / 18 - 6);

    const [px, py] = toPx(mx, mz);
    this.arrow(g, px, py, this.getYaw(), swimming, W / 50);
    g.textAlign = "left";
    g.fillStyle = "rgba(0,0,0,.55)";
    g.fillRect(0, W - W / 26, W, W / 26);
    g.fillStyle = "#fff";
    g.fillText("Click to travel · M / Esc to close", W / 80, W - W / 80);
    g.textAlign = "right";
    g.fillText(meta.attribution[0] ?? "", W - W / 80, W - W / 80);
  }

  private arrow(g: CanvasRenderingContext2D, x: number, y: number, ang: number, swimming: boolean, s: number): void {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.beginPath();
    g.moveTo(0, -s);
    g.lineTo(s * 0.7, s * 0.8);
    g.lineTo(0, s * 0.4);
    g.lineTo(-s * 0.7, s * 0.8);
    g.closePath();
    g.fillStyle = swimming ? "#7fe0ff" : "#ffb347";
    g.strokeStyle = "#111";
    g.lineWidth = Math.max(1.5, s / 6);
    g.fill();
    g.stroke();
    g.restore();
  }
}
