import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createPuzzleBankPublisher } from './atomic_puzzle_bank_publish.js';

const readArg = name => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const sourceArg = readArg('--source') || process.env.SUDOKU_BANK_DIR;
if (!sourceArg) {
  console.error('Error: Missing puzzle bank directory. Pass --source <dir> or set SUDOKU_BANK_DIR.');
  process.exit(1);
}
const V4_DIR = path.resolve(sourceArg);
const SHARDS_DIR = path.resolve(readArg('--shards-dir') || 'src/data/shards');
const MANIFEST_PATH = path.resolve(readArg('--manifest-path') || 'src/data/PuzzleBankManifest.ts');

if (!fs.existsSync(V4_DIR)) {
  console.error(`Error: V4 puzzle bank directory not found at ${V4_DIR}`);
  process.exit(1);
}

// 1. Read existing manifest to preserve hard, diabolical, extreme
let oldManifest = null;
if (fs.existsSync(MANIFEST_PATH)) {
  const content = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const startIdx = content.indexOf('{');
  const endIdx = content.lastIndexOf('}');
  if (startIdx !== -1 && endIdx !== -1) {
    try {
      oldManifest = JSON.parse(content.substring(startIdx, endIdx + 1));
      console.log("Loaded existing manifest metadata to preserve hard/diabolical/extreme levels.");
    } catch (e) {
      console.warn("Warning: Failed to parse existing manifest.json", e);
    }
  }
}

const SHARD_SIZE = 512;

const diffMapping = {
  'gentle': '0_star.txt',
  'easy': '1_star.txt',
  'medium': '2_star.txt'
};
const expectedCounts = {
  gentle: 16000,
  easy: 8000,
  medium: 7875,
};

const newCounts = {};
const newIntegrityHashes = {};
const newSourceHashes = {};
const newRatingRanges = {};
const publisher = createPuzzleBankPublisher(SHARDS_DIR, MANIFEST_PATH);
const OUTPUT_SHARDS_DIR = publisher.stagingDir;

// Clean up old shards for gentle, easy, medium
const oldShardFiles = fs.readdirSync(OUTPUT_SHARDS_DIR);
for (const file of oldShardFiles) {
  if (file.startsWith('gentle_') || file.startsWith('easy_') || file.startsWith('medium_')) {
    fs.unlinkSync(path.join(OUTPUT_SHARDS_DIR, file));
  }
}
console.log("Cleaned up old gentle, easy, medium shards.");

// Process gentle, easy, medium from v4.0 txt files
for (const [diff, filename] of Object.entries(diffMapping)) {
  const filePath = path.join(V4_DIR, filename);
  if (!fs.existsSync(filePath)) {
    console.error(`Error: Required v4 file ${filePath} is missing!`);
    process.exit(1);
  }

  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/).filter(line => line.trim().length > 0);

  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].trim().split(/\s+/);
    if (parts.length < 2) {
      console.error(`Error in ${filename} line ${i + 1}: Expected an ID and an 81-digit grid`);
      process.exit(1);
    }
    const grid = parts[1];
    if (!/^[0-9]{81}$/.test(grid)) {
      console.error(`Error in ${filename} line ${i + 1}: Grid must be exactly 81 ASCII digits`);
      process.exit(1);
    }
    const rawRating = parts[2] || "0.0";
    const parsedRating = Number.parseFloat(rawRating);
    if (!Number.isFinite(parsedRating)) {
      console.error(`Error in ${filename} line ${i + 1}: Rating must be finite`);
      process.exit(1);
    }
    const ratingInt = Math.round(parsedRating * 10);
    items.push({
      puzzle: grid,
      rating: ratingInt
    });
  }

  const count = items.length;
  if (count !== expectedCounts[diff]) {
    console.error(`Error: ${filename} contains ${count} puzzles; expected ${expectedCounts[diff]}`);
    process.exit(1);
  }
  newCounts[diff] = count;
  const ratings = items.map(item => item.rating / 10);
  newRatingRanges[diff] = [Math.min(...ratings), Math.max(...ratings)];

  // Calculate source hash
  const fileHash = crypto.createHash('sha256').update(content).digest('hex');
  newSourceHashes[diff] = fileHash;

  // Calculate integrity hash
  const itemsStr = items.map(item => `${item.puzzle}:${item.rating}`).join('\n');
  const integrityHash = crypto.createHash('sha256').update(itemsStr).digest('hex');
  newIntegrityHashes[diff] = integrityHash;

  // Write shards
  const totalShards = Math.ceil(count / SHARD_SIZE);
  console.log(`Sharding ${diff}: ${count} puzzles, ${totalShards} shards...`);

  for (let s = 0; s < totalShards; s++) {
    const startIdx = s * SHARD_SIZE;
    const endIdx = Math.min((s + 1) * SHARD_SIZE, count);
    const shardPuzzles = [];

    for (let i = startIdx; i < endIdx; i++) {
      const item = items[i];
      shardPuzzles.push({
        p: item.puzzle,
        r: item.rating
      });
    }

    const shardContent = `// Shard ${s} for ${diff}
export const puzzles = ${JSON.stringify(shardPuzzles)};
`;
    fs.writeFileSync(path.join(OUTPUT_SHARDS_DIR, `${diff}_${s}.ts`), shardContent);
  }
}

// Preserve hard, diabolical, extreme from old manifest
const preserveDiffs = ['hard', 'diabolical', 'extreme'];
for (const diff of preserveDiffs) {
  if (oldManifest) {
    newCounts[diff] = oldManifest.counts[diff];
    newRatingRanges[diff] = oldManifest.ratingRanges[diff];
    newSourceHashes[diff] = oldManifest.sourceHashes[diff];
    newIntegrityHashes[diff] = oldManifest.integrityHashes[diff];
  } else {
    // Fallbacks if manifest didn't exist (aligned with v4.0 bank counts)
    newCounts[diff] = diff === 'hard' ? 6400 : diff === 'diabolical' ? 2500 : 1500;
    newRatingRanges[diff] = diff === 'hard' ? [3.8, 5.0] : diff === 'diabolical' ? [4.4, 7.0] : [7.1, 9.3];
    newSourceHashes[diff] = "";
    newIntegrityHashes[diff] = "";
  }
}

// Write the main manifest file
const Manifest = {
  version: "4.0.0-hodoku-generated",
  license: "Public Domain (HoDoKu for gentle/easy/medium, QQWing & Sukaku Explainer for hard/diabolical/extreme)",
  datasetName: "v4.0 Calibrated Sudoku Bank (HoDoKu & QQWing)",
  counts: newCounts,
  ratingRanges: newRatingRanges,
  sourceHashes: newSourceHashes,
  integrityHashes: newIntegrityHashes
};

const manifestContent = `// Generated automatically. Do not edit.
export const PuzzleBankManifest = ${JSON.stringify(Manifest, null, 2)};
`;
publisher.publish(manifestContent);

console.log("Import and sharding of v4.0 puzzle bank complete!");
