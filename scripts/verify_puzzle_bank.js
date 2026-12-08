import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const readArg = name => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const SHARDS_DIR = path.resolve(readArg('--shards-dir') || 'src/data/shards');
const ManifestPath = path.resolve(readArg('--manifest-path') || 'src/data/PuzzleBankManifest.ts');

if (!fs.existsSync(ManifestPath)) {
  console.error("Error: Manifest file missing!");
  process.exit(1);
}

// Read manifest
const manifestStr = fs.readFileSync(ManifestPath, 'utf8');
const PuzzleBankManifest = JSON.parse(
  manifestStr.substring(manifestStr.indexOf('{'), manifestStr.lastIndexOf('}') + 1)
);

const difficulties = ['gentle', 'easy', 'medium', 'hard', 'diabolical', 'extreme'];
const expectedCounts = {
  gentle: 16000,
  easy: 8000,
  medium: 7875,
  hard: 6400,
  diabolical: 2500,
  extreme: 1500,
};
for (const diff of difficulties) {
  if (PuzzleBankManifest.counts[diff] !== expectedCounts[diff]) {
    console.error(
      `Error: Manifest count for ${diff} is ${PuzzleBankManifest.counts[diff]}; expected ${expectedCounts[diff]}`,
    );
    process.exit(1);
  }
}
const totalTarget = Object.values(expectedCounts).reduce((a, b) => a + b, 0);

console.log(`Starting full validation of ${totalTarget} puzzles...`);

const boardSet = new Set();
let totalProcessed = 0;

const counts = {
  gentle: 0,
  easy: 0,
  medium: 0,
  hard: 0,
  diabolical: 0,
  extreme: 0
};

// Backtracking solver to check unique solution
function checkSolutions(grid) {
  const rowMasks = Array(9).fill(0);
  const columnMasks = Array(9).fill(0);
  const boxMasks = Array(9).fill(0);
  const emptyCells = [];

  for (let index = 0; index < 81; index++) {
    const value = grid[index];
    if (value === 0) {
      emptyCells.push(index);
      continue;
    }
    const r = Math.floor(index / 9);
    const c = index % 9;
    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    const bit = 1 << (value - 1);
    if ((rowMasks[r] & bit) || (columnMasks[c] & bit) || (boxMasks[b] & bit)) {
      return 0; // Conflicting clues
    }
    rowMasks[r] |= bit;
    columnMasks[c] |= bit;
    boxMasks[b] |= bit;
  }

  let solutionsFound = 0;
  const tempGrid = [...grid];

  function search(depth) {
    if (depth === emptyCells.length) {
      solutionsFound++;
      return solutionsFound < 2; // Keep searching unless we found 2 solutions
    }

    // MRV heuristic
    let bestPosition = depth;
    let bestCandidateCount = 10;
    for (let position = depth; position < emptyCells.length; position++) {
      const index = emptyCells[position];
      const r = Math.floor(index / 9);
      const c = index % 9;
      const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
      const candidates = 0x1ff & ~(rowMasks[r] | columnMasks[c] | boxMasks[b]);
      
      // count bits
      let cCount = 0;
      let temp = candidates;
      while (temp !== 0) {
        temp &= temp - 1;
        cCount++;
      }
      
      if (cCount < bestCandidateCount) {
        bestPosition = position;
        bestCandidateCount = cCount;
        if (cCount <= 1) break;
      }
    }

    if (bestCandidateCount === 0) return true;

    const saved = emptyCells[depth];
    emptyCells[depth] = emptyCells[bestPosition];
    emptyCells[bestPosition] = saved;

    const index = emptyCells[depth];
    const r = Math.floor(index / 9);
    const c = index % 9;
    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    let candidates = 0x1ff & ~(rowMasks[r] | columnMasks[c] | boxMasks[b]);

    while (candidates !== 0) {
      const bit = candidates & -candidates;
      candidates ^= bit;
      const val = 32 - Math.clz32(bit);
      
      tempGrid[index] = val;
      rowMasks[r] |= bit;
      columnMasks[c] |= bit;
      boxMasks[b] |= bit;

      if (!search(depth + 1)) return false; // Early stop if solutions >= 2

      tempGrid[index] = 0;
      rowMasks[r] ^= bit;
      columnMasks[c] ^= bit;
      boxMasks[b] ^= bit;
    }

    emptyCells[bestPosition] = emptyCells[depth];
    emptyCells[depth] = saved;
    return true;
  }

  search(0);
  return solutionsFound;
}

// 180° Rotational symmetry check
function checkRotationalSymmetry(grid) {
  for (let i = 0; i < 41; i++) {
    const mirrorIdx = 80 - i;
    const isGivenCurrent = grid[i] !== 0;
    const isGivenMirror = grid[mirrorIdx] !== 0;
    if (isGivenCurrent !== isGivenMirror) {
      return false;
    }
  }
  return true;
}

