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

const entryCode = `
import { initManifold } from '../src/cad/engine';
import { generateClipBridge } from '../src/cad/dmClip';
import { exportBambu3MF } from '../src/export/threemf';
import { createDefaultConfig } from '../src/types';

export async function generate9Bridges(wasmPath) {
  await initManifold(wasmPath);
  const cfg = createDefaultConfig();
  const plate = { ...cfg.plate, spacing: 8.0 };
  const bridges = [];
  // Explicit clean 3x3 grid centered on 256x256 mm plate (stride 19 mm)
  const stride = 19.0;
  const cx = plate.width / 2;
  const cy = plate.depth / 2;
  let idx = 1;
  for (let row = -1; row <= 1; row++) {
    for (let col = -1; col <= 1; col++) {
      const b = generateClipBridge(cfg.clip, 'bridge-' + idx, 'Divider ' + idx);
      b.plateIndex = 0;
      b.plateX = cx + col * stride;
      b.plateY = cy - row * stride;
      bridges.push(b);
      idx++;
    }
  }
  const bytes = await exportBambu3MF(
    bridges,
    cfg.colors,
    plate,
    'D&D Initiative Clip Divider Bridges (9x)',
    cfg.finish
  );
  return { bytes, sample: bridges[0] };
}
`;

const entryPath = path.join(outDir, 'bridges9-entry.ts');
fs.writeFileSync(entryPath, entryCode);

await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(outDir, 'bridges9-bundle.mjs'),
  external: ['manifold-3d', 'opentype.js', 'jszip'],
  absWorkingDir: rootDir,
});

const mod = await import(path.join(outDir, 'bridges9-bundle.mjs'));
const { bytes, sample } = await mod.generate9Bridges(path.join(rootDir, 'public/manifold.wasm'));

const outPath = process.argv[2] || path.join(outDir, 'DND-initiative-bridges-9x-red.3mf');
fs.writeFileSync(outPath, bytes);
console.log(`Wrote ${outPath} (${(bytes.length / 1024).toFixed(1)} KB)`);
console.log('Sample bridge bounds:', sample.bounds, 'status:', sample.parts[0].manifoldStatus);

// Verify bottom, middle, and top vertex extents for exact symmetry
const v = sample.parts[0].mesh.vertices;
const extentsAtZ = (zTarget) => {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, count = 0;
  for (let i = 0; i < v.length; i += 3) {
    if (Math.abs(v[i + 2] - zTarget) < 0.05) {
      minX = Math.min(minX, v[i]); maxX = Math.max(maxX, v[i]);
      minY = Math.min(minY, v[i + 1]); maxY = Math.max(maxY, v[i + 1]);
      count++;
    }
  }
  return { w: maxX - minX, l: maxY - minY, count };
};
const bot = extentsAtZ(0.0);
const midBot = extentsAtZ(0.6);
const midTop = extentsAtZ(8.0);
const top = extentsAtZ(8.6);
console.log('Z=0.0 mm (bottom bevel):', bot);
console.log('Z=0.6 mm (body start):  ', midBot);
console.log('Z=8.0 mm (body end):    ', midTop);
console.log('Z=8.6 mm (top bevel):   ', top);
assert.ok(Math.abs(bot.w - top.w) < 0.01 && Math.abs(bot.l - top.l) < 0.01, 'Top and bottom bevels must be identical!');
assert.ok(Math.abs(midBot.w - midTop.w) < 0.01 && Math.abs(midBot.l - midTop.l) < 0.01, 'Body cross-section must be symmetric!');
assert.ok(bot.w < midBot.w - 1.0 && bot.l < midBot.l - 1.0, 'Both ends must be clearly chamfered inward!');

// Verify directly with Bambu Studio CLI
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
  assert.equal(mfCount, 9, `Expected 9 manifold objects, got ${mfCount}`);
  console.log(`PASS: BambuStudio CLI verified 9/9 manifold=yes divider blocks, EXIT=0, 0 open/nm edges`);
}
