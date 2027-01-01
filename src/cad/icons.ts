import type { IconId } from '../types';
import {
  getManifold,
  type ManifoldCrossSection,
  type ManifoldSolid,
  type Vec2,
  ensureCCW,
  roundedRectCS,
  safeDelete,
  unionCrossSections,
} from './engine';

/**
 * Builds a clean, bold, 0.4mm-nozzle-friendly 2D CrossSection icon
 * normalized to fit inside a square of side ~10.0 units centered at (0, 0).
 */
function buildRawIconCS(iconId: IconId): ManifoldCrossSection | null {
  const { CrossSection } = getManifold();

  switch (iconId) {
    case 'none':
      return null;

    case 'skull': {
      // Matches Job's red DM screen clip scan: rounded cranium + chunky jaw + 2 round eyes + nose triangle
      const cranium = CrossSection.circle(4.35, 32).translate([0, 0.9]);
      const jaw = roundedRectCS(5.0, 3.8, 1.1, 16).translate([0, -2.55]);
      const base = CrossSection.union([cranium, jaw]);
      safeDelete(cranium);
      safeDelete(jaw);

      const eyeL = CrossSection.circle(1.25, 24).translate([-1.7, 0.55]);
      const eyeR = CrossSection.circle(1.25, 24).translate([1.7, 0.55]);
      const nosePts: Vec2[] = [
        [0, -0.55],
        [-0.78, -1.95],
        [0.78, -1.95],
      ];
      const nose = CrossSection.ofPolygons([ensureCCW(nosePts)], 'Positive');

      const tmp1 = base.subtract(eyeL);
      const tmp2 = tmp1.subtract(eyeR);
      const finalIcon = tmp2.subtract(nose);
      safeDelete(base);
      safeDelete(eyeL);
      safeDelete(eyeR);
      safeDelete(nose);
      safeDelete(tmp1);
      safeDelete(tmp2);
      return finalIcon;
    }

    case 'person': {
      // Matches Job's blue Louisa DM screen clip scan: bold floating head + rounded torso/shoulders
      const head = CrossSection.circle(2.25, 28).translate([0, 2.75]);
      const body = roundedRectCS(7.2, 5.2, 2.35, 20).translate([0, -2.1]);
      // Slight flat bottom edge for balanced weight
      const flat = roundedRectCS(7.2, 2.8, 0.9, 12).translate([0, -3.35]);
      const torso = CrossSection.union([body, flat]);
      const finalIcon = CrossSection.union([head, torso]);
      safeDelete(head);
      safeDelete(body);
      safeDelete(flat);
      safeDelete(torso);
      return finalIcon;
    }

    case 'friends': {
      // Two side-by-side friendly party silhouettes (one slightly smaller/higher)
      const h1 = CrossSection.circle(1.65, 24).translate([-2.0, 2.45]);
      const b1 = roundedRectCS(4.6, 4.4, 1.6, 16).translate([-2.0, -1.6]);
      const h2 = CrossSection.circle(1.5, 24).translate([2.25, 1.8]);
      const b2 = roundedRectCS(4.2, 4.0, 1.5, 16).translate([2.25, -2.0]);
      // Trim slightly around front figure for visual separation
      const halo = CrossSection.circle(2.05, 24).translate([-2.0, 2.45]);
      const h2Trim = h2.subtract(halo);
      const parts = [h1, b1, h2Trim, b2];
      const combined = unionCrossSections(parts);
      parts.forEach((p) => safeDelete(p));
      safeDelete(h2);
      safeDelete(halo);
      return combined;
    }

    case 'shield': {
      // Bold heater shield with inner chevron cutout
      const outerPts: Vec2[] = [
        [-4.0, 4.6],
        [4.0, 4.6],
        [4.0, 0.4],
        [3.1, -1.8],
        [0, -4.8],
        [-3.1, -1.8],
        [-4.0, 0.4],
      ];
      const outer = CrossSection.ofPolygons([ensureCCW(outerPts)], 'Positive').offset(
        0.35,
        'Round'
      );
      const innerCutPts: Vec2[] = [
        [-2.0, 1.75],
        [0, 3.0],
        [2.0, 1.75],
        [2.0, 0.3],
        [0, 1.55],
        [-2.0, 0.3],
      ];
      const chevron = CrossSection.ofPolygons([ensureCCW(innerCutPts)], 'Positive');
      const finalIcon = outer.subtract(chevron);
      safeDelete(outer);
      safeDelete(chevron);
      return finalIcon;
    }

    case 'lair': {
      // Castle battlement tower (3 bold merlons + thick tower + arched doorway cutout)
      const tower = CrossSection.square([6.6, 6.2], true).translate([0, -1.5]);
      const parapet = CrossSection.square([8.4, 2.0], true).translate([0, 2.1]);
      const m1 = CrossSection.square([1.9, 1.9], true).translate([-3.25, 3.7]);
      const m2 = CrossSection.square([1.9, 1.9], true).translate([0, 3.7]);
      const m3 = CrossSection.square([1.9, 1.9], true).translate([3.25, 3.7]);
      const parts = [tower, parapet, m1, m2, m3];
      const body = unionCrossSections(parts);
      parts.forEach((p) => safeDelete(p));

      const doorRect = CrossSection.square([2.8, 2.6], true).translate([0, -3.35]);
      const doorArch = CrossSection.circle(1.4, 24).translate([0, -2.05]);
      const door = CrossSection.union([doorRect, doorArch]);
      safeDelete(doorRect);
      safeDelete(doorArch);

      const finalIcon = body.subtract(door);
      safeDelete(body);
      safeDelete(door);
      return finalIcon;
    }

    case 'dragon': {
      // Bold 3-point boss crown (prints far cleaner than tiny dragon wings at 9mm!)
      const band = roundedRectCS(8.4, 2.0, 0.45, 12).translate([0, -3.2]);
      const bodyPts: Vec2[] = [
        [-4.2, -2.2],
        [-4.6, 2.6],
        [-1.9, -0.1],
        [0, 3.9],
        [1.9, -0.1],
        [4.6, 2.6],
        [4.2, -2.2],
      ];
      const crown = CrossSection.ofPolygons([ensureCCW(bodyPts)], 'Positive');
      const jewelL = CrossSection.circle(0.85, 20).translate([-4.55, 2.9]);
      const jewelC = CrossSection.circle(0.95, 20).translate([0, 4.15]);
      const jewelR = CrossSection.circle(0.85, 20).translate([4.55, 2.9]);
      const parts = [band, crown, jewelL, jewelC, jewelR];
      const unioned = unionCrossSections(parts);
      parts.forEach((p) => safeDelete(p));

      // Central diamond cutout for dramatic boss flair
      const gemPts: Vec2[] = [
        [0, 0.85],
        [-1.0, -0.45],
        [0, -1.75],
        [1.0, -0.45],
      ];
      const gem = CrossSection.ofPolygons([ensureCCW(gemPts)], 'Positive');
      const finalIcon = unioned.subtract(gem);
      safeDelete(unioned);
      safeDelete(gem);
      return finalIcon;
    }

    case 'star': {
      // Bold 5-point star (great for spells / effects / hazards)
      const pts: Vec2[] = [];
      const outerR = 4.9;
      const innerR = 2.15;
      for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? outerR : innerR;
        pts.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      return CrossSection.ofPolygons([ensureCCW(pts)], 'Positive').offset(0.18, 'Round');
    }
  }
}

