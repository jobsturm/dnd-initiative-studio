import opentype, { type Font, type PathCommand } from 'opentype.js';
import {
  getManifold,
  type ManifoldCrossSection,
  type ManifoldSolid,
  type Vec2,
  safeDelete,
  unionCrossSections,
  unionSolids,
} from './engine';

export type LoadedFont = Font;

let cachedFont: Font | null = null;
let fontPromise: Promise<Font> | null = null;

export async function loadFont(url = './fonts/label-bold.ttf'): Promise<Font> {
  if (cachedFont) return cachedFont;
  if (!fontPromise) {
    fontPromise = (async () => {
      const resp = await fetch(url);
      if (!resp.ok) {
        throw new Error(`Failed to load font from ${url}: HTTP ${resp.status}`);
      }
      const buf = await resp.arrayBuffer();
      cachedFont = opentype.parse(buf);
      return cachedFont;
    })();
  }
  return fontPromise;
}

export function parseFontBuffer(buffer: ArrayBuffer): Font {
  cachedFont = opentype.parse(buffer);
  return cachedFont;
}

function quadPoint(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  t: number
): Vec2 {
  const mt = 1 - t;
  return [
    mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
    mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
  ];
}

function cubicPoint(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number
): Vec2 {
  const mt = 1 - t;
  return [
    mt * mt * mt * p0[0] +
      3 * mt * mt * t * p1[0] +
      3 * mt * t * t * p2[0] +
      t * t * t * p3[0],
    mt * mt * mt * p0[1] +
      3 * mt * mt * t * p1[1] +
      3 * mt * t * t * p2[1] +
      t * t * t * p3[1],
  ];
}

/**
 * Converts opentype path commands (already in Y-up mm coordinates)
 * into clean closed 2D polygon contours.
 */
function commandsToContours(commands: PathCommand[], curveSegs = 8): Vec2[][] {
  const contours: Vec2[][] = [];
  let current: Vec2[] = [];
  let cur: Vec2 = [0, 0];

  const pushPt = (p: Vec2) => {
    if (
      current.length === 0 ||
      Math.hypot(p[0] - current[current.length - 1][0], p[1] - current[current.length - 1][1]) >
        1e-4
    ) {
      current.push(p);
    }
  };

  for (const cmd of commands) {
    switch (cmd.type) {
      case 'M': {
        if (current.length >= 3) {
          contours.push(current);
        }
        current = [];
        cur = [cmd.x, cmd.y];
        pushPt(cur);
        break;
      }
      case 'L': {
        cur = [cmd.x, cmd.y];
        pushPt(cur);
        break;
      }
      case 'Q': {
        const p0 = cur;
        const p1: Vec2 = [cmd.x1, cmd.y1];
        const p2: Vec2 = [cmd.x, cmd.y];
        for (let i = 1; i <= curveSegs; i++) {
          pushPt(quadPoint(p0, p1, p2, i / curveSegs));
        }
        cur = p2;
        break;
      }
      case 'C': {
        const p0 = cur;
        const p1: Vec2 = [cmd.x1, cmd.y1];
        const p2: Vec2 = [cmd.x2, cmd.y2];
        const p3: Vec2 = [cmd.x, cmd.y];
        for (let i = 1; i <= curveSegs; i++) {
          pushPt(cubicPoint(p0, p1, p2, p3, i / curveSegs));
        }
        cur = p3;
        break;
      }
      case 'Z': {
        if (current.length >= 3) {
          // Drop duplicate closing vertex if identical to start
          const first = current[0];
          const last = current[current.length - 1];
          if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-4) {
            current.pop();
          }
          if (current.length >= 3) {
            contours.push(current);
          }
        }
        current = [];
        break;
      }
    }
  }
  if (current.length >= 3) {
    contours.push(current);
  }
  return contours;
}

/**
 * Returns the cap-height metric in font units (falls back to 'H' bbox height).
 */
function getCapHeightUnits(font: Font): number {
  const hGlyph = font.charToGlyph('H');
  const bb = hGlyph.getBoundingBox();
  const measured = bb.y2 - bb.y1;
  if (measured > 100) return measured;
  return font.ascender * 0.72;
}

