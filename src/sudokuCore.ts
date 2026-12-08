/**
 * Sudoku Core Logic Engine (Modular TypeScript)
 * This engine is written with zero UI dependencies, making it 100% portable
 * to any environment (React Native, Flutter/Dart, Swift, Kotlin, Vanilla JS).
 */

import { getPuzzleFromDatabase, PuzzleBankManifest } from './data/puzzles';

export interface Cell {
  row: number;         // 0-8
  col: number;         // 0-8
  box: number;         // 0-8 (determined by row/3 * 3 + col/3)
  val: number;         // 0 (empty) or 1-9
  isGiven: boolean;    // Initial clue from puzzle, locked
  notes: number[];     // List of active candidate notes (1-9)
  hasConflict: boolean;// Whether this cell currently violates rules
  isGoldenResidue?: boolean; // Highlight/residue marker from replay
  isHintPlayed?: boolean;    // Flag for hint highlight in replay
  isAnswerAssistancePlayed?: boolean; // Flag for answer assistance highlight in replay
}

export type Difficulty = 'gentle' | 'easy' | 'medium' | 'hard' | 'diabolical' | 'extreme';

export interface GameState {
  board: Cell[];
  difficulty: Difficulty;
  solution: number[][]; // 9x9 grid of solved values
  rating?: number;
  puzzleId?: string;
}

export interface ActionLogEntry {
  type: 'input' | 'undo' | 'redo' | 'erase' | 'hint' | 'answer_assistance' | 'auto_notes';
  cellIndex: number;
  number: number;
  prevVal?: number;
  timeSpent: number;
  technique?: string;
}

// Full snapshot of board values and notes for robust Undo/Redo
export interface BoardSnapshot {
  vals: number[];       // 81 numbers
  notes: number[][];    // 81 arrays
  actionLogLength?: number; // Keep track of the chronological action log index!
  actionLogHead?: ActionLogEntry; // Oldest capped entry restored by Undo
  actionLogTail?: ActionLogEntry[]; // Redo-only delta removed by an undo
  actionLog?: ActionLogEntry[]; // Copy of the action log at this snapshot
}

/**
 * Calculates box index (0-8) from row and col coordinates.
 */
export function getBoxIndex(row: number, col: number): number {
  return Math.floor(row / 3) * 3 + Math.floor(col / 3);
}

/**
 * Checks if val can be placed in cell of board (only checks against isGiven or other cell values).
 * Used during generation/solving.
 */
export function isValidPlace(grid: number[][], row: number, col: number, val: number): boolean {
  for (let i = 0; i < 9; i++) {
    if (grid[row][i] === val && i !== col) return false;
    if (grid[i][col] === val && i !== row) return false;
  }
  const startRow = Math.floor(row / 3) * 3;
  const startCol = Math.floor(col / 3) * 3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const curR = startRow + r;
      const curC = startCol + c;
      if (grid[curR][curC] === val && (curR !== row || curC !== col)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Validates the shape, values, and current givens of a 9x9 Sudoku grid.
 */
export function isSudokuGridValid(grid: number[][]): boolean {
  if (!Array.isArray(grid) || grid.length !== 9) return false;
  if (grid.some(row => !Array.isArray(row) || row.length !== 9)) return false;

  for (let row = 0; row < 9; row++) {
    for (let col = 0; col < 9; col++) {
      const value = grid[row][col];
      if (!Number.isInteger(value) || value < 0 || value > 9) return false;
      if (value !== 0 && !isValidPlace(grid, row, col, value)) return false;
    }
  }
  return true;
}

const ALL_DIGITS_MASK = 0x1ff;
const MAX_SOLVER_NODES = 500_000;

function countMaskBits(mask: number): number {
  let count = 0;
  let value = mask;
  while (value !== 0) {
    value &= value - 1;
    count++;
  }
  return count;
}

/**
 * Solve a Sudoku grid using bitmask + MRV backtracking with a node budget.
 * Modifies a valid board in place. Returns true if solvable within budget.
 */
export function solveSudoku(grid: number[][]): boolean {
  if (!isSudokuGridValid(grid)) return false;
  return solveSudokuBacktrack(grid);
}

function solveSudokuBacktrack(grid: number[][], maxNodes: number = MAX_SOLVER_NODES): boolean {
  const rowMasks = Array<number>(9).fill(0);
  const colMasks = Array<number>(9).fill(0);
  const boxMasks = Array<number>(9).fill(0);
  const emptyCells: number[] = [];

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const value = grid[r][c];
      if (value === 0) {
        emptyCells.push(r * 9 + c);
        continue;
      }
      const box = getBoxIndex(r, c);
      const bit = 1 << (value - 1);
      if ((rowMasks[r] & bit) || (colMasks[c] & bit) || (boxMasks[box] & bit)) {
        return false;
      }
      rowMasks[r] |= bit;
      colMasks[c] |= bit;
      boxMasks[box] |= bit;
    }
  }

  let visitedNodes = 0;

  const search = (depth: number): boolean => {
    if (depth === emptyCells.length) return true;
    if (++visitedNodes > maxNodes) return false;

    let bestPos = depth;
    let bestCount = 10;
    for (let pos = depth; pos < emptyCells.length; pos++) {
      const idx = emptyCells[pos];
      const r = Math.floor(idx / 9);
      const c = idx % 9;
      const box = getBoxIndex(r, c);
      const candidates = ALL_DIGITS_MASK & ~(rowMasks[r] | colMasks[c] | boxMasks[box]);
      const count = countMaskBits(candidates);
      if (count < bestCount) {
        bestPos = pos;
        bestCount = count;
        if (count <= 1) break;
      }
    }

    if (bestCount === 0) return false;

    [emptyCells[depth], emptyCells[bestPos]] = [emptyCells[bestPos], emptyCells[depth]];
    const idx = emptyCells[depth];
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const box = getBoxIndex(r, c);
    let candidates = ALL_DIGITS_MASK & ~(rowMasks[r] | colMasks[c] | boxMasks[box]);

    while (candidates !== 0) {
      const bit = candidates & -candidates;
      candidates ^= bit;
      grid[r][c] = 32 - Math.clz32(bit);
      rowMasks[r] |= bit;
      colMasks[c] |= bit;
      boxMasks[box] |= bit;

      if (search(depth + 1)) return true;

      grid[r][c] = 0;
      rowMasks[r] ^= bit;
      colMasks[c] ^= bit;
      boxMasks[box] ^= bit;
    }

    [emptyCells[depth], emptyCells[bestPos]] = [emptyCells[bestPos], emptyCells[depth]];
    return false;
  };

  return search(0);
}

