// Reads the picture only: finds the ship (green), rocks (red) and stars (yellow, magenta), then dodges and collects.
import { blobs } from "./lib.mjs";
const CX = 160, CY = 100;
const ang = (x, y) => (Math.atan2(y - CY, x - CX) * 180) / Math.PI;
const diff = (a, b) => { let d = a - b; while (d > 180) d -= 360; while (d < -180) d += 360; return d; };
export default () => {
  let cool = 0;
  return (pic, f, h) => {
    if (f % 2) return 0;
    const ship = blobs(h.find(pic, 10), 5).sort((a, b) => b.n - a.n)[0];
    if (!ship || ship.n < 15) return 16; // game over box: press A
    const sa = ang(ship.x, ship.y), sr = Math.hypot(ship.x - CX, ship.y - CY);
    const lane = sr > 47 ? 62 : 32;
    const rocks = blobs(h.find(pic, 12), 6).filter((b) => b.n > 20);
    const stars = [...blobs(h.find(pic, 14), 6), ...blobs(h.find(pic, 13), 6)].filter((b) => b.n >= 8 && Math.hypot(b.x - CX, b.y - CY) > 25);
    const danger = (L, extra) => rocks.some((r) => {
      const rr = Math.hypot(r.x - CX, r.y - CY);
      return Math.abs(rr - L) < 16 + extra && Math.abs(diff(ang(r.x, r.y), sa)) < 22 + extra;
    });
    let held = 0;
    if (cool > 0) cool--;
    if (danger(lane, 6) && cool === 0 && !danger(lane === 62 ? 32 : 62, 8)) { cool = 8; return 16; }
    let want = 0, best = 1e9;
    for (const s of stars) {
      const d = diff(ang(s.x, s.y), sa), rr = Math.hypot(s.x - CX, s.y - CY);
      if (Math.abs(rr - lane) < 40 && Math.abs(d) < best) { best = Math.abs(d); want = d; }
    }
    if (best < 1e9) held = want > 3 ? 2 : want < -3 ? 1 : 0;
    else held = 2;
    // keep away from rocks angularly
    for (const r of rocks) {
      const rr = Math.hypot(r.x - CX, r.y - CY), d = diff(ang(r.x, r.y), sa);
      if (Math.abs(rr - lane) < 30 && Math.abs(d) < 30) held = d > 0 ? 1 : 2;
    }
    return held;
  };
};
