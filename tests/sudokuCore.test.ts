import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAutoNotes,
  countSudokuSolutions,
  generateSolvedBoard,
  getBoxIndex,
  getRemainingCounts,
  isSudokuGridValid,
  runConflictDetection,
  solveSudoku,
  type Cell,
} from '../src/sudokuCore';
import { createBoardFromGrid } from '../src/utils/gameSession';

const PUZZLE =
  '530070000600195000098000060800060003400803001700020006060000280000419005000080079';
const SOLUTION =
  '534678912672195348198342567859761423426853791713924856961537284287419635345286179';

function toGrid(value: string): number[][] {
  return Array.from({ length: 9 }, (_, row) =>
    value.slice(row * 9, row * 9 + 9).split('').map(Number),
  );
}

test('box indices cover the standard 3x3 layout', () => {
  assert.equal(getBoxIndex(0, 0), 0);
  assert.equal(getBoxIndex(4, 4), 4);
  assert.equal(getBoxIndex(8, 8), 8);
});

test('solver rejects conflicting completed boards and solves a valid puzzle', () => {
  const invalid = toGrid('1'.repeat(81));
  assert.equal(isSudokuGridValid(invalid), false);
  assert.equal(solveSudoku(invalid), false);

  const grid = toGrid(PUZZLE);
  assert.equal(solveSudoku(grid), true);
  assert.equal(grid.flat().join(''), SOLUTION);
});

test('solution counter distinguishes unique and non-unique boards', () => {
  assert.equal(countSudokuSolutions(toGrid(PUZZLE)), 1);
  assert.equal(countSudokuSolutions(toGrid('0'.repeat(81))), 2);
});

test('generated solved boards are valid and complete', () => {
  const generated = generateSolvedBoard();
  assert.equal(isSudokuGridValid(generated), true);
  assert.equal(generated.flat().every(value => value >= 1 && value <= 9), true);
});

test('conflict detection is immutable and marks both peers', () => {
  const board = createBoardFromGrid(Array(81).fill(0));
  board[0] = { ...board[0], val: 7 };
  board[1] = { ...board[1], val: 7 };
  const before = structuredClone(board) as Cell[];
  const checked = runConflictDetection(board);

  assert.deepEqual(board, before);
  assert.equal(checked[0].hasConflict, true);
  assert.equal(checked[1].hasConflict, true);
  assert.equal(getRemainingCounts(checked)[7], 7);
});

test('computeAutoNotes computes legal candidates without mutating source board', () => {
  const board = createBoardFromGrid(PUZZLE.split('').map(Number));
  const before = structuredClone(board) as Cell[];
  const noted = computeAutoNotes(board);

  assert.deepEqual(board, before);
  // Given cell (0,0) = 5 keeps empty notes
  assert.deepEqual(noted[0].notes, []);
  // Empty cell (0,2): row 0 has {5,3,7}, col 2 has {8}, box 0 has {5,3,6,9,8} -> {1,2,4}
  assert.deepEqual(noted[2].notes, [1, 2, 4]);
});

test('MRV bitmask solver handles 17-clue anti-backtracking puzzle quickly and uniquely', () => {
  const antiBacktrack17 =
    '000000010400000000020000000000050407008000300001090000300400200050100000000806000';
  const start = performance.now();
  const count = countSudokuSolutions(toGrid(antiBacktrack17), 2);
  const grid = toGrid(antiBacktrack17);
  const solved = solveSudoku(grid);
  const elapsedMs = performance.now() - start;

  assert.equal(count, 1);
  assert.equal(solved, true);
  assert.equal(isSudokuGridValid(grid), true);
  assert.equal(grid.flat().every(v => v >= 1 && v <= 9), true);
  assert.ok(elapsedMs < 2000, `Expected MRV solver < 2000ms, took ${elapsedMs.toFixed(1)}ms`);
});
