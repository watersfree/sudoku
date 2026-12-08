import {
  ActionLogEntry,
  BoardSnapshot,
  Cell,
  Difficulty,
  countSudokuSolutions,
  getBoxIndex,
  isSudokuGridValid,
  runConflictDetection,
  solveSudoku,
} from '../sudokuCore';

export const GAME_SESSION_SCHEMA = 'GameSessionV4';
export const MAX_ACTION_LOG_ENTRIES = 2_000;
export const MAX_UNDO_SNAPSHOTS = 300;
export const MAX_SNAPSHOT_ACTION_ENTRIES = 2_000;

const DIFFICULTIES: Difficulty[] = [
  'gentle',
  'easy',
  'medium',
  'hard',
  'diabolical',
  'extreme',
];

const ACTION_TYPES = new Set<ActionLogEntry['type']>([
  'input',
  'undo',
  'redo',
  'erase',
  'hint',
  'answer_assistance',
  'auto_notes',
]);

export interface GameSessionData {
  board: Cell[];
  initialBoard: Cell[];
  difficulty: Difficulty;
  solution: number[][];
  undoStack: BoardSnapshot[];
  redoStack: BoardSnapshot[];
  elapsedTime: number;
  isPencilMode: boolean;
  isEraseMode: boolean;
  isDailyChallenge: boolean;
  dailyChallengeDate: string | null;
  actionLog: ActionLogEntry[];
  puzzleId: string;
  sessionId: string;
  saveRevision: number;
  rating: number;
  bankVersion?: string;
  schemaVersion: typeof GAME_SESSION_SCHEMA;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readInteger(value: unknown, min: number, max: number, fallback: number): number {
  return Number.isInteger(value) && Number(value) >= min && Number(value) <= max
    ? Number(value)
    : fallback;
}

function normalizeNotes(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    value
      .filter(note => Number.isInteger(note) && Number(note) >= 1 && Number(note) <= 9)
      .map(Number),
  )].sort((a, b) => a - b);
}

export function createBoardFromGrid(grid: number[]): Cell[] {
  if (grid.length !== 81 || grid.some(value => !Number.isInteger(value) || value < 0 || value > 9)) {
    throw new Error('棋盘必须包含 81 个 0 至 9 的整数');
  }
  return grid.map((value, index) => {
    const row = Math.floor(index / 9);
    const col = index % 9;
    return {
      row,
      col,
      box: getBoxIndex(row, col),
      val: value,
      isGiven: value !== 0,
      notes: [],
      hasConflict: false,
    };
  });
}

function normalizeBoard(value: unknown, label: string): Cell[] {
  if (!Array.isArray(value) || value.length !== 81) {
    throw new Error(`${label}必须包含 81 个格子`);
  }

  const cells = value.map((rawCell, index): Cell => {
    if (!isRecord(rawCell)) {
      throw new Error(`${label}第 ${index + 1} 格格式无效`);
    }
    const row = Math.floor(index / 9);
    const col = index % 9;
    const val = readInteger(rawCell.val, 0, 9, -1);
    if (val === -1) {
      throw new Error(`${label}第 ${index + 1} 格的数字必须为 0 至 9`);
    }

    return {
      row,
      col,
      box: getBoxIndex(row, col),
      val,
      isGiven: rawCell.isGiven === true && val !== 0,
      notes: normalizeNotes(rawCell.notes),
      hasConflict: false,
      ...(rawCell.isGoldenResidue === true ? { isGoldenResidue: true } : {}),
      ...(rawCell.isHintPlayed === true ? { isHintPlayed: true } : {}),
      ...(rawCell.isAnswerAssistancePlayed === true ? { isAnswerAssistancePlayed: true } : {}),
    };
  });

  return runConflictDetection(cells);
}

function normalizeSnapshot(
  value: unknown,
  initialBoard: Cell[],
  actionBudget: { remaining: number },
): BoardSnapshot | null {
  if (!isRecord(value) || !Array.isArray(value.vals) || value.vals.length !== 81) return null;
  if (value.vals.some(cell => !Number.isInteger(cell) || Number(cell) < 0 || Number(cell) > 9)) return null;
  if (!Array.isArray(value.notes) || value.notes.length !== 81) return null;

  const vals = value.vals.map(Number);
  const notes = value.notes.map(normalizeNotes);
  for (let index = 0; index < initialBoard.length; index++) {
    if (initialBoard[index].isGiven) {
      vals[index] = initialBoard[index].val;
      notes[index] = [];
    }
  }

  const candidateActionLog = actionBudget.remaining > 0 && Array.isArray(value.actionLog)
    ? normalizeActionLog(value.actionLog, MAX_ACTION_LOG_ENTRIES)
    : [];
  // Never keep a partial tail of a full actionLog snapshot; either the whole
  // snapshot log fits inside the remaining budget or it is dropped cleanly.
  const normalizedActionLog =
    candidateActionLog.length > 0 && candidateActionLog.length <= actionBudget.remaining
      ? candidateActionLog
      : [];
  actionBudget.remaining -= normalizedActionLog.length;

  const candidateActionLogTail = actionBudget.remaining > 0 && Array.isArray(value.actionLogTail)
    ? normalizeActionLog(value.actionLogTail, MAX_ACTION_LOG_ENTRIES)
    : [];
  const normalizedActionLogTail =
    candidateActionLogTail.length > 0 && candidateActionLogTail.length <= actionBudget.remaining
      ? candidateActionLogTail
      : [];
  actionBudget.remaining -= normalizedActionLogTail.length;

  return {
    vals,
    notes,
    ...(Number.isInteger(value.actionLogLength)
      ? { actionLogLength: readInteger(value.actionLogLength, 0, MAX_ACTION_LOG_ENTRIES, 0) }
      : {}),
    ...(isRecord(value.actionLogHead) && normalizeActionLog([value.actionLogHead])[0]
      ? { actionLogHead: normalizeActionLog([value.actionLogHead])[0] }
      : {}),
    ...(normalizedActionLogTail.length > 0
      ? { actionLogTail: normalizedActionLogTail }
      : {}),
    ...(normalizedActionLog.length > 0
      ? { actionLog: normalizedActionLog }
      : {}),
  };
}

