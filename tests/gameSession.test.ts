import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactSnapshotActionLogs,
  createBoardFromGrid,
  GAME_SESSION_SCHEMA,
  type GameSessionData,
  parseGameSession,
} from '../src/utils/gameSession';

const PUZZLE =
  '530070000600195000098000060800060003400803001700020006060000280000419005000080079';
const SOLUTION =
  '534678912672195348198342567859761423426853791713924856961537284287419635345286179';

function toGrid(value: string): number[][] {
  return Array.from({ length: 9 }, (_, row) =>
    value.slice(row * 9, row * 9 + 9).split('').map(Number),
  );
}

function validSession(): GameSessionData {
  const initialBoard = createBoardFromGrid(PUZZLE.split('').map(Number));
  return {
    board: structuredClone(initialBoard),
    initialBoard,
    difficulty: 'medium',
    solution: toGrid(SOLUTION),
    undoStack: [],
    redoStack: [],
    elapsedTime: 42,
    isPencilMode: false,
    isEraseMode: true,
    isDailyChallenge: false,
    dailyChallengeDate: null,
    actionLog: [],
    puzzleId: 'test-puzzle',
    sessionId: 'session-test',
    saveRevision: 3,
    rating: 2.1,
    schemaVersion: GAME_SESSION_SCHEMA,
  };
}

test('valid sessions are normalized and retain erase mode', () => {
  const parsed = parseGameSession(validSession());
  assert.equal(parsed.board.length, 81);
  assert.equal(parsed.isEraseMode, true);
  assert.equal(parsed.schemaVersion, GAME_SESSION_SCHEMA);
  assert.equal(parsed.solution.flat().join(''), SOLUTION);
});

test('legacy V2 sessions migrate, but future schemas are rejected', () => {
  assert.equal(
    parseGameSession({ ...validSession(), schemaVersion: 'GameSessionV2' }).schemaVersion,
    GAME_SESSION_SCHEMA,
  );
  assert.throws(
    () => parseGameSession({ ...validSession(), schemaVersion: 'GameSessionV99' }),
    /不支持的存档版本/,
  );
});

test('daily challenge identity survives midnight and invalid dates are discarded', () => {
  const daily = {
    ...validSession(),
    isDailyChallenge: true,
    dailyChallengeDate: '2026-07-26',
  };
  assert.equal(parseGameSession(daily).dailyChallengeDate, '2026-07-26');
  assert.equal(
    parseGameSession({ ...daily, dailyChallengeDate: '2026-02-30' }).dailyChallengeDate,
    null,
  );
});

test('malformed cells and invalid initial boards never enter application state', () => {
  assert.throws(() => parseGameSession({ board: Array(81).fill(null) }), /格式无效/);
  const invalid = validSession();
  invalid.initialBoard = createBoardFromGrid('1'.repeat(81).split('').map(Number));
  invalid.board = structuredClone(invalid.initialBoard);
  assert.throws(() => parseGameSession(invalid), /无解|有且仅有一个解/);
});

test('non-given initial cells are canonicalized to an empty reset state', () => {
  const raw = validSession();
  raw.initialBoard[2] = {
    ...raw.initialBoard[2],
    val: 9,
    isGiven: false,
    notes: [1, 2],
    isHintPlayed: true,
  };
  const parsed = parseGameSession(raw);
  assert.equal(parsed.initialBoard[2].val, 0);
  assert.deepEqual(parsed.initialBoard[2].notes, []);
  assert.equal(parsed.initialBoard[2].isHintPlayed, undefined);
});

test('untrusted notes, histories and numeric fields are bounded', () => {
  const raw = validSession();
  raw.board[2] = {
    ...raw.board[2],
    notes: [9, 9, 0, 3, 12],
  };
  Object.assign(raw, {
    elapsedTime: Number.MAX_SAFE_INTEGER,
    rating: Number.POSITIVE_INFINITY,
    undoStack: Array(500).fill({ vals: Array(81).fill(0), notes: Array(81).fill([]) }),
    actionLog: Array(2500).fill({
      type: 'input',
      cellIndex: 2,
      number: 4,
      timeSpent: 10,
    }),
  });

  const parsed = parseGameSession(raw);
  assert.deepEqual(parsed.board[2].notes, [3, 9]);
  assert.equal(parsed.elapsedTime, 0);
  assert.equal(parsed.rating, 0);
  assert.equal(parsed.undoStack.length, 300);
  assert.equal(parsed.actionLog.length, 2000);
});

