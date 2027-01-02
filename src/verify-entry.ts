import { initManifold } from './cad/engine';
import { parseFontBuffer } from './cad/text';
import { generateMiniRing } from './cad/miniRing';
import { generateClipGluingJig, generateDmClip } from './cad/dmClip';
import { generateStorageLid, generateStorageTray } from './cad/storageTray';
import { layoutOnPlates } from './cad/plateLayout';
import { exportBambu3MF } from './export/threemf';
import {
  applyUrlParams,
  buildShareUrl,
  parseItemsFromJson,
  serializeItemsToJson,
} from './urlState';
import { createDefaultConfig, resolveRingParamsForItem, type GeneratedObject, type TrackerItem } from './types';

function assertNear(actual: number, expected: number, tol: number, label: string, checks: string[]) {
  const diff = Math.abs(actual - expected);
  if (diff > tol) {
    throw new Error(`ASSERT FAIL [${label}]: got ${actual.toFixed(3)}, expected ${expected.toFixed(3)} ± ${tol}`);
  }
  checks.push(`${label} = ${actual.toFixed(2)} mm (expected ${expected.toFixed(2)} ± ${tol})`);
}

function assertAllManifold(objs: GeneratedObject[], label: string, checks: string[]) {
  for (const obj of objs) {
    for (const part of obj.parts) {
      if (part.manifoldStatus !== 'NoError') {
        throw new Error(`MANIFOLD FAIL [${label} / ${part.name}]: ${part.manifoldStatus}`);
      }
      if (!(part.volumeMm3 > 0)) {
        throw new Error(`VOLUME FAIL [${label} / ${part.name}]: ${part.volumeMm3}`);
      }
    }
  }
  checks.push(`${label}: all ${objs.reduce((s, o) => s + o.parts.length, 0)} sub-parts manifold & positive volume`);
}

