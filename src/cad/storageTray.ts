import type { ClipParams, GeneratedObject, GeneratedPart, RingParams } from '../types';
import {
  getManifold,
  type ManifoldSolid,
  mergeBounds,
  roundedRectCS,
  safeDelete,
  solidToPart,
  unionSolids,
} from './engine';

export interface StorageTrayDimensions {
  cols: number;
  rows: number;
  totalW: number;
  totalD: number;
  trayBodyH: number;
  totalH: number;
  lipH: number;
  footInset: number;
  footH: number;
  bevelH: number;
  outerWall: number;
  cornerR: number;
  clipSlotW: number;
  clipSlotL: number;
  clipH: number;
  ringSlotW: number;
  ringSlotD: number;
  ringH: number;
  cellW: number;
  cellD: number;
  colWall: number;
  rowWall: number;
  pairDiv: number;
  baseFloor: number;
}

export function computeStorageTrayDimensions(
  clipParams: ClipParams,
  ringParams: RingParams,
  cols = 5,
  rows = 2
): StorageTrayDimensions {
  const c = Math.max(1, Math.min(10, Math.round(cols)));
  const r = Math.max(1, Math.min(6, Math.round(rows)));

  const clipW = clipParams.clipWidth;
  const clipL = clipParams.frontLegLengthAuto
    ? 40.5
    : Math.max(40.5, clipParams.frontLegLength);
  const clipH = 2 * clipParams.legThickness + clipParams.clipGap;

  const clipSlotW = clipW + 1.2;
  const clipSlotL = clipL + 1.6;

  const ringOD = ringParams.outerDiameter;
  const ringTabSpan = ringOD + ringParams.tabProtrusion + 0.5;
  const ringH = ringParams.flushText
    ? ringParams.ringHeight
    : ringParams.ringHeight + ringParams.textHeight;

  const ringSlotW = ringOD + 1.6;
  const ringSlotD = ringTabSpan + 1.6;

  const cellW = Math.max(clipSlotW, ringSlotW);
  const pairDiv = 2.0;
  const cellD = clipSlotL + pairDiv + ringSlotD;

  const colWall = 2.2;
  const rowWall = 2.6;
  const outerWall = 3.4;

  const totalW = 2 * outerWall + c * cellW + (c - 1) * colWall;
  const totalD = 2 * outerWall + r * cellD + (r - 1) * rowWall;

  const footInset = 1.8;
  const footH = 2.4;
  const bevelH = 1.8;
  const baseFloor = 2.6;
  const headroom = 1.2;
  const trayBodyH = baseFloor + clipH + headroom;
  const lipH = 2.6;
  const totalH = trayBodyH + lipH;
  const cornerR = 4.0;

  return {
    cols: c,
    rows: r,
    totalW,
    totalD,
    trayBodyH,
    totalH,
    lipH,
    footInset,
    footH,
    bevelH,
    outerWall,
    cornerR,
    clipSlotW,
    clipSlotL,
    clipH,
    ringSlotW,
    ringSlotD,
    ringH,
    cellW,
    cellD,
    colWall,
    rowWall,
    pairDiv,
    baseFloor,
  };
}

/**
 * Builds the stepped, support-free 45° outer body shared by both Tray and Lid:
 *   z = 0 .. footH           : stepped-in flat bottom foot (totalW - 2*footInset)
 *   z = footH .. footH+bevelH: 45° flare out to full (totalW, totalD)
 *   z = footH+bevelH .. topZ : straight outer walls
 */
function buildSteppedOuterBody(
  d: StorageTrayDimensions,
  topZ: number
): ManifoldSolid {
  const { Manifold } = getManifold();
  const footW = d.totalW - 2 * d.footInset;
  const footD = d.totalD - 2 * d.footInset;
  const footR = Math.max(1.2, d.cornerR - d.footInset);

  const footCS = roundedRectCS(footW, footD, footR, 14);
  const footSolid = footCS.extrude(d.footH);
  const footTopSlice = footCS.extrude(0.02).translate([0, 0, d.footH - 0.02]);
  safeDelete(footCS);

  const fullCS = roundedRectCS(d.totalW, d.totalD, d.cornerR, 14);
  const flareZ = d.footH + d.bevelH;
  const fullBottomSlice = fullCS.extrude(0.02).translate([0, 0, flareZ]);
  const upperBody = fullCS
    .extrude(Math.max(0.5, topZ - flareZ))
    .translate([0, 0, flareZ]);
  safeDelete(fullCS);

  const flare = Manifold.hull([footTopSlice, fullBottomSlice]);
  safeDelete(footTopSlice);
  safeDelete(fullBottomSlice);

  const combined = unionSolids([footSolid, flare, upperBody]);
  safeDelete(footSolid);
  safeDelete(flare);
  safeDelete(upperBody);
  return combined;
}

