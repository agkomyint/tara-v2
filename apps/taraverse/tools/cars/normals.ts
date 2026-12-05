import type { Document, Primitive } from "@gltf-transform/core";

/** Area-weighted smooth normals on the existing (indexed) vertices. Leaves existing normals alone. */
export function smoothNormals(doc: Document, prim: Primitive): void {
  if (prim.getAttribute("NORMAL")) return;
  const pos = prim.getAttribute("POSITION");
  if (!pos) return;
  const p = pos.getArray()!;
  const count = pos.getCount();
  const idx = prim.getIndices()?.getArray() ?? Uint32Array.from({ length: count }, (_, i) => i);
  const n = new Float32Array(count * 3);
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const a = idx[t]! * 3, b = idx[t + 1]! * 3, c = idx[t + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    // cross product length is twice the triangle area, which gives the area weighting for free
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      n[v] = n[v]! + nx;
      n[v + 1] = n[v + 1]! + ny;
      n[v + 2] = n[v + 2]! + nz;
    }
  }
  for (let v = 0; v < n.length; v += 3) {
    const len = Math.hypot(n[v]!, n[v + 1]!, n[v + 2]!) || 1;
    n[v] = n[v]! / len;
    n[v + 1] = n[v + 1]! / len;
    n[v + 2] = n[v + 2]! / len;
  }
  const buffer = doc.getRoot().listBuffers()[0];
  prim.setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(n).setBuffer(buffer ?? null));
}