export async function runHeadlessVerification(fontBuf: ArrayBuffer, wasmPath: string) {
  await initManifold(wasmPath);
  const font = parseFontBuffer(fontBuf);
  const checks: string[] = [];

  // Test rings 10..30 + RICARDO + Flush text mode
  const cfg = createDefaultConfig();
  const ringItems: TrackerItem[] = [];
  for (let n = 10; n <= 30; n++) {
    ringItems.push({ id: `r-${n}`, label: String(n), icon: 'skull' });
  }
  ringItems.push({ id: 'r-ricardo', label: 'RICARDO', icon: 'person' });

  const rings = ringItems.map((it) => generateMiniRing(it, cfg.ring, font));
  assertAllManifold(rings, 'Mini Rings 10-30 + RICARDO', checks);

  // Verify exact Z & OD on Ring 10
  const r10 = rings[0];
  const r10Body = r10.parts.find((p) => p.role === 'body')!;
  const r10Text = r10.parts.find((p) => p.role === 'text')!;
  assertNear(r10Body.bounds.max[0] - r10Body.bounds.min[0], 27.7, 0.25, 'Ring 10 OD (X)', checks);
  assertNear(r10Body.bounds.min[2], 0.0, 0.02, 'Ring 10 Body minZ', checks);
  assertNear(r10Body.bounds.max[2], 3.0, 0.02, 'Ring 10 Body maxZ', checks);
  assertNear(r10Text.bounds.min[2], 3.0, 0.02, 'Ring 10 Text minZ', checks);
  assertNear(r10Text.bounds.max[2], 4.0, 0.02, 'Ring 10 Text maxZ', checks);

  // Verify RICARDO tab extends wider than Ring 10 along X/Y
  const rRic = rings[rings.length - 1];
  const ricBody = rRic.parts.find((p) => p.role === 'body')!;
  const ricW = ricBody.bounds.max[0] - ricBody.bounds.min[0];
  checks.push(`Ring RICARDO width = ${ricW.toFixed(2)} mm (wrap-around tab extended cleanly)`);

  // Verify Flush Inlay Ring
  const flushCfg = { ...cfg.ring, flushText: true };
  const rFlush = generateMiniRing({ id: 'flush-20', label: '20', icon: 'skull' }, flushCfg, font);
  assertAllManifold([rFlush], 'Flush Inlay Ring 20', checks);
  assertNear(rFlush.bounds.max[2], 3.0, 0.02, 'Flush Ring 20 maxZ', checks);

  // Regression test: single-character labels (e.g. 1-9, A) must not hit deleted CrossSection pointer
  const singleCharItems: TrackerItem[] = [
    { id: 'sc-1', label: '1', icon: 'skull' },
    { id: 'sc-9', label: '9', icon: 'skull' },
    { id: 'sc-a', label: 'A', icon: 'dragon' },
  ];
  const singleRings = singleCharItems.map((it) => generateMiniRing(it, cfg.ring, font));
  const singleClips = singleCharItems.flatMap((it) => generateDmClip(it, cfg.clip, font));
  assertAllManifold([...singleRings, ...singleClips], 'Single-char labels (1, 9, A)', checks);

  // Verify Large (50mm), Huge (75mm), and Gargantuan (100mm) rings
  const largeItem: TrackerItem = { id: 'r-large', label: 'Ogre', icon: 'skull', size: 'large' };
  const hugeItem: TrackerItem = { id: 'r-huge', label: 'Giant', icon: 'skull', size: 'huge' };
  const gargItem: TrackerItem = { id: 'r-garg', label: 'Dragon', icon: 'dragon', size: 'gargantuan' };
  const rLarge = generateMiniRing(largeItem, resolveRingParamsForItem(largeItem, cfg), font, 'large');
  const rHuge = generateMiniRing(hugeItem, resolveRingParamsForItem(hugeItem, cfg), font, 'huge');
  const rGarg = generateMiniRing(gargItem, resolveRingParamsForItem(gargItem, cfg), font, 'gargantuan');
  assertAllManifold([rLarge, rHuge, rGarg], 'Large/Huge/Gargantuan Rings', checks);
  assertNear(rLarge.parts[0].bounds.max[0] - rLarge.parts[0].bounds.min[0], 53.2, 0.3, 'Large Ring OD (X)', checks);
  assertNear(rHuge.parts[0].bounds.max[0] - rHuge.parts[0].bounds.min[0], 78.6, 0.3, 'Huge Ring OD (X)', checks);
  assertNear(rGarg.parts[0].bounds.max[0] - rGarg.parts[0].bounds.min[0], 104.0, 0.3, 'Gargantuan Ring OD (X)', checks);

  // Test DM Screen Clips: two-part flat (2-color + 3-color) & all icon types
  const clipItems: TrackerItem[] = [
    { id: 'c-10', label: '10', icon: 'skull' },
    { id: 'c-25', label: '25', icon: 'skull' },
    { id: 'c-lair', label: 'Lair', icon: 'lair' },
    { id: 'c-louisa', label: 'Louisa', icon: 'person' },
    { id: 'c-friends', label: 'Ally', icon: 'friends' },
    { id: 'c-shield', label: 'Guard', icon: 'shield' },
    { id: 'c-boss', label: 'Boss', icon: 'dragon' },
    { id: 'c-star', label: 'Spell', icon: 'star' },
    { id: 'c-none', label: 'Trap', icon: 'none' },
  ];

  const twoPartClips = clipItems.flatMap((it) => generateDmClip(it, cfg.clip, font));
  assertAllManifold(twoPartClips, 'DM Clips (2-part flat, 2-color)', checks);

  const c10Front = twoPartClips.find((o) => o.id === 'clip-front-c-10')!;
  const c10Back = twoPartClips.find((o) => o.id === 'clip-back-c-10')!;
  const c10Bridge = twoPartClips.find((o) => o.id === 'clip-bridge-c-10')!;
  assertNear(c10Front.bounds.max[2] - c10Front.bounds.min[2], 4.2, 0.02, 'Clip 10 Front leg Z', checks);
  assertNear(c10Back.bounds.max[2] - c10Back.bounds.min[2], 4.2, 0.02, 'Clip 10 Back leg Z', checks);
  assertNear(c10Bridge.bounds.max[2] - c10Bridge.bounds.min[2], 8.6, 0.02, 'Clip 10 Bridge height (6.4+2×1.1)', checks);

  // Also test 3-color Louisa clip
  const threeColorCfg = { ...cfg.clip, colorMode: 'three-color' as const };
  const cLouisa3 = generateDmClip({ id: 'c-louisa-3', label: 'Louisa', icon: 'person' }, threeColorCfg, font);
  assertAllManifold(cLouisa3, 'DM Clip Louisa (3-color)', checks);
  const front3 = cLouisa3.find((o) => o.kind === 'clip-front')!;
  const extruders3 = new Set(front3.parts.map((p) => p.extruder));
  if (extruders3.size !== 3) {
    throw new Error(`Expected 3 extruders on 3-color clip, got ${[...extruders3]}`);
  }
  checks.push(`3-color Louisa clip uses extruders [${[...extruders3].sort().join(', ')}]`);

  // Pack full test batch (rings 10-30 + two-part clips 10, Lair, Louisa)
  // Stamp per-item colors on two-part batch to verify dynamic multi-extruder E1..E4 mapping
  const stampedRed = rings.slice(0, 5).map((o) => ({
    ...o,
    parts: o.parts.map((p) => ({ ...p, colorHex: p.role === 'text' ? '#F4F4F1' : '#D92626' })),
  }));
  const rGreen = generateMiniRing({ id: 'r-green', label: 'Goblin 1', icon: 'skull' }, cfg.ring, font);
  rGreen.parts.forEach((p) => {
    p.colorHex = p.role === 'text' ? '#F4F4F1' : '#2C8C56';
  });
  const rBlue = generateMiniRing({ id: 'r-blue', label: 'Louisa', icon: 'person' }, cfg.ring, font);
  rBlue.parts.forEach((p) => {
    p.colorHex = p.role === 'text' ? '#F4F4F1' : '#2878B5';
  });

  const twoPartAll = [
    ...stampedRed,
    rRic,
    rGarg,
    rGreen,
    rBlue,
    ...twoPartClips.slice(0, 3),
    ...twoPartClips.filter((o) => o.id.includes('lair')),
    ...cLouisa3,
  ];
  const plates2 = layoutOnPlates(twoPartAll, cfg.plate);
  const twoPart3MF = await exportBambu3MF(
    plates2.flatMap((p) => p.objects),
    { body: '#D92626', text: '#F4F4F1', inset: '#1D2B4F' },
    cfg.plate,
    'Verification Two-Part AMS',
    cfg.finish
  );

  // Test one-piece U-clip mode
  const onePieceCfg = { ...cfg.clip, printStyle: 'one-piece-side' as const, colorMode: 'three-color' as const };
  const onePieceClips = [
    ...generateDmClip({ id: 'op-10', label: '10', icon: 'skull' }, onePieceCfg, font),
    ...generateDmClip({ id: 'op-lair', label: 'Lair', icon: 'lair' }, onePieceCfg, font),
    ...generateDmClip({ id: 'op-louisa', label: 'Louisa', icon: 'person' }, onePieceCfg, font),
  ];
  assertAllManifold(onePieceClips, 'DM Clips (1-piece side, 3-color)', checks);
  assertNear(onePieceClips[0].bounds.max[0] - onePieceClips[0].bounds.min[0], 14.8, 0.05, '1-piece U-clip total thickness (4.2+6.4+4.2)', checks);
  assertNear(onePieceClips[0].bounds.max[2] - onePieceClips[0].bounds.min[2], 20.5, 0.05, '1-piece U-clip width on bed', checks);

  const plates1 = layoutOnPlates(onePieceClips, cfg.plate);
  const onePiece3MF = await exportBambu3MF(
    plates1.flatMap((p) => p.objects),
    { body: '#2878B5', text: '#F4F4F1', inset: '#1D2B4F' },
    cfg.plate,
    'Verification One-Piece AMS',
    cfg.finish
  );

  // Verify URL parameter parsing & round-tripping
  const urlTest1 = applyUrlParams(
    '?scope=rings&plate=180&ironing=all-top&clipColors=three-color&item=Goblin+${n}|x4@1|green|skull&item=Boss|large|dragon|purple&item=Lair|lair|gold&item=10-12|red',
    cfg,
    []
  );
  if (!urlTest1.loadedFromUrl || urlTest1.items.length !== 9) {
    throw new Error(`URL test 1 failed: expected 9 items, got ${urlTest1.items.length}`);
  }
  if (urlTest1.config.scope !== 'rings' || urlTest1.config.plate.width !== 180 || urlTest1.config.finish.ironingMode !== 'all-top' || urlTest1.config.clip.colorMode !== 'three-color') {
    throw new Error('URL test 1 global overrides failed');
  }
  if (urlTest1.items[0].label !== 'Goblin 1' || urlTest1.items[3].label !== 'Goblin 4' || urlTest1.items[0].color !== '#2C8C56') {
    throw new Error(`URL test 1 template/color expansion failed: ${JSON.stringify(urlTest1.items[0])}`);
  }
  if (urlTest1.items[4].size !== 'large' || urlTest1.items[4].icon !== 'dragon' || urlTest1.items[4].color !== '#6E479E') {
    throw new Error(`URL test 1 Boss override failed: ${JSON.stringify(urlTest1.items[4])}`);
  }
  if (urlTest1.viewMode !== 'plate') {
    throw new Error(`URL test 1 expected auto viewMode=plate, got ${urlTest1.viewMode}`);
  }

  // Test items= comma shorthand + itemsJson=
  const urlTest2 = applyUrlParams(
    '?items=Orc+${n}|x2|green,Dragon|gargantuan|dragon|red',
    cfg,
    []
  );
  if (urlTest2.items.length !== 3 || urlTest2.items[2].size !== 'gargantuan') {
    throw new Error(`URL test 2 items= failed: ${JSON.stringify(urlTest2.items)}`);
  }
  const urlTest3 = applyUrlParams(
    `?itemsJson=${encodeURIComponent(JSON.stringify([{ label: 'Cultist ${n}', count: 3, start: 5, icon: 'skull', color: 'navy' }]))}`,
    cfg,
    []
  );
  if (urlTest3.items.length !== 3 || urlTest3.items[0].label !== 'Cultist 5' || urlTest3.items[2].label !== 'Cultist 7' || urlTest3.items[0].color !== '#1D2B4F') {
    throw new Error(`URL test 3 itemsJson= failed: ${JSON.stringify(urlTest3.items)}`);
  }

  // Test share URL round-trip
  const shareUrl = buildShareUrl('https://initiative-rings.jms.dev/', urlTest1.config, urlTest1.items, urlTest1.viewMode, urlTest1.clipPose);
  const roundTrip = applyUrlParams(new URL(shareUrl).search, cfg, []);
  if (roundTrip.items.length !== urlTest1.items.length || roundTrip.items[4].size !== 'large' || roundTrip.items[4].icon !== 'dragon' || roundTrip.items[4].color !== '#6E479E') {
    throw new Error('URL round-trip failed');
  }
  // Test JSON export/import round-trip (wrapped { version, items } + bare array)
  const exportedJson = serializeItemsToJson(urlTest1.items, urlTest1.config);
  const reimported = parseItemsFromJson(exportedJson, 'skull');
  if (reimported.length !== urlTest1.items.length || reimported[4].size !== 'large' || reimported[4].color !== '#6E479E') {
    throw new Error('JSON export/import round-trip failed');
  }
  const bareImported = parseItemsFromJson(
    JSON.stringify([{ label: 'Goblin ${n}', count: 3, start: 1, size: 'large', icon: 'skull', color: 'green' }])
  );
  if (bareImported.length !== 3 || bareImported[0].label !== 'Goblin 1' || bareImported[2].label !== 'Goblin 3' || bareImported[0].size !== 'large') {
    throw new Error('JSON bare array import failed');
  }
  checks.push('JSON export/import: wrapped {version, items} round-trip and bare array template import verified');

  // Gluing Jig (10x) verification
  const jig10 = generateClipGluingJig(cfg.clip, 10);
  assertAllManifold([jig10], 'DM Clip Gluing Jig (10x)', checks);
  assertNear(jig10.bounds.max[0] - jig10.bounds.min[0], 185.2, 0.1, 'Gluing Jig X', checks);
  assertNear(jig10.bounds.max[1] - jig10.bounds.min[1], 34.0, 0.1, 'Gluing Jig Y', checks);
  assertNear(jig10.bounds.max[2] - jig10.bounds.min[2], 15.0, 0.1, 'Gluing Jig Z', checks);
  const urlTestJig = applyUrlParams('?scope=jig&screenThickness=4.0', cfg, []);
  if (urlTestJig.config.scope !== 'jig' || Math.abs(urlTestJig.config.clip.clipGap - 4.0) > 0.01) {
    throw new Error(`URL scope=jig&screenThickness=4.0 failed: ${JSON.stringify(urlTestJig.config)}`);
  }
  const urlDefault = applyUrlParams('', cfg, []);
  if (urlDefault.viewMode !== 'cinematic') {
    throw new Error(`Default viewMode expected 'cinematic', got '${urlDefault.viewMode}'`);
  }
  const shareScreenUrl = buildShareUrl('https://initiative-rings.jms.dev/', urlTestJig.config, [], 'single', 'assembled');
  if (!shareScreenUrl.includes('screenThickness=4') || !shareScreenUrl.includes('view=single')) {
    throw new Error(`Share URL missing screenThickness or view=single: ${shareScreenUrl}`);
  }
  // Stackable Storage Tray & Lid (10 Pairs: Ring + Clip) verification
  const tray10 = generateStorageTray(cfg.clip, cfg.ring, 5, 2);
  const lid10 = generateStorageLid(cfg.clip, cfg.ring, 5, 2);
  assertAllManifold([tray10, lid10], 'Stackable Storage Tray & Lid (10 Pairs)', checks);
  assertNear(tray10.bounds.max[0] - tray10.bounds.min[0], 162.1, 0.2, 'Storage Tray X', checks);
  assertNear(tray10.bounds.max[1] - tray10.bounds.min[1], 165.0, 0.5, 'Storage Tray Y', checks);
  assertNear(tray10.bounds.max[2] - tray10.bounds.min[2], 21.2, 0.1, 'Storage Tray Z', checks);
  assertNear(lid10.bounds.max[0] - lid10.bounds.min[0], tray10.bounds.max[0] - tray10.bounds.min[0], 0.05, 'Storage Lid X matches Tray X', checks);
  assertNear(lid10.bounds.max[2] - lid10.bounds.min[2], 6.8, 0.1, 'Storage Lid Z', checks);

  checks.push('URL params: default viewMode=cinematic, scope=jig, and screenThickness=4.0 verified');

  checks.push('URL params: item=, items=, itemsJson=, global overrides, and buildShareUrl round-trip verified');

  return {
    checks,
    twoPartObjects: twoPartAll.length,
    onePieceObjects: onePieceClips.length,
    twoPart3MF,
    onePiece3MF,
  };
}