/**
 * Builds a modular, stackable storage tray holding (cols × rows) paired sets
 * of 1 DM Screen Clip (lying flat, face-up) + 1 Mini Base Ring (on an elevated
 * easy-grab shelf with thumb scoops directly in front of its clip).
 *
 * 100% solid unbroken Layer 1, zero overhangs, zero supports, positive 45° stacking lip.
 */
export function generateStorageTray(
  clipParams: ClipParams,
  ringParams: RingParams,
  cols = 5,
  rows = 2,
  id = 'storage-tray-10x'
): GeneratedObject {
  const { Manifold } = getManifold();
  const d = computeStorageTrayDimensions(clipParams, ringParams, cols, rows);

  // 1. Stepped outer shell from z = 0 .. totalH
  let body = buildSteppedOuterBody(d, d.totalH);

  // 2. Top nesting recess (z = trayBodyH .. totalH) so the next tray's foot locks in cleanly
  //    Inner opening = totalW - 3.0 × totalD - 3.0 (0.30 mm clearance/side vs 3.6 mm foot inset!)
  const rimWall = 1.5;
  const recessW = d.totalW - 2 * rimWall;
  const recessD = d.totalD - 2 * rimWall;
  const recessR = Math.max(1.2, d.cornerR - rimWall);

  const recessCS = roundedRectCS(recessW, recessD, recessR, 14);
  const recessMain = recessCS
    .extrude(d.lipH + 0.4)
    .translate([0, 0, d.trayBodyH]);
  const recessNeck = recessCS
    .extrude(0.02)
    .translate([0, 0, d.totalH - 0.5]);
  safeDelete(recessCS);

  // Subtle 0.4 mm lead-in bevel at very top inner rim so stacked trays self-center smoothly
  const mouthCS = roundedRectCS(recessW + 0.8, recessD + 0.8, recessR + 0.3, 14);
  const mouthTop = mouthCS.extrude(0.4).translate([0, 0, d.totalH - 0.05]);
  safeDelete(mouthCS);
  const rimLeadIn = Manifold.hull([recessNeck, mouthTop]);
  safeDelete(recessNeck);
  safeDelete(mouthTop);

  const topRecess = Manifold.union([recessMain, rimLeadIn]);
  safeDelete(recessMain);
  safeDelete(rimLeadIn);

  const withRecess = body.subtract(topRecess);
  safeDelete(body);
  safeDelete(topRecess);
  body = withRecess;

  // 3. Carve (cols × rows) paired Clip + Ring compartments with ergonomic finger scoops
  const cuts: ManifoldSolid[] = [];
  const clipCutCS = roundedRectCS(d.clipSlotW, d.clipSlotL, 2.2, 12);
  const ringCutCS = roundedRectCS(d.ringSlotW, d.ringSlotD, 3.0, 12);

  // Elevated shelf for the ring so you can pluck it out with one fingertip
  const ringShelfZ = Math.max(d.baseFloor + 2.0, d.trayBodyH - d.ringH - 1.5);
  const fingerWellDepth = Math.min(3.4, ringShelfZ - d.baseFloor);
  const fingerWellCS = roundedRectCS(
    Math.min(13.0, d.ringSlotW * 0.46),
    Math.min(16.0, d.ringSlotD * 0.52),
    4.0,
    12
  );

  // Connecting thumb-scoop notch between Clip bay and Ring bay
  const scoopW = Math.min(13.0, d.clipSlotW - 4.0);
  const scoopL = d.pairDiv + 7.5;
  const scoopZ = Math.min(ringShelfZ, d.baseFloor + 5.5);
  const scoopCS = roundedRectCS(scoopW, scoopL, 3.0, 10);

  for (let r = 0; r < d.rows; r++) {
    // Row 0 at back (+Y), Row 1 at front (-Y)
    const rowTopY = d.totalD * 0.5 - d.outerWall - r * (d.cellD + d.rowWall);
    const clipCY = rowTopY - d.clipSlotL * 0.5;
    const ringCY = rowTopY - d.clipSlotL - d.pairDiv - d.ringSlotD * 0.5;
    const divCY = rowTopY - d.clipSlotL - d.pairDiv * 0.5;

    for (let c = 0; c < d.cols; c++) {
      const cellCX =
        -d.totalW * 0.5 + d.outerWall + c * (d.cellW + d.colWall) + d.cellW * 0.5;

      // Clip pocket: z = baseFloor .. trayBodyH + 0.5
      cuts.push(
        clipCutCS
          .extrude(d.trayBodyH - d.baseFloor + 0.8)
          .translate([cellCX, clipCY, d.baseFloor])
      );

      // Ring pocket: z = ringShelfZ .. trayBodyH + 0.5
      cuts.push(
        ringCutCS
          .extrude(d.trayBodyH - ringShelfZ + 0.8)
          .translate([cellCX, ringCY, ringShelfZ])
      );

      // Center finger-lift well inside the ring pocket shelf
      if (fingerWellDepth >= 1.2) {
        cuts.push(
          fingerWellCS
            .extrude(fingerWellDepth + 1.0)
            .translate([cellCX, ringCY, ringShelfZ - fingerWellDepth])
        );
      }

      // Connecting thumb scoop between clip bottom and ring back edge
      cuts.push(
        scoopCS
          .extrude(d.trayBodyH - scoopZ + 0.8)
          .translate([cellCX, divCY, scoopZ])
      );
    }
  }

  safeDelete(clipCutCS);
  safeDelete(ringCutCS);
  safeDelete(fingerWellCS);
  safeDelete(scoopCS);

  const allCuts = unionSolids(cuts);
  if (cuts.length > 1) cuts.forEach((s) => safeDelete(s));
  const carved = body.subtract(allCuts);
  safeDelete(body);
  safeDelete(allCuts);
  body = carved;

  const totalPairs = d.cols * d.rows;
  const parts: GeneratedPart[] = [
    solidToPart(body, `Storage Tray (${totalPairs}x Pairs)`, 1, 'body'),
  ];
  safeDelete(body);

  return {
    id,
    name: `DM Storage Tray (${totalPairs}x Pairs)`,
    kind: 'storage-tray',
    parts,
    bounds: mergeBounds(parts.map((p) => p.bounds)),
  };
}