test('untrusted histories cannot alter locked givens and are bounded before normalization', () => {
  const raw = validSession();
  const nestedActions = Array(2_000).fill({
    type: 'input',
    cellIndex: 2,
    number: 4,
    timeSpent: 10,
  });
  const maliciousSnapshot = {
    vals: Array(81).fill(0),
    notes: Array.from({ length: 81 }, () => [1, 2, 3]),
    actionLog: nestedActions,
  };
  raw.undoStack = Array(500).fill(maliciousSnapshot);
  const parsed = parseGameSession(raw);
  assert.equal(parsed.undoStack.length, 300);
  assert.equal(parsed.undoStack[0].vals[0], 5);
  assert.deepEqual(parsed.undoStack[0].notes[0], []);
  assert.ok(
    parsed.undoStack.reduce((sum, snapshot) => sum + (snapshot.actionLog?.length ?? 0), 0) <= 2_000,
  );
});

test('blank or multi-solution session boards are rejected even with a supplied solution', () => {
  const raw = validSession();
  raw.initialBoard = createBoardFromGrid(Array(81).fill(0));
  raw.board = structuredClone(raw.initialBoard);
  assert.throws(() => parseGameSession(raw), /有且仅有一个解/);
});

test('snapshot compaction drops oversized full actionLogs cleanly instead of keeping partial tails', () => {
  const makeEntry = (n: number) => ({
    type: 'input' as const,
    cellIndex: 2,
    number: (n % 9) + 1,
    prevVal: 0,
    timeSpent: 10,
  });
  const baseVals = Array(81).fill(0);
  const baseNotes = Array.from({ length: 81 }, () => [] as number[]);
  const older = {
    vals: baseVals,
    notes: baseNotes,
    actionLogLength: 1_500,
    actionLog: Array.from({ length: 1_500 }, (_, i) => makeEntry(i)),
  };
  const newer = {
    vals: baseVals,
    notes: baseNotes,
    actionLogLength: 1_200,
    actionLog: Array.from({ length: 1_200 }, (_, i) => makeEntry(i)),
  };

  const compacted = compactSnapshotActionLogs([older, newer], 2_000);
  // Newer snapshot fits wholly (1200 <= 2000), older (1500 > 800 remaining) is dropped rather than truncated to 800.
  assert.equal(compacted[1].actionLog?.length, 1_200);
  assert.equal(compacted[0].actionLog, undefined);
});

test('rejectCompleted option rejects 0-empty-cell completed boards while allowing playable imports', () => {
  // 1. All-given completed 81-clue board
  const allGiven = validSession();
  allGiven.initialBoard = createBoardFromGrid(SOLUTION.split('').map(Number));
  allGiven.board = structuredClone(allGiven.initialBoard);
  assert.throws(
    () => parseGameSession(allGiven, { rejectCompleted: true }),
    /完结棋盘|至少需要保留 1 个空格/,
  );

  // 2. Valid initial board whose current board has already filled every empty cell
  const filledCurrent = validSession();
  const solDigits = SOLUTION.split('').map(Number);
  filledCurrent.board = filledCurrent.board.map((cell, i) => ({
    ...cell,
    val: solDigits[i],
  }));
  assert.throws(
    () => parseGameSession(filledCurrent, { rejectCompleted: true }),
    /完结棋盘|至少需要保留 1 个空格/,
  );

  // 3. Playable board with at least 1 empty cell passes
  const playable = parseGameSession(validSession(), { rejectCompleted: true });
  assert.ok(playable.board.some(cell => cell.val === 0));
});