function normalizeSnapshots(value: unknown, initialBoard: Cell[]): BoardSnapshot[] {
  if (!Array.isArray(value)) return [];
  const actionBudget = { remaining: MAX_SNAPSHOT_ACTION_ENTRIES };
  return value
    .slice(-MAX_UNDO_SNAPSHOTS)
    .reverse()
    .map(snapshot => normalizeSnapshot(snapshot, initialBoard, actionBudget))
    .filter((snapshot): snapshot is BoardSnapshot => snapshot !== null)
    .reverse()
    ;
}

function normalizeActionLog(
  value: unknown,
  limit: number = MAX_ACTION_LOG_ENTRIES,
): ActionLogEntry[] {
  if (!Array.isArray(value)) return [];
  const boundedLimit = Math.max(0, Math.min(limit, MAX_ACTION_LOG_ENTRIES));
  if (boundedLimit === 0) return [];
  const entries: ActionLogEntry[] = [];

  for (const rawEntry of value.slice(-boundedLimit)) {
    if (!isRecord(rawEntry)) continue;
    const cellIndex = readInteger(rawEntry.cellIndex, 0, 80, -1);
    const number = readInteger(rawEntry.number, 0, 9, -1);
    if (cellIndex === -1 || number === -1) continue;

    const type = typeof rawEntry.type === 'string' && ACTION_TYPES.has(rawEntry.type as ActionLogEntry['type'])
      ? rawEntry.type as ActionLogEntry['type']
      : 'input';
    const timeSpent = typeof rawEntry.timeSpent === 'number' && Number.isFinite(rawEntry.timeSpent)
      ? Math.max(0, Math.min(rawEntry.timeSpent, 86_400_000))
      : 0;

    entries.push({
      type,
      cellIndex,
      number,
      prevVal: readInteger(rawEntry.prevVal, 0, 9, 0),
      timeSpent,
      ...(typeof rawEntry.technique === 'string'
        ? { technique: rawEntry.technique.slice(0, 200) }
        : {}),
    });
  }

  return entries;
}

export function compactSnapshotActionLogs(
  snapshots: BoardSnapshot[],
  limit: number = MAX_SNAPSHOT_ACTION_ENTRIES,
): BoardSnapshot[] {
  let remaining = Math.max(0, Math.min(limit, MAX_SNAPSHOT_ACTION_ENTRIES));
  return snapshots
    .slice(-MAX_UNDO_SNAPSHOTS)
    .reverse()
    .map(snapshot => {
      const { actionLog, actionLogTail, ...base } = snapshot;
      const boundedActionLog = actionLog ? actionLog.slice(-MAX_ACTION_LOG_ENTRIES) : [];
      const keptActionLog =
        boundedActionLog.length > 0 && boundedActionLog.length <= remaining
          ? boundedActionLog
          : [];
      remaining -= keptActionLog.length;
      const boundedTail = actionLogTail ? actionLogTail.slice(-MAX_ACTION_LOG_ENTRIES) : [];
      const keptTail =
        boundedTail.length > 0 && boundedTail.length <= remaining
          ? boundedTail
          : [];
      remaining -= keptTail.length;
      return {
        ...base,
        ...(keptActionLog.length > 0 ? { actionLog: keptActionLog } : {}),
        ...(keptTail.length > 0 ? { actionLogTail: keptTail } : {}),
      };
    })
    .reverse();
}

