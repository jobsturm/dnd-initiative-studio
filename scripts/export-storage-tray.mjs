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

const targetDir = process.argv[2] || outDir;
const cols = Math.max(1, Math.min(10, Math.round(Number(process.argv[3] || 5))));
const rows = Math.max(1, Math.min(6, Math.round(Number(process.argv[4] || 2))));
const totalPairs = cols * rows;

const entryCode = `
import { initManifold } from '../src/cad/engine';
import {
  computeStorageTrayDimensions,
  generateStorageLid,
  generateStorageTray,
} from '../src/cad/storageTray';
import { layoutOnPlates } from '../src/cad/plateLayout';
import { exportBambu3MF } from '../src/export/threemf';
import { createDefaultConfig } from '../src/types';

export async function generateStorage(wasmPath, cols, rows) {
  await initManifold(wasmPath);
  const cfg = createDefaultConfig();
  const dims = computeStorageTrayDimensions(cfg.clip, cfg.ring, cols, rows);
  const tray = generateStorageTray(cfg.clip, cfg.ring, cols, rows);
  const lid = generateStorageLid(cfg.clip, cfg.ring, cols, rows);

  const trayPacked = layoutOnPlates([tray], cfg.plate).flatMap((p) => p.objects);
  const lidPacked = layoutOnPlates([lid], cfg.plate).flatMap((p) => p.objects);

  const trayBytes = await exportBambu3MF(
    trayPacked,
    cfg.colors,
    cfg.plate,
    'D&D Initiative Stackable Storage Tray (' + (cols * rows) + 'x Pairs)',
    cfg.finish
  );
  const lidBytes = await exportBambu3MF(
    lidPacked,
    cfg.colors,
    cfg.plate,
    'D&D Initiative Stackable Storage Lid (' + (cols * rows) + 'x Pairs)',
    cfg.finish
  );
  return { dims, tray, lid, trayBytes, lidBytes };
}
`;

const entryPath = path.join(outDir, 'storage-entry.ts');
fs.writeFileSync(entryPath, entryCode);

await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(outDir, 'storage-bundle.mjs'),
  external: ['manifold-3d', 'opentype.js', 'jszip'],
  absWorkingDir: rootDir,
});

const mod = await import(path.join(outDir, 'storage-bundle.mjs'));
const { dims, tray, lid, trayBytes, lidBytes } = await mod.generateStorage(
  path.join(rootDir, 'public/manifold.wasm'),
  cols,
  rows
);

fs.mkdirSync(targetDir, { recursive: true });
const trayPath = path.join(targetDir, `DND-initiative-storage-tray-${totalPairs}x.3mf`);
const lidPath = path.join(targetDir, `DND-initiative-storage-lid-${totalPairs}x.3mf`);
fs.writeFileSync(trayPath, trayBytes);
fs.writeFileSync(lidPath, lidBytes);

const reportObj = (label, obj, filePath, bytes) => {
  const b = obj.bounds;
  const sx = b.max[0] - b.min[0];
  const sy = b.max[1] - b.min[1];
  const sz = b.max[2] - b.min[2];
  const part = obj.parts[0];
  console.log(
    `${label}: ${filePath} (${(bytes.length / 1024).toFixed(1)} KB) | ${sx.toFixed(2)}×${sy.toFixed(2)}×${sz.toFixed(2)} mm | vol=${part.volumeMm3.toFixed(0)} mm³ | status=${part.manifoldStatus}`
  );
  assert.equal(part.manifoldStatus, 'NoError');
  assert.ok(Math.abs(b.min[2]) < 0.02, `${label} must rest flat at z=0`);
};

console.log('Computed dims:', {
  totalW: Number(dims.totalW.toFixed(2)),
  totalD: Number(dims.totalD.toFixed(2)),
  trayBodyH: Number(dims.trayBodyH.toFixed(2)),
  totalH: Number(dims.totalH.toFixed(2)),
  clipSlot: `${dims.clipSlotW.toFixed(1)}×${dims.clipSlotL.toFixed(1)} mm (clipH=${dims.clipH.toFixed(1)})`,
  ringSlot: `${dims.ringSlotW.toFixed(1)}×${dims.ringSlotD.toFixed(1)} mm`,
});

reportObj('Tray', tray, trayPath, trayBytes);
reportObj('Lid ', lid, lidPath, lidBytes);

const bambuBin = '/Applications/BambuStudio.app/Contents/MacOS/BambuStudio';
if (fs.existsSync(bambuBin)) {
  for (const [name, fp] of [
    ['Tray', trayPath],
    ['Lid', lidPath],
  ]) {
    const stdout = execFileSync(bambuBin, ['--debug', '3', '--info', fp], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60000,
    });
    assert.ok(stdout.includes('IMPORT_STAGE_FINISH'), `${name}: BambuStudio did not finish importing`);
    assert.ok(stdout.includes('open_edges=0 nm_edges=0'), `${name}: BambuStudio found mesh issues`);
    const mfCount = stdout.split('\n').filter((l) => l.trim() === 'manifold = yes').length;
    assert.equal(mfCount, 1, `${name}: expected 1 manifold object, got ${mfCount}`);
    console.log(`PASS: BambuStudio CLI verified ${name} (1/1 manifold=yes, EXIT=0, 0 open/nm edges)`);
  }
}