/**
 * Builds the matching interlocking stackable lid for the storage tray.
 * Uses the exact same stepped foot so it drops snugly into the top of any tray
 * with 0.30 mm clearance per side, prints 100% flat with zero supports, and
 * includes subtle side finger-lift grooves for easy removal.
 */
export function generateStorageLid(
  clipParams: ClipParams,
  ringParams: RingParams,
  cols = 5,
  rows = 2,
  id = 'storage-lid-10x'
): GeneratedObject {
  const { Manifold } = getManifold();
  const d = computeStorageTrayDimensions(clipParams, ringParams, cols, rows);

  const lidTopH = 2.6;
  const lidTotalH = d.footH + d.bevelH + lidTopH; // 2.4 + 1.8 + 2.6 = 6.8 mm

  let body = buildSteppedOuterBody(d, lidTotalH);

  // Carve a lightweight hollow pocket on the underside (actually keep it top-recessed or
  // slight top decorative chamfer + side finger-lift notches; keeping underside solid at z=0
  // guarantees 100% flat support-free Layer 1!)
  // Add a clean 0.6 mm top perimeter bevel via intersection with a chamfered cap envelope
  const fullCS = roundedRectCS(d.totalW, d.totalD, d.cornerR, 14);
  const capLower = fullCS.extrude(lidTotalH - 0.8);
  const capNeck = fullCS.extrude(0.02).translate([0, 0, lidTotalH - 0.8]);
  safeDelete(fullCS);

  const topBevelCS = roundedRectCS(d.totalW - 1.4, d.totalD - 1.4, Math.max(1.2, d.cornerR - 0.7), 14);
  const capTop = topBevelCS.extrude(0.02).translate([0, 0, lidTotalH - 0.02]);
  safeDelete(topBevelCS);

  const topCap = Manifold.hull([capNeck, capTop]);
  safeDelete(capNeck);
  safeDelete(capTop);

  const envelope = Manifold.union([capLower, topCap]);
  safeDelete(capLower);
  safeDelete(topCap);

  const beveled = body.intersect(envelope);
  safeDelete(body);
  safeDelete(envelope);
  body = beveled;

  // Subtle left & right side finger-lift scallops on the upper edge (z = footH + bevelH .. lidTotalH)
  const gripLen = Math.min(36, d.totalD * 0.28);
  const gripCS = roundedRectCS(3.6, gripLen, 1.4, 10);
  const gripZ = d.footH + d.bevelH;
  const leftGrip = gripCS
    .extrude(lidTopH + 0.6)
    .translate([-d.totalW * 0.5, 0, gripZ]);
  const rightGrip = gripCS
    .extrude(lidTopH + 0.6)
    .translate([d.totalW * 0.5, 0, gripZ]);
  safeDelete(gripCS);

  const grips = Manifold.union([leftGrip, rightGrip]);
  safeDelete(leftGrip);
  safeDelete(rightGrip);

  const withGrips = body.subtract(grips);
  safeDelete(body);
  safeDelete(grips);
  body = withGrips;

  const totalPairs = d.cols * d.rows;
  const parts: GeneratedPart[] = [
    solidToPart(body, `Storage Lid (${totalPairs}x Pairs)`, 1, 'body'),
  ];
  safeDelete(body);

  return {
    id,
    name: `DM Storage Lid (${totalPairs}x Pairs)`,
    kind: 'storage-lid',
    parts,
    bounds: mergeBounds(parts.map((p) => p.bounds)),
  };
}
