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
const SOURCE_DIR = path.resolve(sourceArg);
const SHARDS_DIR = path.resolve(readArg('--shards-dir') || 'src/data/shards');
const MANIFEST_PATH = path.resolve(readArg('--manifest-path') || 'src/data/PuzzleBankManifest.ts');

if (!fs.existsSync(SOURCE_DIR)) {
  console.error(`Error: Source directory not found at ${SOURCE_DIR}`);
  process.exit(1);
}

// 1. Read existing manifest to preserve gentle, easy, medium
let oldManifest = null;
if (fs.existsSync(MANIFEST_PATH)) {
  const content = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const startIdx = content.indexOf('{');
  const endIdx = content.lastIndexOf('}');
  if (startIdx !== -1 && endIdx !== -1) {
    try {
      oldManifest = JSON.parse(content.substring(startIdx, endIdx + 1));
      console.log("Loaded existing manifest metadata to preserve gentle/easy/medium levels.");
    } catch (e) {
      console.error("Error parsing existing manifest:", e);
      process.exit(1);
    }
  }
} else {
  console.error("Error: PuzzleBankManifest.ts is missing. Run gentle/easy/medium sharding first.");
  process.exit(1);
}

function isRotationallySymmetric(grid) {
  for (let i = 0; i < 40; i++) {
    if ((grid[i] === '0') !== (grid[80 - i] === '0')) {
      return false;
    }
  }
  return true;
}

function getClueCount(grid) {
  let count = 0;
  for (let i = 0; i < 81; i++) {
    if (grid[i] !== '0') count++;
  }
  return count;
}

function getDigitRange(grid) {
  const counts = Array(10).fill(0);
  for (let i = 0; i < 81; i++) {
    const val = grid.charCodeAt(i) - 48;
    if (val > 0 && val <= 9) {
      counts[val]++;
    }
  }
  const activeCounts = counts.slice(1);
  return Math.max(...activeCounts) - Math.min(...activeCounts);
}

const config = {
  'hard': {
    filename: '3_star.txt',
    count: 6400,
    clueMin: 26,
    clueMax: 29,
    clueTarget: 28
  },
  'diabolical': {
    filename: '4_star.txt',
    count: 2500,
    clueMin: 26,
    clueMax: 29,
    clueTarget: 27
  },
  'extreme': {
    filename: '5_star.txt',
    count: 1500,
    clueMin: 26,
    clueMax: 29,
    clueTarget: 26
  }
};

const newCounts = { ...oldManifest.counts };
const newIntegrityHashes = { ...oldManifest.integrityHashes };
const newSourceHashes = { ...oldManifest.sourceHashes };
const newRatingRanges = { ...oldManifest.ratingRanges };

const SHARD_SIZE = 512;
const publisher = createPuzzleBankPublisher(SHARDS_DIR, MANIFEST_PATH);
const OUTPUT_SHARDS_DIR = publisher.stagingDir;

// Clean up old shards for hard, diabolical, extreme
const oldShardFiles = fs.readdirSync(OUTPUT_SHARDS_DIR);
for (const file of oldShardFiles) {
  if (file.startsWith('hard_') || file.startsWith('diabolical_') || file.startsWith('extreme_')) {
    fs.unlinkSync(path.join(OUTPUT_SHARDS_DIR, file));
  }
}
console.log("Cleaned up old hard, diabolical, extreme shards.");

