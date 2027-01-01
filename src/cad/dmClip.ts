import type { ClipParams, GeneratedObject, GeneratedPart, IconId, TrackerItem } from '../types';
import {
  getManifold,
  type ManifoldSolid,
  asymmetricPlateCS,
  mergeBounds,
  roundedRectCS,
  safeDelete,
  solidToPart,
  unionCrossSections,
  unionSolids,
} from './engine';
import { buildIconManifold } from './icons';
import { type LoadedFont, buildFlatTextManifold } from './text';

interface PanelSpec {
  width: number;
  height: number;
  topR: number;
  botR: number;
  centerY: number;
  content: 'text' | 'icon';
  textRotated90?: boolean;
}

function resolveLayout(
  label: string,
  icon: IconId,
  params: ClipParams
): 'number-icon' | 'icon-name' {
  if (params.layoutMode !== 'auto') return params.layoutMode;
  if (icon === 'none') return 'number-icon';
  return label.trim().length <= 3 ? 'number-icon' : 'icon-name';
}

function computeFrontLegLength(
  label: string,
  icon: IconId,
  params: ClipParams
): number {
  if (!params.frontLegLengthAuto) {
    return Math.max(params.backLegLength + 6, params.frontLegLength);
  }
  const layout = resolveLayout(label, icon, params);
  if (layout === 'number-icon') {
    return 40.5;
  }
  // Named clip: scale smoothly from 46mm (4 chars) up to 62mm+ for long names (Louisa = 56mm!)
  const extraChars = Math.max(0, label.trim().length - 4);
  return Math.min(72, Math.max(48, 50 + extraChars * 3.0));
}

function buildPanelExtrusions(
  panel: PanelSpec,
  label: string,
  icon: IconId,
  params: ClipParams,
  font: LoadedFont,
  faceZ: number
): {
  pocketCut: ManifoldSolid;
  insetSolid: ManifoldSolid | null;
  detailSolid: ManifoldSolid | null;
} {
  const isThreeColor = params.colorMode === 'three-color';
  const recess = Math.max(0.2, Math.min(1.2, params.recessDepth));
  const insetLayerThickness = 0.6;
  const cutDepth = isThreeColor ? recess + insetLayerThickness : recess;

  const panelCS = asymmetricPlateCS(
    panel.width,
    panel.height,
    panel.topR,
    panel.botR,
    14
  );

  // Pocket cutout strictly from (faceZ - cutDepth) to faceZ
  const pocketCut = panelCS
    .extrude(cutDepth + 0.05)
    .translate([0, panel.centerY, faceZ - cutDepth]);

  // Separate solid colored inset floor in 3-color mode (non-overlapping Z band!)
  let insetSolid: ManifoldSolid | null = null;
  if (isThreeColor) {
    insetSolid = panelCS
      .extrude(insetLayerThickness)
      .translate([0, panel.centerY, faceZ - cutDepth]);
  }
  safeDelete(panelCS);

  // Detail (text or icon) sits cleanly on top of the floor (z = faceZ - recess .. faceZ + textProud)
  const detailZStart = faceZ - recess;
  const detailHeight = recess + Math.max(0, params.textProud);
  let detailSolid: ManifoldSolid | null = null;

  if (panel.content === 'icon' && icon !== 'none') {
    const iconSize = Math.min(panel.width, panel.height) * 0.72;
    const rawIcon = buildIconManifold(icon, iconSize, detailZStart, detailHeight);
    if (rawIcon) {
      detailSolid = rawIcon.translate([0, panel.centerY, 0]);
      safeDelete(rawIcon);
    }
  } else if (panel.content === 'text' && label.trim().length > 0) {
    const clean = label.trim();
    const usableW = panel.textRotated90
      ? panel.height - 3.6
      : panel.width - 2.8;
    const usableH = panel.textRotated90
      ? panel.width - 4.0
      : panel.height - 3.2;

    const targetCap = Math.min(
      panel.textRotated90 ? 6.2 : clean.length <= 2 ? 7.0 : 5.8,
      usableH * 0.72
    );
    const rawText = buildFlatTextManifold(
      font,
      clean,
      targetCap,
      usableW,
      detailZStart,
      detailHeight,
      panel.textRotated90 ? 90 : 0,
      0.3
    );
    if (rawText) {
      detailSolid = rawText.translate([0, panel.centerY, 0]);
      safeDelete(rawText);
    }
  }

  return { pocketCut, insetSolid, detailSolid };
}

