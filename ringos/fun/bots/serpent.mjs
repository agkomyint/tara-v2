// Reads the picture only: grid of 10px cells under a 16px HUD. Head is bright green, food red, gold apple yellow.
// Breadth-first search to the nearest food through empty cells; if none, any safe step.
const rgb = (pic, x, y) => { const o = (y * 320 + x) * 4; return pic[o] + pic[o + 1] + pic[o + 2]; };
export default () => (pic, f, h) => {
  if (f % 2) return 0;
  const cell = (cx, cy) => rgb(pic, cx * 10 + 5, 16 + cy * 10 + 5);
  const head = h.find(pic, 10).filter(([, y]) => y >= 16);
  if (head.length < 20) return 16;
  const hx = Math.floor(head[0][0] / 10), hy = Math.floor((head[0][1] - 16) / 10);
  const reds = h.find(pic, 12).filter(([, y]) => y >= 16), golds = h.find(pic, 14).filter(([, y]) => y >= 16);
  const foods = new Set();
  for (const [x, y] of [...reds, ...golds]) foods.add(Math.floor(x / 10) + "," + Math.floor((y - 16) / 10));
  const free = (x, y) => x >= 0 && x < 32 && y >= 0 && y < 18 && (cell(x, y) === 0 || foods.has(x + "," + y));
  const dirs = [[-1, 0, 1], [1, 0, 2], [0, -1, 4 * 0 + 4 + 0], [0, 1, 8]];
  // bit 0 left, 1 right, 2 up, 3 down (values 1,2,4,8)
  const seen = new Map([[hx + "," + hy, null]]);
  let q = [[hx, hy]];
  while (q.length) {
    const nq = [];
    for (const [x, y] of q) {
      if (foods.has(x + "," + y) && (x !== hx || y !== hy)) {
        let k = x + "," + y, step = null;
        while (seen.get(k)) { step = seen.get(k); const [px, py] = step.from; k = px + "," + py; if (px === hx && py === hy) break; }
        return step.d;
      }
      for (const [dx, dy, d] of dirs) {
        const nx = x + dx, ny = y + dy, k = nx + "," + ny;
        if (!seen.has(k) && free(nx, ny)) { seen.set(k, { from: [x, y], d: (x === hx && y === hy) ? d : seen.get(x + "," + y).d }); nq.push([nx, ny]); }
      }
    }
    q = nq;
  }
  for (const [dx, dy, d] of dirs) if (free(hx + dx, hy + dy)) return d;
  return 0;
};
