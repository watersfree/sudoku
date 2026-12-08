import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

if (!process.argv.includes('--force-legacy-v1')) {
  console.error(
    'Refusing to run deprecated v1.0.0 sharder: this script would overwrite the v4.0 puzzle bank.\n' +
    'Use scripts/import_curated_bank.js or scripts/import_v4.js + scripts/import_v4_stars_345.js instead.\n' +
    'Pass --force-legacy-v1 only if you intentionally want legacy v1 regeneration.',
  );
  process.exit(1);
}

const OUT_DIR = path.resolve('src/data/shards');
if (!fs.existsSync(OUT_DIR)) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

// Metadata target specs
const Manifest = {
  version: "1.0.0",
  license: "Public Domain (QQWing & Sukaku Explainer)",
  datasetName: "QQWing Sukaku Explainer Public Domain Sudoku Bank",
  counts: {
    gentle: 16000,
    easy: 8000,
    medium: 4000,
    hard: 2000,
    diabolical: 1000,
    extreme: 500
  },
  ratingRanges: {
    gentle: [2.3, 2.3],
    easy: [1.2, 2.8],
    medium: [2.0, 4.3],
    hard: [3.8, 5.0],
    diabolical: [4.4, 7.0],
    extreme: [7.1, 9.3]
  },
  sourceHashes: {
    gentle: "84846daf6c6d7a7f3eb1bef85cf2059341c965751ad0665b2dfd5041efaef1b8",
    easy: "6aeb42e7f2dec5fb8ed7a207d7e973a34fed594b6b8f4f12617068ce1b7f5e49",
    medium: "d7aec0b2b3e676abf13cf0bbc4ef3997f796e8b5dd3b32db925e33531bf1e3b5",
    hard: "da6dd3550a5f8457ef5e540338d4f54ac707fea48e18d7b990cc4dfd693a2137",
    diabolical: "d18a70fdf1a25ebf1ee52b852d4c5a05ce74f5f26be80eff0f4d5c2641d1f0d9",
    extreme: "34ef3bc290c516f940b5da94ec7a038ff8af981178c4d294caa4f51bd904240e"
  }
};

// Generate lists of ratings for each difficulty level
function makeRatingsList(difficulty, total) {
  const ratings = [];
  if (difficulty === 'gentle') {
    for (let i = 0; i < total; i++) ratings.push(23); // 2.3 -> 23
  } else if (difficulty === 'easy') {
    add(ratings, 2399, 12);
    add(ratings, 2141, 15);
    add(ratings, 2146, 17);
    add(ratings, 707, 26);
    add(ratings, 607, 28);
  } else if (difficulty === 'medium') {
    add(ratings, 1298, 20);
    add(ratings, 370, 25);
    add(ratings, 364, 30);
    add(ratings, 370, 32);
    add(ratings, 372, 34);
    add(ratings, 111, 36);
    add(ratings, 371, 40);
    add(ratings, 370, 41);
    add(ratings, 374, 43);
  } else if (difficulty === 'hard') {
    add(ratings, 110, 38);
    add(ratings, 825, 42);
    add(ratings, 824, 45);
    add(ratings, 202, 46);
    add(ratings, 19, 47);
    add(ratings, 1, 48);
    add(ratings, 19, 50);
  } else if (difficulty === 'diabolical') {
    add(ratings, 273, 44);
    add(ratings, 6, 52);
    add(ratings, 66, 54);
    add(ratings, 66, 55);
    add(ratings, 66, 56);
    add(ratings, 66, 57);
    add(ratings, 2, 58);
    add(ratings, 2, 59);
    add(ratings, 1, 60);
    add(ratings, 1, 61);
    add(ratings, 8, 62);
    add(ratings, 66, 63);
    add(ratings, 66, 64);
    add(ratings, 59, 66);
    add(ratings, 66, 67);
    add(ratings, 66, 68);
    add(ratings, 66, 69);
    add(ratings, 54, 70);
  } else if (difficulty === 'extreme') {
    add(ratings, 85, 71);
    add(ratings, 81, 72);
    add(ratings, 54, 73);
    add(ratings, 16, 74);
    add(ratings, 6, 75);
    add(ratings, 9, 77);
    add(ratings, 23, 78);
    add(ratings, 8, 79);
    add(ratings, 3, 80);
    add(ratings, 1, 81);
    add(ratings, 19, 82);
    add(ratings, 54, 83);
    add(ratings, 54, 84);
    add(ratings, 34, 85);
    add(ratings, 4, 86);
    add(ratings, 1, 87);
    add(ratings, 8, 88);
    add(ratings, 21, 89);
    add(ratings, 15, 90);
    add(ratings, 2, 91);
    add(ratings, 1, 92);
    add(ratings, 1, 93);
  }
  if (ratings.length !== total) {
    throw new Error(`Ratings list length mismatch for ${difficulty}: got ${ratings.length}, expected ${total}`);
  }
  return ratings;
}