export function buildIconManifold(
  iconId: IconId,
  targetSizeMm: number,
  zStart: number,
  zHeight: number
): ManifoldSolid | null {
  const raw = buildRawIconCS(iconId);
  if (!raw) return null;
  const bb = raw.bounds();
  const w = bb.max[0] - bb.min[0];
  const h = bb.max[1] - bb.min[1];
  const maxDim = Math.max(w, h);
  if (maxDim <= 0.01) {
    safeDelete(raw);
    return null;
  }
  const centered = raw.translate([
    -(bb.min[0] + bb.max[0]) * 0.5,
    -(bb.min[1] + bb.max[1]) * 0.5,
  ]);
  safeDelete(raw);

  const scale = targetSizeMm / maxDim;
  const scaled = centered.scale(scale);
  safeDelete(centered);

  const solid = scaled.extrude(zHeight).translate([0, 0, zStart]);
  safeDelete(scaled);
  return solid;
}

/**
 * Generates an inline SVG path preview for UI icon pickers (100% matching the 3D icons).
 */
export function iconSvgMarkup(iconId: IconId): string {
  switch (iconId) {
    case 'skull':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5C7.6 2.5 4 5.8 4 10c0 2.7 1.3 4.8 3.2 6.1V19a2 2 0 0 0 2 2h5.6a2 2 0 0 0 2-2v-2.9C18.7 14.8 20 12.7 20 10c0-4.2-3.6-7.5-8-7.5zm-3.2 9.8a2.1 2.1 0 1 1 0-4.2 2.1 2.1 0 0 1 0 4.2zm3.2 4.1L10.7 14h2.6L12 16.4zm3.2-4.1a2.1 2.1 0 1 1 0-4.2 2.1 2.1 0 0 1 0 4.2z"/></svg>`;
    case 'person':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="7.2" r="4.1"/><path d="M5.5 18.2c0-3.2 2.6-5.2 6.5-5.2s6.5 2 6.5 5.2v1.3a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-1.3z"/></svg>`;
    case 'friends':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="8.5" cy="8" r="3.1"/><path d="M3.2 18.5c0-2.7 2.1-4.5 5.3-4.5s5.3 1.8 5.3 4.5v1.3H3.2v-1.3z"/><circle cx="16.2" cy="9.2" r="2.7"/><path d="M14.2 14.4c.5-.2 1.2-.3 2-.3 2.7 0 4.6 1.6 4.6 4.1v1.6h-5.6v-1.4c0-1.6-.4-3-1-4z"/></svg>`;
    case 'shield':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5L4.5 5.2v6.1c0 5 3.3 9 7.5 10.2 4.2-1.2 7.5-5.2 7.5-10.2V5.2L12 2.5zm0 5.3l3.6 2.3v2.5L12 10.3l-3.6 2.3v-2.5L12 7.8z"/></svg>`;
    case 'lair':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 3.5h3.5V7h2.75V3.5h3.5V7h2.75V3.5H20V10l-1.5 1V20.5h-4.2v-4.2a2.3 2.3 0 0 0-4.6 0v4.2H5.5V11L4 10V3.5z"/></svg>`;
    case 'dragon':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="4.5" cy="7.5" r="1.7"/><circle cx="12" cy="5.2" r="1.9"/><circle cx="19.5" cy="7.5" r="1.7"/><path d="M4.5 18.5L3.6 9.5 8.5 13 12 7.2l3.5 5.8 4.9-3.5-.9 9H4.5zm7.5-6l-1.7 2 1.7 2 1.7-2-1.7-2z"/></svg>`;
    case 'star':
      return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l2.8 6.1 6.7.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.7-.8L12 2.5z"/></svg>`;
    case 'none':
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7"/><path d="M7.5 16.5l9-9"/></svg>`;
  }
}
