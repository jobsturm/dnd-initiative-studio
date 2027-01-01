import type { GeneratedObject, RingParams, TrackerItem } from '../types';
import {
  getManifold,
  type ManifoldCrossSection,
  type ManifoldSolid,
  type Vec2,
  ensureCCW,
  mergeBounds,
  safeDelete,
  solidToPart,
  unionCrossSections,
} from './engine';
import {
  type LoadedFont,
  buildCurvedTextManifold,
  measureCurvedTextArcMm,
} from './text';

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 0.5 * (1 - Math.cos(Math.PI * c));
}

function shortestAngleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * Builds a thick circular arc ribbon in 2D with rounded semicircular end-caps.
 */
function buildArcRibbonCS(
  cx: number,
  cy: number,
  radius: number,
  width: number,
  thetaStart: number,
  thetaEnd: number,
  segments = 40
): ManifoldCrossSection {
  const { CrossSection } = getManifold();
  const hw = width * 0.5;
  const rOut = radius + hw;
  const rIn = Math.max(0.1, radius - hw);

  const pts: Vec2[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = thetaStart + ((thetaEnd - thetaStart) * i) / segments;
    pts.push([cx + rOut * Math.cos(a), cy + rOut * Math.sin(a)]);
  }
  for (let i = segments; i >= 0; i--) {
    const a = thetaStart + ((thetaEnd - thetaStart) * i) / segments;
    pts.push([cx + rIn * Math.cos(a), cy + rIn * Math.sin(a)]);
  }
  const ribbon = CrossSection.ofPolygons([ensureCCW(pts)], 'Positive');

  const cap1 = CrossSection.circle(hw, 16).translate([
    cx + radius * Math.cos(thetaStart),
    cy + radius * Math.sin(thetaStart),
  ]);
  const cap2 = CrossSection.circle(hw, 16).translate([
    cx + radius * Math.cos(thetaEnd),
    cy + radius * Math.sin(thetaEnd),
  ]);
  const combined = unionCrossSections([ribbon, cap1, cap2]);
  safeDelete(ribbon);
  safeDelete(cap1);
  safeDelete(cap2);
  return combined;
}

/**
 * Builds a curved mini ring with auto-extending wrap-around label notch
 * matching the RICARDO and red "1" scans and Job's caliper Z measurements:
 *   - ringHeight: 3.0 mm (without text)
 *   - textHeight: 1.0 mm raised (4.0 mm total) — or flush inlay if flushText=true
 *   - braceHeight: 1.0 mm bottom holder braces (flush at z=0)
 */
