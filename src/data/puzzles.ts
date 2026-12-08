import type { Difficulty } from '../sudokuCore';
import { PuzzleBankManifest } from './PuzzleBankManifest';

export { PuzzleBankManifest };

const PUZZLE_LENGTH = 81;
const ALL_DIGITS_MASK = 0x1ff;

export interface PuzzleDefinition {
  id: string; // bankVersion:difficulty:index
  difficulty: Difficulty;
  grid: number[];
  solution: number[];
  rating: number; // e.g. 4.7
}

function getBoxIndex(index: number): number {
  const row = Math.floor(index / 9);
  const column = index % 9;
  return Math.floor(row / 3) * 3 + Math.floor(column / 3);
}

/** Count bits in a number */
function countBits(value: number): number {
  let count = 0;
  while (value !== 0) {
    value &= value - 1;
    count++;
  }
  return count;
}

/** Solve a validated curated puzzle with deterministic MRV backtracking. */
export function solveGrid(initialGrid: number[]): number[] {
  if (!Array.isArray(initialGrid) || initialGrid.length !== PUZZLE_LENGTH) {
    throw new RangeError(`Curated puzzle must have exactly ${PUZZLE_LENGTH} cells`);
  }
  const grid = [...initialGrid];
  const rowMasks = Array(9).fill(0) as number[];
  const columnMasks = Array(9).fill(0) as number[];
  const boxMasks = Array(9).fill(0) as number[];
  const emptyCells: number[] = [];

  for (let index = 0; index < PUZZLE_LENGTH; index++) {
    const value = grid[index];
    if (!Number.isInteger(value) || value < 0 || value > 9) {
      throw new RangeError(`Curated puzzle has invalid cell value at ${index}: ${String(value)}`);
    }
    if (value === 0) {
      emptyCells.push(index);
      continue;
    }

    const row = Math.floor(index / 9);
    const column = index % 9;
    const box = getBoxIndex(index);
    const bit = 1 << (value - 1);
    if ((rowMasks[row] & bit) || (columnMasks[column] & bit) || (boxMasks[box] & bit)) {
      throw new Error(`Curated puzzle has conflicting givens at cell ${index}`);
    }
    rowMasks[row] |= bit;
    columnMasks[column] |= bit;
    boxMasks[box] |= bit;
  }

  const search = (depth: number): boolean => {
    if (depth === emptyCells.length) return true;

    let bestPosition = depth;
    let bestCandidateCount = 10;
    for (let position = depth; position < emptyCells.length; position++) {
      const index = emptyCells[position];
      const row = Math.floor(index / 9);
      const column = index % 9;
      const box = getBoxIndex(index);
      const candidates = ALL_DIGITS_MASK & ~(rowMasks[row] | columnMasks[column] | boxMasks[box]);
      const candidateCount = countBits(candidates);
      if (candidateCount < bestCandidateCount) {
        bestPosition = position;
        bestCandidateCount = candidateCount;
        if (candidateCount <= 1) break;
      }
    }

    if (bestCandidateCount === 0) return false;

    [emptyCells[depth], emptyCells[bestPosition]] = [emptyCells[bestPosition], emptyCells[depth]];
    const index = emptyCells[depth];
    const row = Math.floor(index / 9);
    const column = index % 9;
    const box = getBoxIndex(index);
    let candidates = ALL_DIGITS_MASK & ~(rowMasks[row] | columnMasks[column] | boxMasks[box]);

    while (candidates !== 0) {
      const bit = candidates & -candidates;
      candidates ^= bit;
      grid[index] = 32 - Math.clz32(bit);
      rowMasks[row] |= bit;
      columnMasks[column] |= bit;
      boxMasks[box] |= bit;

      if (search(depth + 1)) return true;

      grid[index] = 0;
      rowMasks[row] ^= bit;
      columnMasks[column] ^= bit;
      boxMasks[box] ^= bit;
    }

    [emptyCells[depth], emptyCells[bestPosition]] = [emptyCells[bestPosition], emptyCells[depth]];
    return false;
  };

  if (!search(0)) {
    throw new Error('Curated puzzle has no solution');
  }
  return grid;
}

const SHARD_SIZE = 512;

export async function getPuzzleFromDatabase(
  difficulty: Difficulty,
  index: number,
): Promise<PuzzleDefinition> {
  const count = PuzzleBankManifest.counts[difficulty];
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError(
      `Puzzle index ${index} is outside ${difficulty} bank (0-${count - 1})`,
    );
  }

  const shardIndex = Math.floor(index / SHARD_SIZE);
  const puzzleIndexInShard = index % SHARD_SIZE;

  const modulePath = `./shards/${difficulty}_${shardIndex}.ts`;
  const { shardModules } = await import('./shardModules');
  const loader = shardModules[modulePath];
  if (!loader) {
    throw new Error(`题目加载失败，找不到分片: ${modulePath}`);
  }

  const shard = (await loader()) as { puzzles: Array<{ p: string; r: number }> };
  const puzzleData = shard.puzzles[puzzleIndexInShard];
  if (!puzzleData || typeof puzzleData.p !== 'string' || !Number.isFinite(puzzleData.r)) {
    throw new Error(`题目分片数据损坏: ${modulePath} #${puzzleIndexInShard}`);
  }
  const grid = Array.from(puzzleData.p).map(char => parseInt(char, 10));
  const solution = solveGrid(grid);

  return {
    id: `${PuzzleBankManifest.version}:${difficulty}:${index}`,
    difficulty,
    grid,
    solution,
    rating: puzzleData.r / 10
  };
}