function buildPlateSolids(
  width: number,
  length: number,
  thickness: number,
  topR: number,
  botR: number,
  panels: PanelSpec[],
  label: string,
  icon: IconId,
  params: ClipParams,
  font: LoadedFont,
  addBridgePocket: boolean,
  bridgePocketW: number,
  bridgePocketL: number,
  bridgePocketDepth: number
): {
  body: ManifoldSolid;
  inset: ManifoldSolid | null;
  detail: ManifoldSolid | null;
} {
  const plateCS = asymmetricPlateCS(width, length, topR, botR, 14);
  let body = plateCS.extrude(thickness);
  safeDelete(plateCS);

  // Optional underside mortise pocket for the snap/glue bridge spacer
  if (addBridgePocket) {
    const { Manifold } = getManifold();
    const pocketCenterY = length * 0.5 - params.bridgeInset - params.bridgeLength * 0.5;
    const straightDepth = Math.max(0.2, bridgePocketDepth - 0.35);

    const pocketCS = roundedRectCS(bridgePocketW, bridgePocketL, 0.8, 10);
    const upperPocket = pocketCS
      .extrude(straightDepth + 0.05)
      .translate([0, pocketCenterY, 0.35]);
    const neckSlice = pocketCS
      .extrude(0.02)
      .translate([0, pocketCenterY, 0.35]);
    safeDelete(pocketCS);

    // Subtle 0.35 mm 45° lead-in chamfer around the mouth at z=0 eliminates inward elephant's foot
    const mouthCS = roundedRectCS(bridgePocketW + 0.7, bridgePocketL + 0.7, 1.0, 10);
    const mouthSlice = mouthCS
      .extrude(0.05)
      .translate([0, pocketCenterY, -0.05]);
    safeDelete(mouthCS);

    const leadIn = Manifold.hull([mouthSlice, neckSlice]);
    safeDelete(mouthSlice);
    safeDelete(neckSlice);

    const pocketSolid = Manifold.union([leadIn, upperPocket]);
    safeDelete(leadIn);
    safeDelete(upperPocket);

    const carved = body.subtract(pocketSolid);
    safeDelete(body);
    safeDelete(pocketSolid);
    body = carved;
  }

  const insets: ManifoldSolid[] = [];
  const details: ManifoldSolid[] = [];

  for (const panel of panels) {
    const { pocketCut, insetSolid, detailSolid } = buildPanelExtrusions(
      panel,
      label,
      icon,
      params,
      font,
      thickness
    );
    const carved = body.subtract(pocketCut);
    safeDelete(body);
    safeDelete(pocketCut);
    body = carved;
    if (insetSolid) insets.push(insetSolid);
    if (detailSolid) details.push(detailSolid);
  }

  const inset = insets.length > 0 ? unionSolids(insets) : null;
  if (insets.length > 1) insets.forEach((s) => safeDelete(s));

  const detail = details.length > 0 ? unionSolids(details) : null;
  if (details.length > 1) details.forEach((s) => safeDelete(s));

  return { body, inset, detail };
}

function getFrontPanels(
  W: number,
  L: number,
  label: string,
  icon: IconId,
  params: ClipParams
): PanelSpec[] {
  const layout = resolveLayout(label, icon, params);
  const border = 2.4;
  const divider = 2.2;
  const innerW = W - 2 * border; // ~15.7mm
  const topY = L * 0.5 - border;

  // No icon selected: single sleek elongated panel for text
  if (icon === 'none') {
    const fullH = L - 2 * border;
    return [
      {
        width: innerW,
        height: fullH,
        topR: 2.2,
        botR: innerW * 0.49,
        centerY: 0,
        content: 'text',
        textRotated90: label.trim().length >= 4,
      },
    ];
  }

  if (layout === 'number-icon') {
    // Red numbered clip style: top square = number, bottom large pill/circle = big icon
    const topH = Math.min(13.0, Math.max(10.5, L * 0.28));
    const botH = L - 2 * border - topH - divider;
    return [
      {
        width: innerW,
        height: topH,
        topR: 2.1,
        botR: 2.1,
        centerY: topY - topH * 0.5,
        content: 'text',
        textRotated90: false,
      },
      {
        width: innerW,
        height: botH,
        topR: innerW * 0.49,
        botR: innerW * 0.49,
        centerY: topY - topH - divider - botH * 0.5,
        content: 'icon',
      },
    ];
  }

  // Blue Louisa named clip style: top square = icon, bottom long stadium = lengthwise name
  const topH = Math.min(12.0, Math.max(9.5, W * 0.52));
  const botH = L - 2 * border - topH - divider;
  return [
    {
      width: innerW - 1.2,
      height: topH,
      topR: 2.0,
      botR: 2.0,
      centerY: topY - topH * 0.5,
      content: 'icon',
    },
    {
      width: innerW,
      height: botH,
      topR: innerW * 0.49,
      botR: innerW * 0.49,
      centerY: topY - topH - divider - botH * 0.5,
      content: 'text',
      textRotated90: true,
    },
  ];
}

