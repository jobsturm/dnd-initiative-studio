import Module, {
  type CrossSection as ManifoldCrossSection,
  type Manifold as ManifoldSolid,
  type ManifoldToplevel,
  type Vec2,
} from 'manifold-3d';
import type { BoundingBox3D, GeneratedPart, RawMesh } from '../types';

export type { ManifoldCrossSection, ManifoldSolid, ManifoldToplevel, Vec2 };

let wasmPromise: Promise<ManifoldToplevel> | null = null;
let cachedModule: ManifoldToplevel | null = null;

/**
 * Lazily initializes the Manifold 3D WASM module once.
 * Works in both Vite browser builds (loads ./manifold.wasm from public/)
 * and headless Node verification scripts.
 */
export async function initManifold(wasmUrl?: string): Promise<ManifoldToplevel> {
  if (cachedModule) return cachedModule;
  if (!wasmPromise) {
    wasmPromise = (async () => {
      const isBrowser = typeof window !== 'undefined';
      const mod = await Module(
        isBrowser
          ? {
              locateFile: () => wasmUrl ?? './manifold.wasm',
            }
          : wasmUrl
            ? { locateFile: () => wasmUrl }
            : undefined
      );
      mod.setup();
      cachedModule = mod;
      return mod;
    })();
  }
  return wasmPromise;
}

export function getManifold(): ManifoldToplevel {
  if (!cachedModule) {
    throw new Error('Manifold WASM not initialized. Call initManifold() first.');
  }
  return cachedModule;
}

export function polygonArea(pts: Vec2[]): number {
  let area = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % n];
    area += x1 * y2 - x2 * y1;
  }
  return area * 0.5;
}

export function ensureCCW(pts: Vec2[]): Vec2[] {
  return polygonArea(pts) < 0 ? [...pts].reverse() : pts;
}

export function roundedRectCS(
  width: number,
  height: number,
  radius: number,
  segments = 16
): ManifoldCrossSection {
  const { CrossSection } = getManifold();
  const r = Math.min(Math.max(radius, 0), width * 0.499, height * 0.499);
  if (r <= 0.01) {
    return CrossSection.square([width, height], true);
  }
  const hw = width / 2 - r;
  const hh = height / 2 - r;
  const pts: Vec2[] = [];
  const corners: [number, number, number][] = [
    [hw, hh, 0],
    [-hw, hh, Math.PI / 2],
    [-hw, -hh, Math.PI],
    [hw, -hh, (3 * Math.PI) / 2],
  ];
  const perCorner = Math.max(4, Math.ceil(segments / 4));
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= perCorner; i++) {
      const a = start + (i / perCorner) * (Math.PI / 2);
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return CrossSection.ofPolygons([ensureCCW(pts)], 'Positive');
}

/**
 * Vertical plate with rounded top corners (topRadius) and full semicircular or
 * rounded bottom end (bottomRadius). Centered at (0, 0).
 */
export function asymmetricPlateCS(
  width: number,
  height: number,
  topRadius: number,
  bottomRadius: number,
  segmentsPerCorner = 12
): ManifoldCrossSection {
  const { CrossSection } = getManifold();
  const rt = Math.min(Math.max(topRadius, 0.01), width * 0.499, height * 0.499);
  const rb = Math.min(
    Math.max(bottomRadius, 0.01),
    width * 0.499,
    height - rt - 0.01
  );
  const hw = width / 2;
  const hh = height / 2;
  const pts: Vec2[] = [];

  // Top-right corner: 0 -> pi/2
  for (let i = 0; i <= segmentsPerCorner; i++) {
    const a = (i / segmentsPerCorner) * (Math.PI / 2);
    pts.push([hw - rt + rt * Math.cos(a), hh - rt + rt * Math.sin(a)]);
  }
  // Top-left corner: pi/2 -> pi
  for (let i = 0; i <= segmentsPerCorner; i++) {
    const a = Math.PI / 2 + (i / segmentsPerCorner) * (Math.PI / 2);
    pts.push([-hw + rt + rt * Math.cos(a), hh - rt + rt * Math.sin(a)]);
  }
  // Bottom-left corner: pi -> 3pi/2
  const segsBot = rb >= width * 0.48 ? segmentsPerCorner * 2 : segmentsPerCorner;
  for (let i = 0; i <= segsBot; i++) {
    const a = Math.PI + (i / segsBot) * (Math.PI / 2);
    pts.push([-hw + rb + rb * Math.cos(a), -hh + rb + rb * Math.sin(a)]);
  }
  // Bottom-right corner: 3pi/2 -> 2pi
  for (let i = 0; i <= segsBot; i++) {
    const a = (3 * Math.PI) / 2 + (i / segsBot) * (Math.PI / 2);
    pts.push([hw - rb + rb * Math.cos(a), -hh + rb + rb * Math.sin(a)]);
  }

  return CrossSection.ofPolygons([ensureCCW(pts)], 'Positive');
}

export function manifoldToRawMesh(solid: ManifoldSolid): {
  mesh: RawMesh;
  bounds: BoundingBox3D;
  volumeMm3: number;
  status: string;
} {
  const status = solid.status();
  const bb = solid.boundingBox();
  const volumeMm3 = solid.volume();
  const m = solid.getMesh();

  const numVerts = m.vertProperties.length / m.numProp;
  const vertices = new Float32Array(numVerts * 3);
  if (m.numProp === 3) {
    vertices.set(m.vertProperties);
  } else {
    for (let i = 0; i < numVerts; i++) {
      vertices[i * 3] = m.vertProperties[i * m.numProp];
      vertices[i * 3 + 1] = m.vertProperties[i * m.numProp + 1];
      vertices[i * 3 + 2] = m.vertProperties[i * m.numProp + 2];
    }
  }
  const indices = new Uint32Array(m.triVerts);

  return {
    mesh: { vertices, indices },
    bounds: {
      min: [bb.min[0], bb.min[1], bb.min[2]],
      max: [bb.max[0], bb.max[1], bb.max[2]],
    },
    volumeMm3,
    status,
  };
}

export function solidToPart(
  solid: ManifoldSolid,
  name: string,
  extruder: 1 | 2 | 3,
  role: GeneratedPart['role']
): GeneratedPart {
  const { mesh, bounds, volumeMm3, status } = manifoldToRawMesh(solid);
  return {
    name,
    extruder,
    role,
    mesh,
    bounds,
    volumeMm3,
    manifoldStatus: status,
  };
}

export function mergeBounds(list: BoundingBox3D[]): BoundingBox3D {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of list) {
    for (let i = 0; i < 3; i++) {
      if (b.min[i] < min[i]) min[i] = b.min[i];
      if (b.max[i] > max[i]) max[i] = b.max[i];
    }
  }
  if (!Number.isFinite(min[0])) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  return { min, max };
}

export function safeDelete(obj: { delete?: () => void } | null | undefined): void {
  if (obj && typeof obj.delete === 'function') {
    obj.delete();
  }
}

export function unionSolids(solids: ManifoldSolid[]): ManifoldSolid {
  const { Manifold } = getManifold();
  if (solids.length === 0) {
    throw new Error('Cannot union empty solids array');
  }
  if (solids.length === 1) return solids[0];
  return Manifold.union(solids);
}

export function unionCrossSections(
  sections: ManifoldCrossSection[]
): ManifoldCrossSection {
  const { CrossSection } = getManifold();
  if (sections.length === 0) {
    return new CrossSection([]);
  }
  if (sections.length === 1) return sections[0];
  return CrossSection.union(sections);
}
