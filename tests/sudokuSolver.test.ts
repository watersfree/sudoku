import assert from 'node:assert/strict';
import test from 'node:test';
import { solveSudoku } from '../src/sudokuCore';
import {
  isBoardValid,
  solveWithLogicalSteps,
} from '../src/utils/sudokuSolver';

type LogicalSolutionResult = ReturnType<typeof solveWithLogicalSteps>;

const PUZZLE_STR =
  '530070000600195000098000060800060003400803001700020006060000280000419005000080079';
const SOLUTION_STR =
  '534678912672195348198342567859761423426853791713924856961537284287419635345286179';

// Real puzzles from puzzle bank shards requiring specific deduction techniques
const PUZZLE_HIDDEN_SINGLE =
  '000000000000000278001785096510003020074000030000060050302108005007600483698054010';
const PUZZLE_LOCKED_CANDIDATES =
  '000000000000000530000251809070000010020003600396080004100809003800700160600000000';
const PUZZLE_NAKED_PAIR =
  '000802300400000050007000129090405001001000500600903040534000700010000002002304000';
const PUZZLE_X_WING =
  '009006070802901000000003052638000010000000000040000386520300000000502608080100700';
const PUZZLE_STUCK_MINIMAL =
  '800000000003600000070090200050007000000045700000100030001000068008500010090000400';

const PUZZLE_GRID = PUZZLE_STR.split('').map(Number);
const SOLUTION_GRID = SOLUTION_STR.split('').map(Number);

function transposeGrid(grid: number[]): number[] {
  const out = Array(81).fill(0);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      out[c * 9 + r] = grid[r * 9 + c];
    }
  }
  return out;
}

function assertStepsSoundAgainstSolution(grid: number[], result: LogicalSolutionResult): void {
  const expected2D = Array.from({ length: 9 }, (_, r) => grid.slice(r * 9, r * 9 + 9));
  assert.equal(solveSudoku(expected2D), true, 'Test puzzle must be solvable');
  const trueSolution = expected2D.flat();

  assert.equal(result.solution.length, 81, 'Solver should return complete 81-cell solution');
  assert.equal(isBoardValid(result.solution), true, 'Returned solution must be valid');
  assert.deepEqual(result.solution, trueSolution, 'Returned solution must match unique solution');

  for (const step of result.steps) {
    if (step.finalCell !== undefined && step.finalVal !== undefined) {
      assert.equal(
        step.finalVal,
        trueSolution[step.finalCell],
        `Step "${step.technique}" filled wrong digit at cell ${step.finalCell}`,
      );
    }
    if (step.eliminations) {
      for (const elim of step.eliminations) {
        assert.notEqual(
          elim.val,
          trueSolution[elim.cellIndex],
          `Step "${step.technique}" erroneously eliminated true digit ${elim.val} at cell ${elim.cellIndex}`,
        );
      }
    }
  }
}

test('isBoardValid correctly validates boards', () => {
  assert.equal(isBoardValid(Array(81).fill(0)), true);
  assert.equal(isBoardValid(SOLUTION_GRID), true);
  assert.equal(isBoardValid(PUZZLE_GRID), true);

  const rowConflict = [...SOLUTION_GRID];
  rowConflict[1] = rowConflict[0];
  assert.equal(isBoardValid(rowConflict), false);

  const colConflict = [...SOLUTION_GRID];
  colConflict[9] = colConflict[0];
  assert.equal(isBoardValid(colConflict), false);

  const boxConflict = [...SOLUTION_GRID];
  boxConflict[10] = boxConflict[0];
  assert.equal(isBoardValid(boxConflict), false);
});

test('solveWithLogicalSteps handles invalid, unsolvable, and mismatched-solution boards immediately', () => {
  // 1. Direct rule conflict
  const invalidGrid = [...SOLUTION_GRID];
  invalidGrid[1] = invalidGrid[0];
  const res = solveWithLogicalSteps(invalidGrid);
  assert.equal(res.solved, false);
  assert.equal(res.status, 'invalid');
  assert.equal(res.steps.length, 0);
  assert.equal(res.solution.length, 0);

  // 2. No direct duplicate conflicts, yet mathematically unsolvable (cell (0,0) has 0 candidates)
  const unsolvableValidGivens = Array(81).fill(0);
  unsolvableValidGivens[1] = 1;
  unsolvableValidGivens[2] = 2;
  unsolvableValidGivens[3] = 3;
  unsolvableValidGivens[4] = 4;
  unsolvableValidGivens[5] = 5;
  unsolvableValidGivens[9] = 6;
  unsolvableValidGivens[18] = 7;
  unsolvableValidGivens[27] = 8;
  unsolvableValidGivens[36] = 9;
  assert.equal(isBoardValid(unsolvableValidGivens), true);
  const unsolvableRes = solveWithLogicalSteps(unsolvableValidGivens);
  assert.equal(unsolvableRes.solved, false);
  assert.equal(unsolvableRes.status, 'invalid');

  // 3. Valid non-conflicting wrong entry contradicting known unique solutionGrid
  const wrongEntryGrid = [...PUZZLE_GRID];
  // Cell 2 true answer is 4; placing 2 has no immediate peer conflict in PUZZLE_GRID
  wrongEntryGrid[2] = 2;
  assert.equal(isBoardValid(wrongEntryGrid), true);
  const mismatchedRes = solveWithLogicalSteps(wrongEntryGrid, SOLUTION_GRID);
  assert.equal(mismatchedRes.solved, false);
  assert.equal(mismatchedRes.status, 'invalid');
});