function getBackPanels(
  W: number,
  L: number,
  label: string,
  icon: IconId
): PanelSpec[] {
  const border = 2.4;
  const divider = 2.0;
  const innerW = W - 2 * border;
  const topY = L * 0.5 - border;

  if (icon === 'none') {
    const fullH = L - 2 * border;
    return [
      {
        width: innerW,
        height: fullH,
        topR: 2.1,
        botR: 2.1,
        centerY: 0,
        content: 'text',
        textRotated90: label.trim().length >= 5,
      },
    ];
  }

  // Both red and blue DM-side scans: top square = icon, bottom wide panel = text
  const topH = (L - 2 * border - divider) * 0.48;
  const botH = L - 2 * border - topH - divider;
  return [
    {
      width: innerW,
      height: topH,
      topR: 2.0,
      botR: 2.0,
      centerY: topY - topH * 0.5,
      content: 'icon',
    },
    {
      width: innerW,
      height: botH,
      topR: 2.0,
      botR: 2.0,
      centerY: topY - topH - divider - botH * 0.5,
      content: 'text',
      textRotated90: false,
    },
  ];
}

/**
 * Builds a symmetrical double-chamfered divider/spacer bridge block.
 * Both ends are identically beveled (0.6 mm Z × 0.55 mm XY inset, ~42.5° overhang)
 * so the block prints cleanly with zero bottom elephant's-foot edge and inserts
 * effortlessly from either side into Front & Back clip pockets.
 */
export function generateClipBridge(
  params: ClipParams,
  id: string,
  displayName: string
): GeneratedObject {
  const { Manifold } = getManifold();
  const W = params.clipWidth;
  const G = params.clipGap;
  const engagement = 1.1; // leaves 0.1 mm glue/bottom clearance per side in 1.2 mm pocket
  const pocketW = Math.min(W - 6.0, 11.0);
  const pocketL = Math.max(5.0, params.bridgeLength);

  const tol = Math.max(0.0, params.fitTolerance);
  const bridgeW = Math.max(4.0, pocketW - 2 * tol);
  const bridgeL = Math.max(4.0, pocketL - 2 * tol);
  const bridgeSpan = G + 2 * engagement; // 6.4 + 2.2 = 8.6 mm default

  const chamferZ = Math.min(0.6, bridgeSpan * 0.15);
  const chamferInset = 0.55;
  const endW = Math.max(2.0, bridgeW - 2 * chamferInset);
  const endL = Math.max(2.0, bridgeL - 2 * chamferInset);

  const endCS = roundedRectCS(endW, endL, 0.25, 10);
  const botSlice = endCS.extrude(0.02);
  const topSlice = endCS.extrude(0.02).translate([0, 0, bridgeSpan - 0.02]);
  safeDelete(endCS);

  const midCS = roundedRectCS(bridgeW, bridgeL, 0.7, 10);
  const midSolid = midCS
    .extrude(Math.max(0.4, bridgeSpan - 2 * chamferZ))
    .translate([0, 0, chamferZ]);
  safeDelete(midCS);

  const bridgeSolid = Manifold.hull([botSlice, midSolid, topSlice]);
  safeDelete(botSlice);
  safeDelete(midSolid);
  safeDelete(topSlice);

  const bridgeParts: GeneratedPart[] = [
    solidToPart(bridgeSolid, `${displayName} - Bridge`, 1, 'bridge'),
  ];
  safeDelete(bridgeSolid);

  return {
    id,
    name: `${displayName} Bridge`,
    kind: 'clip-bridge',
    parts: bridgeParts,
    bounds: mergeBounds(bridgeParts.map((p) => p.bounds)),
  };
}

