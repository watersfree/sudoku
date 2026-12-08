import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPuzzleBankPublisher } from './atomic_puzzle_bank_publish.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIVE_SHARDS = path.join(ROOT, 'src', 'data', 'shards');
const LIVE_MANIFEST = path.join(ROOT, 'src', 'data', 'PuzzleBankManifest.ts');

const sourceIndex = process.argv.indexOf('--source');
if (sourceIndex < 0 || !process.argv[sourceIndex + 1]) {
  throw new Error('Usage: node scripts/import_curated_bank.js --source <directory>');
}
const source = path.resolve(process.argv[sourceIndex + 1]);
if (!fs.statSync(source, { throwIfNoEntry: false })?.isDirectory()) {
  throw new Error(`Puzzle bank directory not found: ${source}`);
}

const requiredFiles = Array.from({ length: 6 }, (_, stars) =>
  path.join(source, `${stars}_star.txt`),
);
const missing = requiredFiles.filter(file => !fs.statSync(file, { throwIfNoEntry: false })?.isFile());
if (missing.length > 0) {
  throw new Error(`Puzzle bank is incomplete; missing: ${missing.map(path.basename).join(', ')}`);
}

const stagingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sudoku-curated-import-'));
const stagedShards = path.join(stagingRoot, 'shards');
const stagedManifest = path.join(stagingRoot, 'PuzzleBankManifest.ts');

function runNodeScript(script, extraArgs) {
  const result = spawnSync(process.execPath, [path.join(ROOT, script), ...extraArgs], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${script} failed with exit code ${result.status}`);
  }
}

try {
  fs.cpSync(LIVE_SHARDS, stagedShards, { recursive: true });
  fs.copyFileSync(LIVE_MANIFEST, stagedManifest);

  const outputArgs = [
    '--source', source,
    '--shards-dir', stagedShards,
    '--manifest-path', stagedManifest,
  ];
  runNodeScript('scripts/import_v4.js', outputArgs);
  runNodeScript('scripts/import_v4_stars_345.js', outputArgs);
  runNodeScript('scripts/verify_puzzle_bank.js', [
    '--shards-dir', stagedShards,
    '--manifest-path', stagedManifest,
  ]);

  const publisher = createPuzzleBankPublisher(LIVE_SHARDS, LIVE_MANIFEST);
  fs.rmSync(publisher.stagingDir, { recursive: true, force: true });
  fs.cpSync(stagedShards, publisher.stagingDir, { recursive: true });
  publisher.publish(fs.readFileSync(stagedManifest, 'utf8'));
  console.log('Curated puzzle bank published as one verified transaction.');
} finally {
  fs.rmSync(stagingRoot, { recursive: true, force: true });
}
