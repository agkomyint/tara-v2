// Follows the ball with the paddle's middle, aiming a little off-centre to steer shots; launches with A.
import { blobs } from "./lib.mjs";
export default () => (pic, f, h) => {
  const ball = h.find(pic, 14).filter(([, y]) => y > 20 && y < 198);
  const pad = h.find(pic, 11).filter(([, y]) => y >= 190 && y < 197);
  if (!pad.length) return 16;
  const px = pad.reduce((s, p) => s + p[0], 0) / pad.length;
  let held = f % 20 === 0 ? 16 : 0;
  if (ball.length) {
    const bx = ball.reduce((s, p) => s + p[0], 0) / ball.length;
    const t = bx + (f % 120 < 60 ? 8 : -8);
    if (px < t - 4) held |= 2; else if (px > t + 4) held |= 1;
  }
  return held;
};