/**
 * Builds a single-color multi-slot DM screen clip gluing jig.
 * Clips rest on their side (20.5 mm edge vertical, open front lets any
 * front leg length 40.5–72 mm extend freely) with:
 *   - Symmetric bays sized to assembled thickness + 0.15 mm clearance/side
 *   - Chamfered divider walls & flush backstop wall
 *   - Center gap-lock tongues positioned past the bridge pocket
 *   - Anti-glue through-slots directly beneath the bridge glue zone
 */
export function generateClipGluingJig(
  params: ClipParams,
  slots = 10,
  id = 'clip-gluing-jig-10x'
): GeneratedObject {
  const { Manifold } = getManifold();
  const nSlots = Math.max(1, Math.min(20, Math.round(slots)));
  const T = params.legThickness;
  const G = params.clipGap;
  const textProud = Math.max(0, params.textProud);
  const assembledThick = 2 * T + G;
  const sideClearance = 0.15 + textProud;
  const slotW = assembledThick + 2 * sideClearance;

  const baseH = 3.0;
  const wallH = 12.0;
  const totalH = baseH + wallH;
  const chamfer = 0.6;

  const endWall = 3.6;
  const divWall = 3.0;
  const backWall = 4.0;
  const bayDepth = Math.max(
    28.0,
    params.backLegLength + 5.0,
    params.bridgeInset + params.bridgeLength + 9.0
  );

  const totalW = 2 * endWall + nSlots * slotW + (nSlots - 1) * divWall;
  const totalD = backWall + bayDepth;
  const yBack = -totalD * 0.5;
  const yTop = yBack + backWall;
  const yFront = totalD * 0.5;

  const buildBox = (
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number
  ): ManifoldSolid => {
    const w = maxX - minX;
    const d = maxY - minY;
    const h = maxZ - minZ;
    return Manifold.cube([w, d, h], false).translate([minX, minY, minZ]);
  };

  // 1. Base plate (2.0 mm rounded outer corners)
  const outerCS = roundedRectCS(totalW, totalD, 2.0, 12);
  const basePlate = outerCS.extrude(baseH);
  const outerEnvelope = outerCS.extrude(totalH + 0.5).translate([0, 0, -0.25]);
  safeDelete(outerCS);

  const frameSolids: ManifoldSolid[] = [basePlate];

  // 2. Backstop wall (flush top-edge register) with 0.6 mm top inner chamfer along yTop
  {
    const lower = buildBox(-totalW * 0.5, totalW * 0.5, yBack, yTop, baseH - 0.5, totalH - chamfer);
    const upper = buildBox(
      -totalW * 0.5,
      totalW * 0.5,
      yBack,
      yTop - chamfer,
      totalH - 0.02,
      totalH
    );
    const backWallSolid = Manifold.hull([lower, upper]);
    safeDelete(lower);
    safeDelete(upper);
    frameSolids.push(backWallSolid);
  }

  // 3. Left and right end walls with 0.6 mm top inner chamfer on bay-facing edge (+front edge)
  const wallY0 = yTop - 0.5;
  {
    const x0 = -totalW * 0.5;
    const x1 = x0 + endWall;
    const lower = buildBox(x0, x1, wallY0, yFront, baseH - 0.5, totalH - chamfer);
    const upper = buildBox(x0, x1 - chamfer, wallY0, yFront - chamfer, totalH - 0.02, totalH);
    const leftWall = Manifold.hull([lower, upper]);
    safeDelete(lower);
    safeDelete(upper);
    frameSolids.push(leftWall);
  }
  {
    const x1 = totalW * 0.5;
    const x0 = x1 - endWall;
    const lower = buildBox(x0, x1, wallY0, yFront, baseH - 0.5, totalH - chamfer);
    const upper = buildBox(x0 + chamfer, x1, wallY0, yFront - chamfer, totalH - 0.02, totalH);
    const rightWall = Manifold.hull([lower, upper]);
    safeDelete(lower);
    safeDelete(upper);
    frameSolids.push(rightWall);
  }

  // 4. Internal divider walls with 0.6 mm top chamfer on both bay-facing edges & front edge
  for (let i = 1; i < nSlots; i++) {
    const x0 = -totalW * 0.5 + endWall + i * slotW + (i - 1) * divWall;
    const x1 = x0 + divWall;
    const lower = buildBox(x0, x1, wallY0, yFront, baseH - 0.5, totalH - chamfer);
    const upper = buildBox(
      x0 + chamfer,
      x1 - chamfer,
      wallY0,
      yFront - chamfer,
      totalH - 0.02,
      totalH
    );
    const divSolid = Manifold.hull([lower, upper]);
    safeDelete(lower);
    safeDelete(upper);
    frameSolids.push(divSolid);
  }

  const rawFrame = unionSolids(frameSolids);
  if (frameSolids.length > 1) frameSolids.forEach((s) => safeDelete(s));

  // Intersect assembled frame with outer rounded envelope for clean continuous 2 mm corner fillets
  let body = rawFrame.intersect(outerEnvelope);
  safeDelete(rawFrame);
  safeDelete(outerEnvelope);

  // 5. Center gap-lock tongues positioned past the bridge pocket
  const tongueY0 = yTop + params.bridgeInset + params.bridgeLength + 1.6;
  const tongueY1 = yTop + Math.min(bayDepth - 2.0, params.backLegLength - 0.5);
  const tongueLen = tongueY1 - tongueY0;
  const tongueW = Math.max(2.0, G - 0.45);
  const tongueTaperZ = 1.2;

  if (tongueLen >= 4.0) {
    const tongueCY = (tongueY0 + tongueY1) * 0.5;
    const capInset = Math.min(0.7, tongueW * 0.18, tongueLen * 0.18);
    const tBaseCS = roundedRectCS(tongueW, tongueLen, Math.min(0.8, tongueW * 0.25), 10);
    const tTopCS = roundedRectCS(
      Math.max(1.2, tongueW - 2 * capInset),
      Math.max(1.6, tongueLen - 2 * capInset),
      0.4,
      10
    );

    const tongues: ManifoldSolid[] = [];
    for (let k = 0; k < nSlots; k++) {
      const bayCX = -totalW * 0.5 + endWall + k * (slotW + divWall) + slotW * 0.5;
      const lower = tBaseCS
        .extrude(totalH - tongueTaperZ - (baseH - 0.5))
        .translate([bayCX, tongueCY, baseH - 0.5]);
      const upper = tTopCS
        .extrude(0.02)
        .translate([bayCX, tongueCY, totalH - 0.02]);
      const tongue = Manifold.hull([lower, upper]);
      safeDelete(lower);
      safeDelete(upper);
      tongues.push(tongue);
    }
    safeDelete(tBaseCS);
    safeDelete(tTopCS);

    const allTongues = unionSolids(tongues);
    if (tongues.length > 1) tongues.forEach((s) => safeDelete(s));
    const withTongues = body.add(allTongues);
    safeDelete(body);
    safeDelete(allTongues);
    body = withTongues;
  }

  // 6. Anti-glue-bonding recessed drip wells directly beneath each bridge glue zone
  //    Leaves a 0.8 mm (4-layer) solid unbroken bottom floor for rock-solid Layer 1 adhesion
  //    while keeping the bridge seam 2.2 mm above the trough and catching drips off the desk.
  const glueY0 = yTop + params.bridgeInset - 0.8;
  const glueY1 = yTop + params.bridgeInset + params.bridgeLength + 0.8;
  const glueLen = glueY1 - glueY0;
  const glueW = Math.min(G + 2.4, Math.max(3.0, slotW - 5.2));
  const bottomFloor = 0.8;

  if (glueLen >= 3.0) {
    const glueCY = (glueY0 + glueY1) * 0.5;
    const slotCS = roundedRectCS(glueW, glueLen, Math.min(1.2, glueW * 0.3), 10);
    const cuts: ManifoldSolid[] = [];
    for (let k = 0; k < nSlots; k++) {
      const bayCX = -totalW * 0.5 + endWall + k * (slotW + divWall) + slotW * 0.5;
      cuts.push(
        slotCS
          .extrude(baseH - bottomFloor + 0.5)
          .translate([bayCX, glueCY, bottomFloor])
      );
    }
    safeDelete(slotCS);

    const allCuts = unionSolids(cuts);
    if (cuts.length > 1) cuts.forEach((s) => safeDelete(s));
    const slotted = body.subtract(allCuts);
    safeDelete(body);
    safeDelete(allCuts);
    body = slotted;
  }

  const label = `Gluing Jig (${nSlots}x)`;
  const parts: GeneratedPart[] = [solidToPart(body, label, 1, 'body')];
  safeDelete(body);

  return {
    id,
    name: `DM Clip Gluing Jig (${nSlots}x)`,
    kind: 'clip-jig',
    parts,
    bounds: mergeBounds(parts.map((p) => p.bounds)),
  };
}