function normalizeSolution(value: unknown, initialBoard: Cell[]): number[][] {
  const candidate = Array.isArray(value)
    ? value.map(row => Array.isArray(row) ? row.map(Number) : [])
    : [];
  const givensMatch = candidate.length === 9 && candidate.every((row, rowIndex) =>
    row.length === 9 && row.every((cell, colIndex) => {
      const initialCell = initialBoard[rowIndex * 9 + colIndex];
      return Number.isInteger(cell) && cell >= 1 && cell <= 9 &&
        (!initialCell.isGiven || initialCell.val === cell);
    }),
  );
  const solved = Array.from({ length: 9 }, (_, row) =>
    Array.from({ length: 9 }, (_, col) => {
      const cell = initialBoard[row * 9 + col];
      return cell.isGiven ? cell.val : 0;
    }),
  );
  if (countSudokuSolutions(solved, 2) !== 1) {
    throw new Error('存档中的初始盘面必须有且仅有一个解');
  }
  if (!solveSudoku(solved)) {
    throw new Error('存档中的初始盘面无解');
  }
  if (givensMatch && isSudokuGridValid(candidate)) {
    const candidateMatches = candidate.every((row, rowIndex) =>
      row.every((cell, colIndex) => cell === solved[rowIndex][colIndex]),
    );
    if (candidateMatches) return candidate;
  }
  return solved;
}

function normalizeDateKey(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
    ? value
    : null;
}

export interface ParseGameSessionOptions {
  rejectCompleted?: boolean;
}

export function parseGameSession(
  value: unknown,
  options: ParseGameSessionOptions = {},
): GameSessionData {
  if (!isRecord(value)) throw new Error('存档必须是 JSON 对象');
  if (
    typeof value.schemaVersion === 'string' &&
    value.schemaVersion !== 'GameSessionV2' &&
    value.schemaVersion !== 'GameSessionV3' &&
    value.schemaVersion !== GAME_SESSION_SCHEMA
  ) {
    throw new Error(`不支持的存档版本：${value.schemaVersion}`);
  }

  const board = normalizeBoard(value.board, '当前棋盘');
  const initialBoard = value.initialBoard
    ? normalizeBoard(value.initialBoard, '初始棋盘')
    : board.map(cell => ({
      ...cell,
      val: cell.isGiven ? cell.val : 0,
      notes: [],
      hasConflict: false,
    }));

  for (let index = 0; index < 81; index++) {
    const normalizedInitial = initialBoard[index];
    const initialCell: Cell = {
      row: normalizedInitial.row,
      col: normalizedInitial.col,
      box: normalizedInitial.box,
      val: normalizedInitial.isGiven ? normalizedInitial.val : 0,
      isGiven: normalizedInitial.isGiven,
      notes: [],
      hasConflict: false,
    };
    initialBoard[index] = initialCell;
    if (initialCell.isGiven) {
      board[index] = {
        ...board[index],
        val: initialCell.val,
        isGiven: true,
        notes: [],
      };
    } else {
      board[index] = { ...board[index], isGiven: false };
    }
  }

  if (options.rejectCompleted) {
    const hasOpenInitialCell = initialBoard.some(cell => !cell.isGiven);
    const hasEmptyCurrentCell = board.some(cell => cell.val === 0);
    if (!hasOpenInitialCell || !hasEmptyCurrentCell) {
      throw new Error('不支持导入已全部填满的完结棋盘，至少需要保留 1 个空格');
    }
  }

  const difficulty = DIFFICULTIES.includes(value.difficulty as Difficulty)
    ? value.difficulty as Difficulty
    : 'medium';
  const puzzleId = typeof value.puzzleId === 'string' ? value.puzzleId.slice(0, 200) : '';
  const fallbackSessionId = `legacy:${puzzleId || initialBoard.map(cell => cell.val).join('')}`;
  const sessionId = typeof value.sessionId === 'string' && value.sessionId.trim()
    ? value.sessionId.trim().slice(0, 200)
    : fallbackSessionId;
  const isDailyChallenge = value.isDailyChallenge === true;

  return {
    board: runConflictDetection(board),
    initialBoard,
    difficulty,
    solution: normalizeSolution(value.solution, initialBoard),
    undoStack: normalizeSnapshots(value.undoStack, initialBoard),
    redoStack: normalizeSnapshots(value.redoStack, initialBoard),
    elapsedTime: readInteger(value.elapsedTime, 0, 31_536_000, 0),
    isPencilMode: value.isPencilMode === true,
    isEraseMode: value.isEraseMode === true,
    isDailyChallenge,
    dailyChallengeDate: isDailyChallenge ? normalizeDateKey(value.dailyChallengeDate) : null,
    actionLog: normalizeActionLog(value.actionLog),
    puzzleId,
    sessionId,
    saveRevision: readInteger(value.saveRevision, 0, 2_147_483_647, 0),
    rating: typeof value.rating === 'number' && Number.isFinite(value.rating)
      ? Math.max(0, Math.min(value.rating, 100))
      : 0,
    ...(typeof value.bankVersion === 'string'
      ? { bankVersion: value.bankVersion.slice(0, 100) }
      : {}),
    schemaVersion: GAME_SESSION_SCHEMA,
  };
}

export function parseGameSessionJson(
  raw: string,
  options: ParseGameSessionOptions = {},
): GameSessionData {
  return parseGameSession(JSON.parse(raw) as unknown, options);
}