/**
 * Counts solutions up to a small caller-provided limit using bitmask + MRV search.
 * A return value of 2 with the default limit means "more than one".
 */
export function countSudokuSolutions(
  grid: number[][],
  limit: number = 2,
  maxNodes: number = MAX_SOLVER_NODES,
): number {
  if (!Number.isInteger(limit) || limit < 1 || !isSudokuGridValid(grid)) return 0;
  const rowMasks = Array<number>(9).fill(0);
  const colMasks = Array<number>(9).fill(0);
  const boxMasks = Array<number>(9).fill(0);
  const emptyCells: number[] = [];

  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const value = grid[r][c];
      if (value === 0) {
        emptyCells.push(r * 9 + c);
        continue;
      }
      const box = getBoxIndex(r, c);
      const bit = 1 << (value - 1);
      if ((rowMasks[r] & bit) || (colMasks[c] & bit) || (boxMasks[box] & bit)) {
        return 0;
      }
      rowMasks[r] |= bit;
      colMasks[c] |= bit;
      boxMasks[box] |= bit;
    }
  }

  let solutions = 0;
  let visitedNodes = 0;

  const search = (depth: number) => {
    if (solutions >= limit || ++visitedNodes > maxNodes) return;
    if (depth === emptyCells.length) {
      solutions++;
      return;
    }

    let bestPos = depth;
    let bestCount = 10;
    for (let pos = depth; pos < emptyCells.length; pos++) {
      const idx = emptyCells[pos];
      const r = Math.floor(idx / 9);
      const c = idx % 9;
      const box = getBoxIndex(r, c);
      const candidates = ALL_DIGITS_MASK & ~(rowMasks[r] | colMasks[c] | boxMasks[box]);
      const count = countMaskBits(candidates);
      if (count < bestCount) {
        bestPos = pos;
        bestCount = count;
        if (count <= 1) break;
      }
    }

    if (bestCount === 0) return;

    [emptyCells[depth], emptyCells[bestPos]] = [emptyCells[bestPos], emptyCells[depth]];
    const idx = emptyCells[depth];
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const box = getBoxIndex(r, c);
    let candidates = ALL_DIGITS_MASK & ~(rowMasks[r] | colMasks[c] | boxMasks[box]);

    while (candidates !== 0) {
      const bit = candidates & -candidates;
      candidates ^= bit;
      rowMasks[r] |= bit;
      colMasks[c] |= bit;
      boxMasks[box] |= bit;

      search(depth + 1);

      rowMasks[r] ^= bit;
      colMasks[c] ^= bit;
      boxMasks[box] ^= bit;
      if (solutions >= limit || visitedNodes > maxNodes) break;
    }

    [emptyCells[depth], emptyCells[bestPos]] = [emptyCells[bestPos], emptyCells[depth]];
  };

  search(0);
  return solutions;
}

function shuffleInPlace(values: number[]): number[] {
  for (let index = values.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [values[index], values[swapIndex]] = [values[swapIndex], values[index]];
  }
  return values;
}

/**
 * Generates a full solved valid Sudoku board.
 */