// Process hard, diabolical, extreme
for (const [diff, cfg] of Object.entries(config)) {
  const filePath = path.join(SOURCE_DIR, cfg.filename);
  if (!fs.existsSync(filePath)) {
    console.error(`Error: Source file ${filePath} is missing!`);
    process.exit(1);
  }

  console.log(`Processing ${diff} from ${cfg.filename}...`);
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/).filter(line => line.trim().length > 0);

  const candidates = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].trim().split(/\s+/);
    if (parts.length < 2) {
      console.error(`Error in ${cfg.filename} line ${i + 1}: Expected an ID and an 81-digit grid`);
      process.exit(1);
    }
    const pid = parts[0];
    const grid = parts[1];
    if (!/^[0-9]{81}$/.test(grid)) {
      console.error(`Error in ${cfg.filename} line ${i + 1}: Grid must be exactly 81 ASCII digits`);
      process.exit(1);
    }
    const rating = parseFloat(parts[2]);
    if (!Number.isFinite(rating)) {
      console.error(`Error in ${cfg.filename} line ${i + 1}: Rating must be finite`);
      process.exit(1);
    }
    const clues = getClueCount(grid);

    // Filter: Rotational Symmetry
    if (!isRotationallySymmetric(grid)) {
      continue;
    }

    // Filter: Clue count range
    if (clues < cfg.clueMin || clues > cfg.clueMax) {
      continue;
    }

    candidates.push({
      id: pid,
      puzzle: grid,
      rating: Math.round(rating * 10),
      clues: clues,
      digitRange: getDigitRange(grid),
      mask: Array.from(grid).map(c => c !== '0' ? '1' : '0').join('')
    });
  }

  console.log(`  Found ${candidates.length} symmetric candidates in clue range ${cfg.clueMin}-${cfg.clueMax}.`);

  if (candidates.length < cfg.count) {
    console.error(`Error: Not enough candidates for ${diff}. Required ${cfg.count}, got ${candidates.length}`);
    process.exit(1);
  }

  // Sort by quality: clue count difference to target, then digit range, then ID
  candidates.sort((a, b) => {
    const diffA = Math.abs(a.clues - cfg.clueTarget);
    const diffB = Math.abs(b.clues - cfg.clueTarget);
    if (diffA !== diffB) return diffA - diffB;
    if (a.digitRange !== b.digitRange) return a.digitRange - b.digitRange;
    return a.id.localeCompare(b.id);
  });

  // Quality filter for uniqueness of clue mask
  const selected = [];
  const usedMasks = new Set();
  const deferred = [];

  for (const item of candidates) {
    if (usedMasks.has(item.mask)) {
      deferred.push(item);
    } else {
      selected.push(item);
      usedMasks.add(item.mask);
      if (selected.length === cfg.count) break;
    }
  }

  if (selected.length < cfg.count) {
    for (const item of deferred) {
      selected.push(item);
      if (selected.length === cfg.count) break;
    }
  }

  // Sort by ID to keep order deterministic
  selected.sort((a, b) => a.id.localeCompare(b.id));

  const items = selected.map(item => ({
    puzzle: item.puzzle,
    rating: item.rating
  }));

  const count = items.length;
  newCounts[diff] = count;

  // Calculate rating ranges
  const ratings = selected.map(item => item.rating / 10);
  const minR = Math.min(...ratings);
  const maxR = Math.max(...ratings);
  newRatingRanges[diff] = [minR, maxR];

  // Calculate source hash
  const fileHash = crypto.createHash('sha256').update(content).digest('hex');
  newSourceHashes[diff] = fileHash;

  // Calculate integrity hash
  const itemsStr = items.map(item => `${item.puzzle}:${item.rating}`).join('\n');
  const integrityHash = crypto.createHash('sha256').update(itemsStr).digest('hex');
  newIntegrityHashes[diff] = integrityHash;

  // Write shards
  const totalShards = Math.ceil(count / SHARD_SIZE);
  console.log(`  Sharding ${diff}: writing ${count} puzzles to ${totalShards} shards...`);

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

// Write the main manifest file
const Manifest = {
  version: "4.0.0-hodoku-generated",
  license: oldManifest.license,
  datasetName: oldManifest.datasetName,
  counts: newCounts,
  ratingRanges: newRatingRanges,
  sourceHashes: newSourceHashes,
  integrityHashes: newIntegrityHashes
};

const manifestContent = `// Generated automatically. Do not edit.
export const PuzzleBankManifest = ${JSON.stringify(Manifest, null, 2)};
`;
publisher.publish(manifestContent);

console.log("Import and sharding of stars 3, 4, 5 complete!");