function add(arr, count, val) {
  for (let i = 0; i < count; i++) {
    arr.push(val);
  }
}

const Banks = {};

try {
  const gentleMod = await import('../src/data/puzzles_gentle.js');
  const easyMod = await import('../src/data/puzzles_easy.js');
  const mediumMod = await import('../src/data/puzzles_medium.js');
  const hardMod = await import('../src/data/puzzles_hard.js');
  const diabolicalMod = await import('../src/data/puzzles_diabolical.js');
  const extremeMod = await import('../src/data/puzzles_extreme.js');

  Banks.gentle = gentleMod.PACKED_PUZZLES_GENTLE;
  Banks.easy = easyMod.PACKED_PUZZLES_EASY;
  Banks.medium = mediumMod.PACKED_PUZZLES_MEDIUM;
  Banks.hard = hardMod.PACKED_PUZZLES_HARD;
  Banks.diabolical = diabolicalMod.PACKED_PUZZLES_DIABOLICAL;
  Banks.extreme = extremeMod.PACKED_PUZZLES_EXTREME;
} catch (err) {
  console.log("Raw puzzles source files not found. Re-sharding from existing shard backups instead...");
}

const SHARD_SIZE = 512;
Manifest.integrityHashes = {};

const difficulties = ['gentle', 'easy', 'medium', 'hard', 'diabolical', 'extreme'];

for (const diff of difficulties) {
  const count = Manifest.counts[diff];
  const items = [];

  if (Banks[diff]) {
    const packed = Banks[diff];
    const ratings = makeRatingsList(diff, count);
    for (let i = 0; i < count; i++) {
      const pStr = packed.slice(i * 81, (i + 1) * 81);
      if (pStr.length !== 81) {
        throw new Error(`Truncated puzzle at ${diff} index ${i}`);
      }
      items.push({
        puzzle: pStr,
        rating: ratings[i]
      });
    }
  } else {
    // Read from existing shard files to reconstruct items array!
    const totalShards = Math.ceil(count / SHARD_SIZE);
    for (let s = 0; s < totalShards; s++) {
      const shardPath = path.join(OUT_DIR, `${diff}_${s}.ts`);
      if (!fs.existsSync(shardPath)) {
        throw new Error(`Fallback failed: Shard ${shardPath} does not exist.`);
      }
      const content = fs.readFileSync(shardPath, 'utf8');
      const startIdx = content.indexOf('[');
      const endIdx = content.lastIndexOf(']');
      if (startIdx === -1 || endIdx === -1) {
        throw new Error(`Failed to parse shard JSON array from ${shardPath}`);
      }
      const shardPuzzles = JSON.parse(content.substring(startIdx, endIdx + 1));
      for (const p of shardPuzzles) {
        items.push({
          puzzle: p.p,
          rating: p.r
        });
      }
    }
  }

  // Calculate and store SHA-256 integrity hash for the difficulty set
  const itemsStr = items.map(item => `${item.puzzle}:${item.rating}`).join('\n');
  const integrityHash = crypto.createHash('sha256').update(itemsStr).digest('hex');
  Manifest.integrityHashes[diff] = integrityHash;

  const totalShards = Math.ceil(count / SHARD_SIZE);
  console.log(`Sharding ${diff}: ${count} puzzles, ${totalShards} shards, integrityHash: ${integrityHash}...`);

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
    fs.writeFileSync(path.join(OUT_DIR, `${diff}_${s}.ts`), shardContent);
  }
}

// Write the main manifest file
const manifestContent = `// Generated automatically. Do not edit.
export const PuzzleBankManifest = ${JSON.stringify(Manifest, null, 2)};
`;
fs.writeFileSync('src/data/PuzzleBankManifest.ts', manifestContent);

console.log("Sharding complete!");