export function generateMiniRing(
  item: TrackerItem,
  params: RingParams,
  font: LoadedFont,
  sizeLabel?: string
): GeneratedObject {
  const { CrossSection, Manifold } = getManifold();

  const label = item.label.trim();
  const rOut = params.outerDiameter * 0.5;
  const rIn = Math.max(4, rOut - params.ringWall);
  const rMid = (rOut + rIn) * 0.5;

  // Center line of curved text sits in the center of the combined ring+tab band
  const bandWidth = params.ringWall + params.tabProtrusion;
  const rText = rIn + bandWidth * 0.5;

  // Auto-fit font size if label is very long so tab never reaches top opening
  const maxArcSpanRad = (205 * Math.PI) / 180;
  const maxTextArcMm = maxArcSpanRad * rText - 2 * params.tabPadding;
  let effectiveFontSize = params.fontSize;
  const baseTextArcMm = label
    ? measureCurvedTextArcMm(font, label, params.fontSize, 0.35)
    : 0;
  if (baseTextArcMm > maxTextArcMm && baseTextArcMm > 0.1) {
    effectiveFontSize = Math.max(
      2.2,
      params.fontSize * (maxTextArcMm / baseTextArcMm)
    );
  }
  const textArcMm = label
    ? measureCurvedTextArcMm(font, label, effectiveFontSize, 0.35)
    : 0;

  // Tab angular half-span centered at -90 deg (bottom of ring)
  // Physical arc-length minimums keep tabs crisp & proportional across M / L / H / G
  const minHalfAngle = Math.min((20 * Math.PI) / 180, 4.2 / rText);
  const tabHalfAngle = Math.min(
    (112 * Math.PI) / 180,
    Math.max(minHalfAngle, (textArcMm * 0.5 + params.tabPadding) / rText)
  );
  const shoulderAngle = Math.min((15 * Math.PI) / 180, 3.8 / rText);

  // Outer radius profile rOuter(theta) with smooth cosine shoulders
  const bottomAngle = -Math.PI / 2;
  const outerRadiusAt = (theta: number): number => {
    const dist = Math.abs(shortestAngleDiff(theta, bottomAngle));
    if (dist <= tabHalfAngle) {
      return rOut + params.tabProtrusion;
    }
    if (dist < tabHalfAngle + shoulderAngle) {
      const t = 1 - (dist - tabHalfAngle) / shoulderAngle;
      return rOut + params.tabProtrusion * smoothstep(t);
    }
    return rOut;
  };

  // Top gap opening at +90 deg
  const gapHalfSin = Math.min(0.85, (params.topGap * 0.5) / rMid);
  const gapHalfAngle = Math.asin(gapHalfSin);
  const topAngle = Math.PI / 2;
  const thetaStart = topAngle + gapHalfAngle;
  const thetaEnd = topAngle + 2 * Math.PI - gapHalfAngle;

  // Continuous outer ring + curved wrap-around notch polygon
  const ringSegs = Math.min(360, Math.max(160, Math.round(params.outerDiameter * 4)));
  const ringPts: Vec2[] = [];
  for (let i = 0; i <= ringSegs; i++) {
    const a = thetaStart + ((thetaEnd - thetaStart) * i) / ringSegs;
    const ro = outerRadiusAt(a);
    ringPts.push([ro * Math.cos(a), ro * Math.sin(a)]);
  }
  for (let i = ringSegs; i >= 0; i--) {
    const a = thetaStart + ((thetaEnd - thetaStart) * i) / ringSegs;
    ringPts.push([rIn * Math.cos(a), rIn * Math.sin(a)]);
  }
  const ringBodyRaw = CrossSection.ofPolygons([ensureCCW(ringPts)], 'Positive');

  // Rounded caps at both sides of the top opening
  const capRadius = params.ringWall * 0.5;
  const cap1 = CrossSection.circle(capRadius, 18).translate([
    rMid * Math.cos(thetaStart),
    rMid * Math.sin(thetaStart),
  ]);
  const cap2 = CrossSection.circle(capRadius, 18).translate([
    rMid * Math.cos(thetaEnd),
    rMid * Math.sin(thetaEnd),
  ]);
  const ringCS = unionCrossSections([ringBodyRaw, cap1, cap2]);
  safeDelete(ringBodyRaw);
  safeDelete(cap1);
  safeDelete(cap2);

  let ringSolid = ringCS.extrude(params.ringHeight);
  safeDelete(ringCS);

  // --- Bottom Holder Braces (z = 0..braceHeight, 1.0 mm default) ---
  // Scaled proportionally from R_in based on the 1200 DPI red mini ring scan:
  //   Inner spring arm centerline apex = 0.31 * R_in (~3.80 mm from center -> ~6.1 mm open gap)
  //   Bottom arc center = (0, -1.217 * R_in), radius = 0.904 * R_in
  //   Top split arcs center = (0, +1.446 * R_in), radius = 1.150 * R_in
  if (params.braceHeight > 0.05 && params.braceWidth > 0.2) {
    const apexRatio = params.braceClearanceRatio;
    const botApex = Math.max(1.5, apexRatio * rIn);
    const topApex = Math.max(1.5, apexRatio * rIn);

    // Choose curvature radii so the arcs sweep cleanly to ~+-0.78 * R_in inside the wall
    const botCenterDist = rIn * (0.907 + apexRatio);
    const botRadius = botCenterDist - botApex;
    const topCenterDist = rIn * (1.136 + apexRatio);
    const topRadius = topCenterDist - topApex;

    // Bottom continuous arc (sweeps upward from -Y)
    const braceSegs = Math.min(90, Math.max(44, Math.round(params.outerDiameter * 1.1)));
    const splitSegs = Math.min(54, Math.max(26, Math.round(braceSegs * 0.6)));
    const botSweepHalf = Math.min(1.15, Math.asin(Math.min(0.95, (rIn * 0.92) / botRadius)));
    const botArc = buildArcRibbonCS(
      0,
      -botCenterDist,
      botRadius,
      params.braceWidth,
      Math.PI / 2 - botSweepHalf,
      Math.PI / 2 + botSweepHalf,
      braceSegs
    );

    // Top split arcs (left and right, separated by braceSplitGap at x = 0)
    const splitHalfX = Math.min(rIn * 0.45, params.braceSplitGap * 0.5 + params.braceWidth * 0.5);
    const topSplitAngle = Math.asin(Math.min(0.9, splitHalfX / topRadius));
    const topSweepMax = Math.min(1.05, Math.asin(Math.min(0.95, (rIn * 0.92) / topRadius)));

    const topRightArc = buildArcRibbonCS(
      0,
      topCenterDist,
      topRadius,
      params.braceWidth,
      -Math.PI / 2 + topSplitAngle,
      -Math.PI / 2 + topSweepMax,
      splitSegs
    );
    const topLeftArc = buildArcRibbonCS(
      0,
      topCenterDist,
      topRadius,
      params.braceWidth,
      -Math.PI / 2 - topSweepMax,
      -Math.PI / 2 - topSplitAngle,
      splitSegs
    );

    // Clip all inner braces to (rIn + ringWall * 0.55) so they embed solidly
    // inside the ring wall without ever poking out the exterior!
    const clipCircle = CrossSection.circle(rIn + params.ringWall * 0.55, 96);
    const rawBraces = unionCrossSections([botArc, topLeftArc, topRightArc]);
    const clippedBraces = rawBraces.intersect(clipCircle);
    safeDelete(botArc);
    safeDelete(topLeftArc);
    safeDelete(topRightArc);
    safeDelete(rawBraces);
    safeDelete(clipCircle);

    const bracesSolid = clippedBraces.extrude(params.braceHeight);
    safeDelete(clippedBraces);

    const merged = Manifold.union([ringSolid, bracesSolid]);
    safeDelete(ringSolid);
    safeDelete(bracesSolid);
    ringSolid = merged;
  }

  // --- Curved Wrap-Around Text ---
  const parts = [];
  let textSolid: ManifoldSolid | null = null;

  if (label.length > 0) {
    if (params.flushText) {
      const inlayDepth = Math.min(0.8, Math.max(0.4, params.ringHeight * 0.35));
      textSolid = buildCurvedTextManifold(
        font,
        label,
        rText,
        bottomAngle,
        effectiveFontSize,
        params.ringHeight - inlayDepth,
        inlayDepth,
        0.35
      );
      if (textSolid) {
        const carved = ringSolid.subtract(textSolid);
        safeDelete(ringSolid);
        ringSolid = carved;
      }
    } else if (params.textHeight > 0.05) {
      textSolid = buildCurvedTextManifold(
        font,
        label,
        rText,
        bottomAngle,
        effectiveFontSize,
        params.ringHeight,
        params.textHeight,
        0.35
      );
    }
  }

  const sizeTag = sizeLabel && sizeLabel !== 'medium'
    ? ` ${sizeLabel.charAt(0).toUpperCase()}${sizeLabel.slice(1)}`
    : '';
  const displayName = `Ring${sizeTag} ${label || 'Blank'}`;
  parts.push(solidToPart(ringSolid, `${displayName} - Body`, 1, 'body'));
  safeDelete(ringSolid);

  if (textSolid) {
    parts.push(solidToPart(textSolid, `${displayName} - Text`, 2, 'text'));
    safeDelete(textSolid);
  }

  return {
    id: `ring-${item.id}`,
    name: displayName,
    kind: 'ring',
    parts,
    bounds: mergeBounds(parts.map((p) => p.bounds)),
  };
}