for (const diff of difficulties) {
  const targetCount = expectedCounts[diff];
  const shardSize = 512;
  const totalShards = Math.ceil(targetCount / shardSize);
  
  const ratingRange = PuzzleBankManifest.ratingRanges[diff];
  const minR = Math.round(ratingRange[0] * 10);
  const maxR = Math.round(ratingRange[1] * 10);

  console.log(`Verifying difficulty: ${diff} (Target: ${targetCount}, Rating: ${ratingRange[0]}-${ratingRange[1]})...`);

  const difficultyPuzzles = [];

  for (let s = 0; s < totalShards; s++) {
    const shardPath = path.join(SHARDS_DIR, `${diff}_${s}.ts`);
    if (!fs.existsSync(shardPath)) {
      console.error(`Error: Shard file ${shardPath} is missing!`);
      process.exit(1);
    }
    
    const content = fs.readFileSync(shardPath, 'utf8');
    // Extract JSON array of puzzles
    const startIdx = content.indexOf('[');
    const endIdx = content.lastIndexOf(']');
    const puzzles = JSON.parse(content.substring(startIdx, endIdx + 1));
    
    for (let i = 0; i < puzzles.length; i++) {
      const puzzle = puzzles[i];
      const index = s * shardSize + i;
      
      // A. Quantity and format check
      if (
        !puzzle ||
        typeof puzzle.p !== 'string' ||
        !/^[0-9]{81}$/.test(puzzle.p)
      ) {
        console.error(`Error at ${diff} #${index}: puzzle must contain exactly 81 ASCII digits`);
        process.exit(1);
      }
      if (!Number.isFinite(puzzle.r) || !Number.isInteger(puzzle.r)) {
        console.error(`Error at ${diff} #${index}: rating must be a finite integer`);
        process.exit(1);
      }
      difficultyPuzzles.push({
        puzzle: puzzle.p,
        rating: puzzle.r
      });
      
      // B. Clue count and symmetrical validation
      let clueCount = 0;
      const grid = [];
      for (let c = 0; c < 81; c++) {
        const val = puzzle.p.charCodeAt(c) - 48;
        grid.push(val);
        if (val !== 0) clueCount++;
      }
      
      let minClues, maxClues;
      if (diff === 'gentle') {
        minClues = 41;
        maxClues = 61;
      } else if (diff === 'easy') {
        minClues = 31;
        maxClues = 51;
      } else if (diff === 'medium') {
        minClues = 26;
        maxClues = 41;
      } else {
        minClues = 26;
        maxClues = 29;
      }

      if (clueCount < minClues || clueCount > maxClues) {
        console.error(`Error at ${diff} #${index}: Clue count must be ${minClues}-${maxClues} (got ${clueCount})`);
        process.exit(1);
      }
      
      const needSymmetry = (diff === 'hard' || diff === 'diabolical' || diff === 'extreme');
      if (needSymmetry && !checkRotationalSymmetry(grid)) {
        console.error(`Error at ${diff} #${index}: Puzzle does not have 180-degree rotational symmetry`);
        process.exit(1);
      }

      // C. Cross-difficulty duplicate check
      if (boardSet.has(puzzle.p)) {
        console.error(`Error at ${diff} #${index}: Duplicate board layout detected!`);
        process.exit(1);
      }
      boardSet.add(puzzle.p);

      // D. Solution uniqueness and clue consistency check
      const solutionsCount = checkSolutions(grid);
      if (solutionsCount !== 1) {
        console.error(`Error at ${diff} #${index}: Puzzle has ${solutionsCount} solutions (must be unique solution!)`);
        process.exit(1);
      }

      // E. Rating range check
      if (puzzle.r < minR || puzzle.r > maxR) {
        console.error(`Error at ${diff} #${index}: Rating ${puzzle.r / 10} is outside expected range ${minR / 10}-${maxR / 10}`);
        process.exit(1);
      }

      counts[diff]++;
      totalProcessed++;
    }
  }

  if (counts[diff] !== targetCount) {
    console.error(`Error: Difficulty ${diff} has ${counts[diff]} puzzles, expected ${targetCount}`);
    process.exit(1);
  }

  // Calculate and verify SHA-256 integrity hash
  const itemsStr = difficultyPuzzles.map(item => `${item.puzzle}:${item.rating}`).join('\n');
  const actualHash = crypto.createHash('sha256').update(itemsStr).digest('hex');
  const expectedHash = PuzzleBankManifest.integrityHashes ? PuzzleBankManifest.integrityHashes[diff] : null;

  if (!expectedHash) {
    console.error(`Error: Expected integrity hash for ${diff} is missing from Manifest!`);
    process.exit(1);
  }

  if (actualHash !== expectedHash) {
    console.error(`Error: Integrity hash mismatch for ${diff}!`);
    console.error(`Expected: ${expectedHash}`);
    console.error(`Actual:   ${actualHash}`);
    process.exit(1);
  } else {
    console.log(`- Integrity validation passed for ${diff} (hash: ${actualHash})`);
  }
}

if (totalProcessed !== totalTarget) {
  console.error(`Error: Total processed puzzles ${totalProcessed} does not match expected ${totalTarget}`);
  process.exit(1);
}

console.log("-----------------------------------------");
console.log(`✅ Success! All ${totalProcessed} puzzles validated successfully!`);
console.log(`- Total unique grids: ${boardSet.size} (100% Unique)`);
console.log("- Quantity matching: 100%");
console.log("- Rotational symmetry: 100%");
console.log("- Uniqueness & Consistency: 100%");
console.log("-----------------------------------------");
