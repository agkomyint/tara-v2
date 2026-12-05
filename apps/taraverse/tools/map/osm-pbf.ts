/**
 * Minimal OpenStreetMap .osm.pbf reader (dense nodes + ways), no dependencies.
 * Format: repeated [u32 BE header length][BlobHeader][Blob]; OSMData blobs are zlib'd PrimitiveBlocks.
 */
import { inflateSync } from "node:zlib";

class Pb {
  pos: number;
  constructor(public buf: Uint8Array, start = 0, public end = buf.length) {
    this.pos = start;
  }
  get more() {
    return this.pos < this.end;
  }
  /** Varint as a JS number (exact up to 2^53, plenty for OSM ids and coordinates). */
  varint(): number {
    let v = 0, mul = 1, b: number;
    do {
      b = this.buf[this.pos++]!;
      v += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return v;
  }
  svarint(): number {
    const v = this.varint();
    return v % 2 === 1 ? -(v + 1) / 2 : v / 2;
  }
  key(): [field: number, wire: number] {
    const k = this.varint();
    return [Math.floor(k / 8), k & 7];
  }
  bytes(): Uint8Array {
    const n = this.varint();
    const s = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return s;
  }
  sub(): Pb {
    const n = this.varint();
    const p = new Pb(this.buf, this.pos, this.pos + n);
    this.pos += n;
    return p;
  }
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) {
      const n = this.varint(); // read first: "pos += varint()" would use the pos from before the length bytes
      this.pos += n;
    }
    else if (wire === 5) this.pos += 4;
    else throw new Error(`pbf: wire type ${wire}`);
  }
  packed(signed: boolean): number[] {
    const p = this.sub();
    const out: number[] = [];
    while (p.more) out.push(signed ? p.svarint() : p.varint());
    return out;
  }
}

export interface OsmWay {
  id: number;
  tags: Record<string, string>;
  refs: number[];
}

export interface OsmHandlers {
  /** Called for every node with its coordinates (degrees). Tags are only decoded when `nodeTags` is set. */
  node?: (id: number, lat: number, lon: number, tags?: Record<string, string>) => void;
  nodeTags?: boolean;
  way?: (w: OsmWay) => void;
}

const dec = new TextDecoder();

/** Streams every OSMData block of the file through the handlers. */
export function readPbf(file: Uint8Array, h: OsmHandlers): void {
  let pos = 0;
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  while (pos < file.length) {
    const hlen = dv.getUint32(pos);
    pos += 4;
    const hdr = new Pb(file, pos, pos + hlen);
    pos += hlen;
    let type = "", size = 0;
    while (hdr.more) {
      const [f, w] = hdr.key();
      if (f === 1) type = dec.decode(hdr.bytes());
      else if (f === 3) size = hdr.varint();
      else hdr.skip(w);
    }
    const blob = new Pb(file, pos, pos + size);
    pos += size;
    if (type !== "OSMData") continue;
    let data: Uint8Array | null = null;
    while (blob.more) {
      const [f, w] = blob.key();
      if (f === 1) data = blob.bytes();
      else if (f === 3) data = inflateSync(blob.bytes());
      else blob.skip(w);
    }
    if (data) block(data, h);
  }
}

function block(data: Uint8Array, h: OsmHandlers): void {
  const p = new Pb(data);
  let strings: string[] = [];
  const groups: Pb[] = [];
  let gran = 100, latOff = 0, lonOff = 0;
  while (p.more) {
    const [f, w] = p.key();
    if (f === 1) {
      const st = p.sub();
      strings = [];
      while (st.more) {
        const [sf, sw] = st.key();
        if (sf === 1) strings.push(dec.decode(st.bytes()));
        else st.skip(sw);
      }
    } else if (f === 2) groups.push(p.sub());
    else if (f === 17) gran = p.varint();
    else if (f === 19) latOff = p.varint();
    else if (f === 20) lonOff = p.varint();
    else p.skip(w);
  }
  for (const g of groups) {
    while (g.more) {
      const [f, w] = g.key();
      if (f === 2 && h.node) dense(g.sub(), strings, gran, latOff, lonOff, h);
      else if (f === 3 && h.way) way(g.sub(), strings, h.way);
      else g.skip(w);
    }
  }
}

function dense(p: Pb, s: string[], gran: number, latOff: number, lonOff: number, h: OsmHandlers): void {
  let ids: number[] = [], lats: number[] = [], lons: number[] = [], kv: number[] = [];
  while (p.more) {
    const [f, w] = p.key();
    if (f === 1) ids = p.packed(true);
    else if (f === 8) lats = p.packed(true);
    else if (f === 9) lons = p.packed(true);
    else if (f === 10 && h.nodeTags) kv = p.packed(false);
    else p.skip(w);
  }
  let id = 0, lat = 0, lon = 0, k = 0;
  for (let i = 0; i < ids.length; i++) {
    id += ids[i]!;
    lat += lats[i]!;
    lon += lons[i]!;
    let tags: Record<string, string> | undefined;
    if (h.nodeTags && kv.length) {
      while (k < kv.length && kv[k] !== 0) {
        (tags ??= {})[s[kv[k]!]!] = s[kv[k + 1]!]!;
        k += 2;
      }
      k++;
    }
    h.node!(id, 1e-9 * (latOff + gran * lat), 1e-9 * (lonOff + gran * lon), tags);
  }
}

function way(p: Pb, s: string[], cb: (w: OsmWay) => void): void {
  let id = 0, keys: number[] = [], vals: number[] = [], refs: number[] = [];
  while (p.more) {
    const [f, w] = p.key();
    if (f === 1) id = p.varint();
    else if (f === 2) keys = p.packed(false);
    else if (f === 3) vals = p.packed(false);
    else if (f === 8) refs = p.packed(true);
    else p.skip(w);
  }
  const tags: Record<string, string> = {};
  keys.forEach((k, i) => (tags[s[k]!] = s[vals[i]!]!));
  let r = 0;
  cb({ id, tags, refs: refs.map((d) => (r += d)) });
}