/**
 * Generates DM screen initiative clip as EITHER:
 *   - 'two-part-flat': 3 flat-lying parts (Front Plate, Back Plate, Spacer Bridge)
 *                      -> textured PEI on both sides, minimal AMS swaps, zero supports!
 *   - 'one-piece-side': Single-piece U-clip lying on its side (zero assembly).
 */
export function generateDmClip(
  item: TrackerItem,
  params: ClipParams,
  font: LoadedFont
): GeneratedObject[] {
  const label = item.label.trim();
  const displayName = `Clip ${label || 'Blank'}`;
  const W = params.clipWidth;
  const T = params.legThickness;
  const G = params.clipGap;
  const L_front = computeFrontLegLength(label, item.icon, params);
  const L_back = params.backLegLength;
  const topR = params.cornerRadius;

  const frontPanels = getFrontPanels(W, L_front, label, item.icon, params);
  const backPanels = getBackPanels(W, L_back, label, item.icon);

  const isThreeColor = params.colorMode === 'three-color';

  if (params.printStyle === 'two-part-flat') {
    const pocketDepth = 1.2;
    const engagement = 1.1; // leaves 0.1mm glue/bottom clearance per side
    const pocketW = Math.min(W - 6.0, 11.0);
    const pocketL = Math.max(5.0, params.bridgeLength);

    // 1. Front Plate (Player side)
    const front = buildPlateSolids(
      W,
      L_front,
      T,
      topR,
      W * 0.495,
      frontPanels,
      label,
      item.icon,
      params,
      font,
      true,
      pocketW,
      pocketL,
      pocketDepth
    );
    const frontParts: GeneratedPart[] = [
      solidToPart(front.body, `${displayName} Front - Frame`, 1, 'body'),
    ];
    safeDelete(front.body);
    if (front.inset && isThreeColor) {
      frontParts.push(
        solidToPart(front.inset, `${displayName} Front - Inset`, 3, 'inset')
      );
      safeDelete(front.inset);
    }
    if (front.detail) {
      frontParts.push(
        solidToPart(front.detail, `${displayName} Front - Text/Icon`, 2, 'text')
      );
      safeDelete(front.detail);
    }

    // 2. Back Plate (DM side)
    const back = buildPlateSolids(
      W,
      L_back,
      T,
      topR,
      topR,
      backPanels,
      label,
      item.icon,
      params,
      font,
      true,
      pocketW,
      pocketL,
      pocketDepth
    );
    const backParts: GeneratedPart[] = [
      solidToPart(back.body, `${displayName} Back - Frame`, 1, 'body'),
    ];
    safeDelete(back.body);
    if (back.inset && isThreeColor) {
      backParts.push(
        solidToPart(back.inset, `${displayName} Back - Inset`, 3, 'inset')
      );
      safeDelete(back.inset);
    }
    if (back.detail) {
      backParts.push(
        solidToPart(back.detail, `${displayName} Back - Text/Icon`, 2, 'text')
      );
      safeDelete(back.detail);
    }

    // 3. Symmetrical double-chamfered Spacer Bridge Block (locks exact clipGap=6.4mm between plates)
    const bridgeObj = generateClipBridge(params, `clip-bridge-${item.id}`, displayName);
    bridgeObj.previewOffset = [
      0,
      L_front * 0.5 - params.bridgeInset - params.bridgeLength * 0.5,
      T - engagement,
    ];

    return [
      {
        id: `clip-front-${item.id}`,
        name: `${displayName} Front`,
        kind: 'clip-front',
        parts: frontParts,
        bounds: mergeBounds(frontParts.map((p) => p.bounds)),
        previewOffset: [0, 0, T + G], // Front face up on top in assembled view
      },
      {
        id: `clip-back-${item.id}`,
        name: `${displayName} Back`,
        kind: 'clip-back',
        parts: backParts,
        bounds: mergeBounds(backParts.map((p) => p.bounds)),
        previewOffset: [0, (L_front - L_back) * 0.5, 0], // Aligned at top edge
      },
      bridgeObj,
    ];
  }

  // --- Mode 2: Single-piece U-clip (prints on its side, zero assembly) ---
  const { CrossSection, Manifold } = getManifold();

  const front = buildPlateSolids(
    W,
    L_front,
    T,
    topR,
    W * 0.495,
    frontPanels,
    label,
    item.icon,
    params,
    font,
    false,
    0,
    0,
    0
  );
  const back = buildPlateSolids(
    W,
    L_back,
    T,
    topR,
    topR,
    backPanels,
    label,
    item.icon,
    params,
    font,
    false,
    0,
    0,
    0
  );

  // Align both plates at the top edge (+L_front/2), facing outward in +-Z:
  //   Back plate outer face at z = 0 (rotated 180 deg around Y)
  //   Gap spans z = T .. T + G
  //   Front plate outer face at z = 2*T + G
  const frontShiftY = 0;
  const frontShiftZ = T + G;
  const backShiftY = (L_front - L_back) * 0.5;
  const backShiftZ = T;

  const transformFront = (s: ManifoldSolid) => s.translate([0, frontShiftY, frontShiftZ]);
  const transformBack = (s: ManifoldSolid) =>
    s.rotate([0, 180, 0]).translate([0, backShiftY, backShiftZ]);

  const frontBody = transformFront(front.body);
  const backBody = transformBack(back.body);
  safeDelete(front.body);
  safeDelete(back.body);

  // Structural bridge connecting the two legs inside the gap
  const bridgeCS = roundedRectCS(W - 2.4, params.bridgeLength, 1.0, 12);
  const bridgeCenterY = L_front * 0.5 - params.bridgeInset - params.bridgeLength * 0.5;
  // Embed 0.4mm into each leg for bulletproof union
  const bridgeSolid = bridgeCS
    .extrude(G + 0.8)
    .translate([0, bridgeCenterY, T - 0.4]);
  safeDelete(bridgeCS);

  const combinedBodyUp = unionSolids([frontBody, backBody, bridgeSolid]);
  safeDelete(frontBody);
  safeDelete(backBody);
  safeDelete(bridgeSolid);

  // Rotate so the clip lies flat on its side (X becomes Z, resting cleanly at z = 0!)
  const layOnSide = (s: ManifoldSolid) =>
    s.rotate([0, 90, 0]).translate([-(0), 0, W * 0.5]);

  const bodyFlat = layOnSide(combinedBodyUp);
  safeDelete(combinedBodyUp);

  const parts: GeneratedPart[] = [
    solidToPart(bodyFlat, `${displayName} - Frame`, 1, 'body'),
  ];
  safeDelete(bodyFlat);

  // Insets (3-color mode)
  const insetSolids: ManifoldSolid[] = [];
  if (front.inset) {
    const f = transformFront(front.inset);
    safeDelete(front.inset);
    if (isThreeColor) {
      insetSolids.push(layOnSide(f));
    }
    safeDelete(f);
  }
  if (back.inset) {
    const b = transformBack(back.inset);
    safeDelete(back.inset);
    if (isThreeColor) {
      insetSolids.push(layOnSide(b));
    }
    safeDelete(b);
  }
  if (insetSolids.length > 0) {
    const u = unionSolids(insetSolids);
    if (insetSolids.length > 1) insetSolids.forEach((s) => safeDelete(s));
    parts.push(solidToPart(u, `${displayName} - Inset`, 3, 'inset'));
    safeDelete(u);
  }

  // Details (Text + Icon)
  const detailSolids: ManifoldSolid[] = [];
  if (front.detail) {
    const f = transformFront(front.detail);
    safeDelete(front.detail);
    detailSolids.push(layOnSide(f));
    safeDelete(f);
  }
  if (back.detail) {
    const b = transformBack(back.detail);
    safeDelete(back.detail);
    detailSolids.push(layOnSide(b));
    safeDelete(b);
  }
  if (detailSolids.length > 0) {
    const u = unionSolids(detailSolids);
    if (detailSolids.length > 1) detailSolids.forEach((s) => safeDelete(s));
    parts.push(solidToPart(u, `${displayName} - Text/Icon`, 2, 'text'));
    safeDelete(u);
  }

  // Suppress unused import warning
  void CrossSection;
  void Manifold;
  void unionCrossSections;

  return [
    {
      id: `clip-onepiece-${item.id}`,
      name: displayName,
      kind: 'clip-onepiece',
      parts,
      bounds: mergeBounds(parts.map((p) => p.bounds)),
    },
  ];
}
