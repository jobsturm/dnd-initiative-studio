import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const esbuild = await import('esbuild');
const outDir = path.join(rootDir, '.verify-tmp');
fs.mkdirSync(outDir, { recursive: true });

const outPath = process.argv[2] || path.join(outDir, 'DND-initiative-clip-gluing-jig-10x.3mf');
const slots = Math.max(1, Math.min(20, Math.round(Number(process.argv[3] || 10))));

const entryCode = `
import { initManifold } from '../src/cad/engine';
import { generateClipGluingJig } from '../src/cad/dmClip';
import { layoutOnPlates } from '../src/cad/plateLayout';
import { exportBambu3MF } from '../src/export/threemf';
import { createDefaultConfig } from '../src/types';

export async function generateJig(wasmPath, slotCount) {
  await initManifold(wasmPath);
  const cfg = createDefaultConfig();
  const jig = generateClipGluingJig(cfg.clip, slotCount);
  const plates = layoutOnPlates([jig], cfg.plate);
  const packed = plates.flatMap((p) => p.objects);
  const bytes = await exportBambu3MF(
    packed,
    cfg.colors,
    cfg.plate,
    'D&D Initiative Clip Gluing Jig (' + slotCount + 'x)',
    cfg.finish
  );
  return { bytes, jig, clip: cfg.clip, platesCount: plates.length };
}
`;

const entryPath = path.join(outDir, 'jig-entry.ts');
fs.writeFileSync(entryPath, entryCode);

await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(outDir, 'jig-bundle.mjs'),
  external: ['manifold-3d', 'opentype.js', 'jszip'],
  absWorkingDir: rootDir,
});

const mod = await import(path.join(outDir, 'jig-bundle.mjs'));
const { bytes, jig, clip, platesCount } = await mod.generateJig(
  path.join(rootDir, 'public/manifold.wasm'),
  slots
);

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, bytes);
console.log(`Wrote ${outPath} (${(bytes.length / 1024).toFixed(1)} KB, ${platesCount} plate)`);

const part = jig.parts[0];
const b = jig.bounds;
const sizeX = b.max[0] - b.min[0];
const sizeY = b.max[1] - b.min[1];
const sizeZ = b.max[2] - b.min[2];

console.log(
  `Bounds: X=${sizeX.toFixed(2)} mm, Y=${sizeY.toFixed(2)} mm, Z=${b.min[2].toFixed(2)}..${b.max[2].toFixed(2)} mm (H=${sizeZ.toFixed(2)} mm)`
);
console.log(`Volume: ${part.volumeMm3.toFixed(0)} mm³ (~${(part.volumeMm3 * 0.00124).toFixed(1)} g solid PLA), status=${part.manifoldStatus}`);

assert.equal(part.manifoldStatus, 'NoError', `Expected manifold NoError, got ${part.manifoldStatus}`);
assert.ok(sizeX > 0 && sizeY > 0 && Math.abs(b.min[2]) < 0.05 && Math.abs(b.max[2] - 15.0) < 0.1);

if (slots === 10) {
  assert.ok(Math.abs(sizeX - 185.2) < 0.1, `Expected X=185.2 ± 0.1, got ${sizeX.toFixed(3)}`);
  assert.ok(Math.abs(sizeY - 34.0) < 0.1, `Expected Y=34.0 ± 0.1, got ${sizeY.toFixed(3)}`);
  assert.ok(part.volumeMm3 > 30000 && part.volumeMm3 < 75000, `Unexpected volume ${part.volumeMm3}`);

  // Verify bay floor exists around z=3.0 mm and all 10 gap-lock tongues reach z=15.0 mm
  const v = part.mesh.vertices;
  let hasFloorVerts = false;
  const tongueHit = new Array(10).fill(false);
  const slotW = 2 * clip.legThickness + clip.clipGap + 2 * (0.15 + Math.max(0, clip.textProud));
  const endWall = 3.6;
  const divWall = 3.0;
  const yBack = -sizeY * 0.5;
  const yTop = yBack + 4.0;
  const tongueY0 = yTop + clip.bridgeInset + clip.bridgeLength + 1.6;
  const tongueY1 = yTop + Math.min(30.0 - 2.0, clip.backLegLength - 0.5);

  for (let i = 0; i < v.length; i += 3) {
    const x = v[i];
    const y = v[i + 1];
    const z = v[i + 2];
    if (Math.abs(z - 3.0) < 0.05) hasFloorVerts = true;
    if (Math.abs(z - 15.0) < 0.05 && y >= tongueY0 - 0.2 && y <= tongueY1 + 0.2) {
      for (let k = 0; k < 10; k++) {
        const bayCX = -sizeX * 0.5 + endWall + k * (slotW + divWall) + slotW * 0.5;
        if (Math.abs(x - bayCX) < (clip.clipGap - 0.45) * 0.6) {
          tongueHit[k] = true;
        }
      }
    }
  }
  assert.ok(hasFloorVerts, 'Expected bay floor vertices at z=3.0 mm');
  const hitCount = tongueHit.filter(Boolean).length;
  assert.equal(hitCount, 10, `Expected 10/10 gap-lock tongues reaching z=15.0 mm, got ${hitCount}`);
  console.log('PASS: Bay floor at z=3.0 mm and 10/10 gap-lock tongues reaching z=15.0 mm verified');
}

const bambuBin = '/Applications/BambuStudio.app/Contents/MacOS/BambuStudio';
if (fs.existsSync(bambuBin)) {
  const stdout = execFileSync(bambuBin, ['--debug', '3', '--info', outPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60000,
  });
  assert.ok(stdout.includes('IMPORT_STAGE_FINISH'), 'BambuStudio did not finish importing');
  assert.ok(stdout.includes('open_edges=0 nm_edges=0'), 'BambuStudio found mesh issues');
  const mfCount = stdout.split('\n').filter((l) => l.trim() === 'manifold = yes').length;
  assert.equal(mfCount, 1, `Expected 1 manifold object, got ${mfCount}`);
  console.log('PASS: BambuStudio CLI verified 1/1 manifold=yes gluing jig, EXIT=0, 0 open/nm edges');
}