export interface MeasuredGlyph {
  char: string;
  section: ManifoldCrossSection | null;
  advanceMm: number;
  widthMm: number;
}

export function measureText(
  font: Font,
  text: string,
  capHeightMm: number,
  trackingMm = 0.25
): { glyphs: MeasuredGlyph[]; totalWidthMm: number; scale: number } {
  const { CrossSection } = getManifold();
  const clean = text.trim();
  const capUnits = getCapHeightUnits(font);
  const scale = capHeightMm / capUnits;
  const fontSizePx = font.unitsPerEm * scale;
  const glyphs: MeasuredGlyph[] = [];

  // Use opentype glyphs for exact kerning + individual placement
  const rawGlyphs = font.stringToGlyphs(clean);
  for (let i = 0; i < rawGlyphs.length; i++) {
    const g = rawGlyphs[i];
    const next = i + 1 < rawGlyphs.length ? rawGlyphs[i + 1] : null;
    const kern = next ? font.getKerningValue(g, next) * scale : 0;
    const advanceMm = (g.advanceWidth ?? font.unitsPerEm * 0.5) * scale + kern + (next ? trackingMm : 0);

    // Get path at origin; opentype getPath uses Y-down, so flip Y for Y-up CAD!
    const path = g.getPath(0, 0, fontSizePx);
    const flipped: PathCommand[] = path.commands.map((c) => {
      if (c.type === 'M' || c.type === 'L') return { ...c, y: -c.y };
      if (c.type === 'Q') return { ...c, y: -c.y, y1: -c.y1 };
      if (c.type === 'C') return { ...c, y: -c.y, y1: -c.y1, y2: -c.y2 };
      return c;
    });
    const contours = commandsToContours(flipped, 8);
    let section: ManifoldCrossSection | null = null;
    let widthMm = 0;
    if (contours.length > 0) {
      // EvenOdd handles both TrueType and CFF hole winding robustly
      section = CrossSection.ofPolygons(contours, 'EvenOdd');
      const b = section.bounds();
      widthMm = b.max[0] - b.min[0];
      if (section.isEmpty()) {
        safeDelete(section);
        section = null;
      }
    }
    glyphs.push({
      char: clean[i] ?? '',
      section,
      advanceMm,
      widthMm,
    });
  }

  // Compute tight visual span from start of first glyph to end of last glyph
  const totalWidthMm = glyphs.reduce((acc, g) => acc + g.advanceMm, 0);
  return { glyphs, totalWidthMm, scale };
}

/**
 * Builds a single-line flat text CrossSection centered at (0, 0).
 */
export function buildFlatTextCS(
  font: Font,
  text: string,
  capHeightMm: number,
  maxWidthMm?: number,
  trackingMm = 0.25
): ManifoldCrossSection | null {
  const clean = text.trim();
  if (!clean) return null;

  let { glyphs, totalWidthMm } = measureText(font, clean, capHeightMm, trackingMm);

  // Measure actual geometric bounding box after assembly
  const placed: ManifoldCrossSection[] = [];
  let cursorX = 0;
  for (const g of glyphs) {
    if (g.section) {
      placed.push(g.section.translate([cursorX, 0]));
    }
    cursorX += g.advanceMm;
  }
  glyphs.forEach((g) => safeDelete(g.section));

  if (placed.length === 0) return null;
  let combined = unionCrossSections(placed);
  if (placed.length > 1) {
    placed.forEach((s) => safeDelete(s));
  }

  const bb = combined.bounds();
  const actualW = bb.max[0] - bb.min[0];
  const actualH = bb.max[1] - bb.min[1];
  if (actualW <= 0.01 || actualH <= 0.01) {
    safeDelete(combined);
    return null;
  }

  // Center precisely at (0, 0)
  let centered = combined.translate([
    -(bb.min[0] + bb.max[0]) * 0.5,
    -(bb.min[1] + bb.max[1]) * 0.5,
  ]);
  safeDelete(combined);

  // Uniformly scale down if wider than maxWidthMm
  if (maxWidthMm && actualW > maxWidthMm) {
    const k = maxWidthMm / actualW;
    const scaled = centered.scale(k);
    safeDelete(centered);
    centered = scaled;
  }

  // Prevent unused warning
  void totalWidthMm;
  return centered;
}