test('solveWithLogicalSteps solves full puzzle with sound step-by-step logic', () => {
  const result = solveWithLogicalSteps(PUZZLE_GRID, SOLUTION_GRID);
  assert.equal(result.solved, true);
  assert.equal(result.status, 'solved');
  assert.ok(result.steps.length > 0, 'Should have deduction steps');
  assertStepsSoundAgainstSolution(PUZZLE_GRID, result);

  for (const step of result.steps) {
    assert.ok(step.technique.length > 0);
    assert.ok(step.description.length > 0);
    assert.ok(Array.isArray(step.focusCells));
  }
});

test('detects Naked Single technique soundly', () => {
  const grid = [...SOLUTION_GRID];
  const targetIdx = 0;
  const expectedVal = grid[targetIdx];
  grid[targetIdx] = 0;

  const result = solveWithLogicalSteps(grid);
  assert.equal(result.solved, true);
  assertStepsSoundAgainstSolution(grid, result);
  const nakedSingleStep = result.steps.find(s => s.technique === 'Naked Single');
  assert.ok(nakedSingleStep, 'Should find Naked Single step');
  assert.equal(nakedSingleStep?.finalCell, targetIdx);
  assert.equal(nakedSingleStep?.finalVal, expectedVal);
});

test('detects Hidden Single technique soundly', () => {
  const grid = PUZZLE_HIDDEN_SINGLE.split('').map(Number);
  const result = solveWithLogicalSteps(grid);
  assertStepsSoundAgainstSolution(grid, result);
  const hiddenSingles = result.steps.filter(s => s.technique === 'Hidden Single');
  assert.ok(hiddenSingles.length > 0, 'Should encounter Hidden Single steps');
  assert.ok(hiddenSingles[0].description.includes('隐蔽唯一数'));
  assert.ok(hiddenSingles[0].finalVal !== undefined);
  assert.ok(hiddenSingles[0].finalCell !== undefined);
});

test('detects Locked Candidates (Pointing) technique soundly', () => {
  const grid = PUZZLE_LOCKED_CANDIDATES.split('').map(Number);
  const result = solveWithLogicalSteps(grid);
  assertStepsSoundAgainstSolution(grid, result);
  const lockedCandidates = result.steps.filter(s => s.technique === 'Locked Candidates');
  assert.ok(lockedCandidates.length > 0, 'Should encounter Locked Candidates steps');
  assert.ok(lockedCandidates[0].description.includes('基础区块排除 (Pointing)'));
  assert.ok(lockedCandidates[0].eliminations && lockedCandidates[0].eliminations.length > 0);
});

test('detects Naked Pair technique soundly', () => {
  const grid = PUZZLE_NAKED_PAIR.split('').map(Number);
  const result = solveWithLogicalSteps(grid);
  assertStepsSoundAgainstSolution(grid, result);
  const nakedPairs = result.steps.filter(s => s.technique === 'Naked Pair');
  assert.ok(nakedPairs.length > 0, 'Should encounter Naked Pair steps');
  assert.ok(nakedPairs[0].description.includes('显性数对'));
  assert.equal(nakedPairs[0].focusCells.length, 2);
  assert.ok(nakedPairs[0].eliminations && nakedPairs[0].eliminations.length > 0);
});

test('detects both row-based and column-based X-Wing techniques soundly', () => {
  const rowGrid = PUZZLE_X_WING.split('').map(Number);
  const rowResult = solveWithLogicalSteps(rowGrid);
  assertStepsSoundAgainstSolution(rowGrid, rowResult);
  const rowXWings = rowResult.steps.filter(s => s.technique === 'X-Wing');
  assert.ok(rowXWings.length > 0, 'Should encounter row-based X-Wing steps');
  assert.ok(rowXWings[0].description.includes('高阶技法 X-Wing'));
  assert.equal(rowXWings[0].focusCells.length, 4);
  assert.ok(rowXWings[0].eliminations && rowXWings[0].eliminations.length > 0);

  const colGrid = transposeGrid(rowGrid);
  const colResult = solveWithLogicalSteps(colGrid);
  assertStepsSoundAgainstSolution(colGrid, colResult);
  const colXWings = colResult.steps.filter(s => s.technique === 'X-Wing');
  assert.ok(colXWings.length > 0, 'Should encounter column-based X-Wing steps on transposed grid');
  assert.equal(colXWings[0].focusCells.length, 4);
  assert.ok(colXWings[0].eliminations && colXWings[0].eliminations.length > 0);
});

test('reports stuck status with valid fallback solution on ultra-hard puzzle beyond X-Wing', () => {
  const grid = PUZZLE_STUCK_MINIMAL.split('').map(Number);
  const result = solveWithLogicalSteps(grid);
  assert.equal(result.solved, false);
  assert.equal(result.status, 'stuck');
  assertStepsSoundAgainstSolution(grid, result);
});
