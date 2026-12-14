// Reads the picture: ship (cyan), enemies (red/magenta), enemy shots (yellow). Sits under the lowest enemy, fires, sidesteps shots.
export default () => (pic, f, h) => {
  const ship = h.find(pic, 11).filter(([, y]) => y > 170);
  if (!ship.length) return 16;
  const sx = ship.reduce((s, p) => s + p[0], 0) / ship.length;
  const en = [...h.find(pic, 12), ...h.find(pic, 13)].filter(([, y]) => y > 8);
  const sh = h.find(pic, 14).filter(([, y]) => y > 20 && y < 185);
  let held = 16;
  for (const [x, y] of sh) if (y > 120 && Math.abs(x - sx - 3) < 14) return held | (x - sx - 3 > 0 ? 1 : 2);
  if (en.length) {
    let low = en[0]; for (const e of en) if (e[1] > low[1]) low = e;
    const tx = low[0] + 8;
    if (sx < tx - 3) held |= 2; else if (sx > tx + 3) held |= 1;
  }
  return held;
};