export function buildFlatTextManifold(
  font: Font,
  text: string,
  capHeightMm: number,
  maxWidthMm: number | undefined,
  zStart: number,
  zHeight: number,
  rotationDeg = 0,
  trackingMm = 0.25
): ManifoldSolid | null {
  const cs = buildFlatTextCS(font, text, capHeightMm, maxWidthMm, trackingMm);
  if (!cs) return null;
  let oriented = cs;
  if (Math.abs(rotationDeg) > 0.01) {
    oriented = cs.rotate(rotationDeg);
    safeDelete(cs);
  }
  const solid = oriented.extrude(zHeight).translate([0, 0, zStart]);
  safeDelete(oriented);
  return solid;
}

/**
 * Computes exact arc length (in mm) of curved text for tab sizing.
 */
export function measureCurvedTextArcMm(
  font: Font,
  text: string,
  capHeightMm: number,
  trackingMm = 0.35
): number {
  const clean = text.trim();
  if (!clean) return 0;
  const cs = buildFlatTextCS(font, clean, capHeightMm, undefined, trackingMm);
  if (!cs) return 0;
  const b = cs.bounds();
  const w = b.max[0] - b.min[0];
  safeDelete(cs);
  return w;
}

/**
 * Builds curved text wrapped along a circular arc centered at centerAngleRad
 * (default -Math.PI/2 = bottom of ring), reading left-to-right from outside.
 */
export function buildCurvedTextManifold(
  font: Font,
  text: string,
  radiusMm: number,
  centerAngleRad: number,
  capHeightMm: number,
  zStart: number,
  zHeight: number,
  trackingMm = 0.35
): ManifoldSolid | null {
  const clean = text.trim();
  if (!clean) return null;

  const { glyphs } = measureText(font, clean, capHeightMm, trackingMm);

  // Measure tight visual X span & vertical center across all glyphs
  let cursor = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const glyphPlacements: { section: ManifoldCrossSection; centerX: number; baseX: number }[] = [];

  for (const g of glyphs) {
    if (g.section) {
      const b = g.section.bounds();
      minX = Math.min(minX, cursor + b.min[0]);
      maxX = Math.max(maxX, cursor + b.max[0]);
      minY = Math.min(minY, b.min[1]);
      maxY = Math.max(maxY, b.max[1]);
      glyphPlacements.push({
        section: g.section,
        centerX: cursor + (b.min[0] + b.max[0]) * 0.5,
        baseX: cursor,
      });
    }
    cursor += g.advanceMm;
  }

  if (glyphPlacements.length === 0) {
    glyphs.forEach((g) => safeDelete(g.section));
    return null;
  }

  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;

  const solids: ManifoldSolid[] = [];
  for (const item of glyphPlacements) {
    const arcOffset = item.centerX - midX;
    // Along the bottom arc (-PI/2), moving left-to-right increases theta!
    const theta = centerAngleRad + arcOffset / radiusMm;
    // Rotation so bottom of glyph faces outward away from ring center
    const rotDeg = ((theta + Math.PI / 2) * 180) / Math.PI;

    const b = item.section.bounds();
    const gCenterX = (b.min[0] + b.max[0]) * 0.5;
    const centered = item.section.translate([-gCenterX, -midY]);
    const shifted = centered.translate([0, -radiusMm]);
    safeDelete(centered);

    // At theta = -PI/2 (bottom), rotDeg = 0 -> glyph sits at (0, -radiusMm) upright!
    const placed = shifted.rotate(rotDeg);
    safeDelete(shifted);

    const extruded = placed.extrude(zHeight).translate([0, 0, zStart]);
    safeDelete(placed);
    solids.push(extruded);
  }

  glyphs.forEach((g) => safeDelete(g.section));

  if (solids.length === 0) return null;
  const combined = unionSolids(solids);
  if (solids.length > 1) {
    solids.forEach((s) => safeDelete(s));
  }
  return combined;
}
