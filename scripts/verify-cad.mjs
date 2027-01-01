import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Dynamically bundle the TS CAD modules via Vite's SSR/esbuild helper so we test the EXACT app code!
const esbuild = await import('esbuild');
const outDir = path.join(rootDir, '.verify-tmp');
fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(rootDir, 'src/verify-entry.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: path.join(outDir, 'verify-bundle.mjs'),
  external: ['manifold-3d', 'opentype.js', 'jszip'],
});

const mod = await import(path.join(outDir, 'verify-bundle.mjs'));
const fontPath = path.join(rootDir, 'public/fonts/label-bold.ttf');
const fontBuf = fs.readFileSync(fontPath);
const wasmPath = path.join(rootDir, 'public/manifold.wasm');

const result = await mod.runHeadlessVerification(
  fontBuf.buffer.slice(fontBuf.byteOffset, fontBuf.byteOffset + fontBuf.byteLength),
  wasmPath
);

console.log('=== CAD VERIFICATION SUMMARY ===');
console.log(`Generated ${result.twoPartObjects} two-part objects, ${result.onePieceObjects} one-piece objects.`);
for (const check of result.checks) {
  console.log(`  PASS: ${check}`);
}

const outTwoPart = path.join(outDir, 'test-twopart-ams.3mf');
const outOnePiece = path.join(outDir, 'test-onepiece-ams.3mf');
fs.writeFileSync(outTwoPart, result.twoPart3MF);
fs.writeFileSync(outOnePiece, result.onePiece3MF);
console.log(`Wrote ${outTwoPart} (${(result.twoPart3MF.length / 1024).toFixed(1)} KB)`);
console.log(`Wrote ${outOnePiece} (${(result.onePiece3MF.length / 1024).toFixed(1)} KB)`);

// Also verify Bambu Studio CLI opens and parses BOTH .3mf files cleanly!
const bambuBin = '/Applications/BambuStudio.app/Contents/MacOS/BambuStudio';
if (fs.existsSync(bambuBin)) {
  for (const [label, fpath] of [
    ['two-part', outTwoPart],
    ['one-piece', outOnePiece],
  ]) {
    try {
      const stdout = execFileSync(
        bambuBin,
        ['--debug', '3', '--info', fpath],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }
      );
      const stderr = '';
      void stderr;
      assert.ok(stdout.includes('IMPORT_STAGE_FINISH'), `BambuStudio did not finish importing ${label}`);
      assert.ok(stdout.includes('open_edges=0 nm_edges=0'), `BambuStudio found mesh issues in ${label}`);
      const mfCount = stdout.split('\n').filter((l) => l.trim() === 'manifold = yes').length;
      assert.ok(mfCount > 0, `BambuStudio did not confirm manifold = yes for ${label}`);
      console.log(`  PASS: BambuStudio CLI (${label}) EXIT=0, IMPORT_STAGE_FINISH, 0 open/nm edges, ${mfCount} manifold=yes objects`);
    } catch (err) {
      console.error(`BambuStudio CLI failed on ${label}:`, err.stdout || '', err.stderr || err.message);
      process.exitCode = 1;
    }
  }
}
