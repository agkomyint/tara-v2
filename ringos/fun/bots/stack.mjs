// Reads the picture: the slider's row (y=134) and the top block's row (y=142); drops when they line up.
const ext = (pic, y) => {
  let lo = 999, hi = -1;
  for (let x = 0; x < 320; x++) { const o = (y * 320 + x) * 4; if (pic[o] || pic[o + 1] || pic[o + 2]) { lo = Math.min(lo, x); hi = Math.max(hi, x); } }
  return hi < 0 ? null : [lo, hi];
};
export default () => (pic, f) => {
  const m = ext(pic, 134), t = ext(pic, 142);
  if (!m) return f % 8 < 4 ? 16 : 0; // game over: tap A
  if (!t) return 0;
  return Math.abs(m[0] - t[0]) <= 3 && f % 2 === 0 ? 16 : 0;
};
