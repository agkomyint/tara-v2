// Shared by bots: group the pixels of a colour into blobs (greedy, within `d` pixels).
export function blobs(pts, d = 6) {
  const out = [];
  for (const [x, y] of pts) {
    let b = out.find((o) => Math.abs(o.x - x) <= d && Math.abs(o.y - y) <= d);
    if (!b) out.push((b = { x, y, n: 0, sx: 0, sy: 0 }));
    b.n++; b.sx += x; b.sy += y; b.x = b.sx / b.n; b.y = b.sy / b.n;
  }
  return out;
}
