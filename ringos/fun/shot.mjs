// Dump a frame of a game as a PNG so it can be looked at: node fun/shot.mjs GAME FRAME [out.png] [keys-bitmask-pattern]
// Buttons are mashed (random every 6 frames) from the keys named in the game's `# FUN keys:` header.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const [name, frameArg = "300", out = `${name}.png`] = process.argv.slice(2);
const WASM = process.env.RING_WASM || path.join(root, "target/wasm32-unknown-unknown/release/ringweb.wasm");
const x = (await WebAssembly.instantiate(fs.readFileSync(WASM), {})).instance.exports;
const dec = new TextDecoder();
const names = Array.from({ length: x.count() }, (_, i) => dec.decode(new Uint8Array(x.memory.buffer, x.name_ptr(i), x.name_len(i))));
const src = fs.readFileSync(path.join(root, "games", `${name}.ring`), "utf8");
const keys = (src.match(/^#\s*FUN keys:\s*([0-6 ]+)/m)?.[1].trim().split(/\s+/) ?? []).map(Number);
x.start(names.indexOf(name), 5, 0);
let s = 7, held = 0, prev = 0;
for (let f = 0; f <= Number(frameArg); f++) {
  if (f % 6 === 0) { held = 0; for (const k of keys) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; if (s / 4294967296 < 0.5) held |= 1 << k; } }
  x.tick(held, held & ~prev, f * (1000 / 60)); prev = held;
}
const W = 320, H = 200, S = 3;
const px = new Uint8Array(x.memory.buffer, x.screen(), W * H * 4);
const raw = Buffer.alloc((W * S * 3 + 1) * H * S);
let o = 0;
for (let y = 0; y < H * S; y++) {
  raw[o++] = 0;
  for (let xx = 0; xx < W * S; xx++) { const i = ((y / S | 0) * W + (xx / S | 0)) * 4; raw[o++] = px[i]; raw[o++] = px[i + 1]; raw[o++] = px[i + 2]; }
}
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W * S, 0); ihdr.writeUInt32BE(H * S, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
console.log("wrote", out, "error:", dec.decode(new Uint8Array(x.memory.buffer, x.error_ptr(), x.error_len())) || "none");
