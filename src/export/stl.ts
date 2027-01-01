import type { GeneratedObject } from '../types';

/**
 * Exports one or more GeneratedObjects (all parts merged) as a binary STL.
 * Useful as a single-color fallback alongside the primary Bambu AMS .3mf export.
 */
export function exportBinarySTL(objects: GeneratedObject[]): Uint8Array {
  let totalTris = 0;
  for (const obj of objects) {
    for (const part of obj.parts) {
      totalTris += part.mesh.indices.length / 3;
    }
  }

  const buffer = new ArrayBuffer(84 + totalTris * 50);
  const view = new DataView(buffer);

  // 80-byte ASCII header
  const header = 'D&D Initiative Studio Binary STL';
  for (let i = 0; i < header.length; i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, totalTris, true);

  let offset = 84;
  for (const obj of objects) {
    const ox = obj.plateX ?? 0;
    const oy = obj.plateY ?? 0;
    const oz = -obj.bounds.min[2];

    for (const part of obj.parts) {
      const v = part.mesh.vertices;
      const idx = part.mesh.indices;
      for (let t = 0; t < idx.length; t += 3) {
        const i0 = idx[t] * 3;
        const i1 = idx[t + 1] * 3;
        const i2 = idx[t + 2] * 3;

        const ax = v[i0] + ox;
        const ay = v[i0 + 1] + oy;
        const az = v[i0 + 2] + oz;
        const bx = v[i1] + ox;
        const by = v[i1 + 1] + oy;
        const bz = v[i1 + 2] + oz;
        const cx = v[i2] + ox;
        const cy = v[i2 + 1] + oy;
        const cz = v[i2 + 2] + oz;

        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;

        view.setFloat32(offset, nx, true); offset += 4;
        view.setFloat32(offset, ny, true); offset += 4;
        view.setFloat32(offset, nz, true); offset += 4;

        view.setFloat32(offset, ax, true); offset += 4;
        view.setFloat32(offset, ay, true); offset += 4;
        view.setFloat32(offset, az, true); offset += 4;

        view.setFloat32(offset, bx, true); offset += 4;
        view.setFloat32(offset, by, true); offset += 4;
        view.setFloat32(offset, bz, true); offset += 4;

        view.setFloat32(offset, cx, true); offset += 4;
        view.setFloat32(offset, cy, true); offset += 4;
        view.setFloat32(offset, cz, true); offset += 4;

        view.setUint16(offset, 0, true); offset += 2;
      }
    }
  }

  return new Uint8Array(buffer);
}