export function generateSolvedBoard(): number[][] {
  const grid: number[][] = Array.from({ length: 9 }, () => Array(9).fill(0));
  
  // Fill diagonal boxes first (independent) for faster backtracking initialization
  for (let b = 0; b < 9; b += 4) {
    const nums = shuffleInPlace([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    let idx = 0;
    const startRow = Math.floor(b / 3) * 3;
    const startCol = (b % 3) * 3;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        grid[startRow + r][startCol + c] = nums[idx++];
      }
    }
  }

  // Backtrack solve the rest
  solveSudoku(grid);
  return grid;
}

/**
 * Returns a new puzzle setup by pulling a pre-tested offline puzzle from the sharded database.
 */
export async function createNewPuzzle(difficulty: Difficulty, index?: number): Promise<GameState> {
  let finalIndex: number;
  const count = PuzzleBankManifest.counts[difficulty];

  if (index !== undefined && index >= 0 && index < count) {
    finalIndex = index;
  } else {
    // History buffer: avoid last 50 selected indices for this difficulty
    const recentKey = `sudoku_recent_${difficulty}`;
    let recentIds: number[] = [];
    try {
      const stored = localStorage.getItem(recentKey);
      if (stored) {
        recentIds = JSON.parse(stored);
        if (!Array.isArray(recentIds)) recentIds = [];
      }
    } catch (e) {
      recentIds = [];
    }

    let attempts = 0;
    do {
      finalIndex = Math.floor(Math.random() * count);
      attempts++;
    } while (recentIds.includes(finalIndex) && attempts < 100);

    recentIds.push(finalIndex);
    if (recentIds.length > 50) {
      recentIds.shift();
    }
    try {
      localStorage.setItem(recentKey, JSON.stringify(recentIds));
    } catch (e) {
      // Ignore storage error
    }
  }

  const basePuzzle = await getPuzzleFromDatabase(difficulty, finalIndex);
  
  const board: Cell[] = [];
  for (let idx = 0; idx < 81; idx++) {
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const val = basePuzzle.grid[idx];
    board.push({
      row: r,
      col: c,
      box: getBoxIndex(r, c),
      val: val,
      isGiven: val !== 0,
      notes: [],
      hasConflict: false
    });
  }
  
  // Reshape flat 81 solution into 9x9 grid
  const solution: number[][] = [];
  for (let r = 0; r < 9; r++) {
    solution.push(basePuzzle.solution.slice(r * 9, r * 9 + 9));
  }
  
  return {
    board,
    difficulty,
    solution,
    rating: basePuzzle.rating,
    puzzleId: basePuzzle.id
  };
}

/**
 * Re-runs visual conflict validation on the current board cells.
 * A cell has conflict if its value exists elsewhere in its row, column, or 3x3 box.
 */
export function runConflictDetection(board: Cell[]): Cell[] {
  const checkedBoard = board.map(cell => ({
    ...cell,
    notes: [...cell.notes],
    hasConflict: false
  }));
  
  for (let i = 0; i < 81; i++) {
    const c1 = checkedBoard[i];
    if (!c1) continue;
    if (c1.val === 0) continue;
    
    for (let j = i + 1; j < 81; j++) {
      const c2 = checkedBoard[j];
      if (!c2) continue;
      if (c2.val === 0) continue;
      
      if (c1.val === c2.val) {
        // Check row, col, or box match
        if (c1.row === c2.row || c1.col === c2.col || c1.box === c2.box) {
          c1.hasConflict = true;
          c2.hasConflict = true;
        }
      }
    }
  }
  return checkedBoard;
}

/**
 * Re-evaluates standard count of remaining numbers needed on the board.
 * Normally, we need 9 of each number (1-9).
 * Returns an array index 0 mapping to count of numbers left (1 to 9).
 */
export function getRemainingCounts(board: Cell[]): number[] {
  const counts = Array(10).fill(9); // Index 0 is ignored, 1-9 start with 9
  board.forEach(c => {
    if (c.val >= 1 && c.val <= 9) {
      counts[c.val]--;
    }
  });
  return counts;
}

/**
 * Automatically computes all valid candidate notes for all empty cells
 * based on peers in row, column, and 3x3 box.
 */
export function computeAutoNotes(board: Cell[]): Cell[] {
  return board.map(cell => {
    if (cell.val !== 0) return { ...cell };

    const peerValues = new Set<number>();
    for (const peer of board) {
      if (peer.val !== 0) {
        if (peer.row === cell.row || peer.col === cell.col || peer.box === cell.box) {
          peerValues.add(peer.val);
        }
      }
    }

    const autoNotes: number[] = [];
    for (let num = 1; num <= 9; num++) {
      if (!peerValues.has(num)) {
        autoNotes.push(num);
      }
    }

    return {
      ...cell,
      notes: autoNotes.sort((a, b) => a - b)
    };
  });
}
