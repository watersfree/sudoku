import { useState, useEffect, useRef, useCallback, useMemo, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { motion, AnimatePresence, useReducedMotion, MotionConfig } from 'motion/react';
import {
  Undo,
  Redo,
  Lightbulb,
  Eraser,
  Pencil,
  Sparkles,
  Code,
  Play,
  Download,
  Check,
  Info,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
  Save,
  FolderOpen,
  ArrowLeft,
  Pause,
  Calendar,
  BarChart3,
  Trash2,
  X,
  Eye,
  SkipBack,
  SkipForward,
  Sliders,
  AlertTriangle,
  Volume2,
  VolumeX,
  Compass,
  Music
} from 'lucide-react';
import {
  Cell,
  Difficulty,
  BoardSnapshot,
  ActionLogEntry,
  createNewPuzzle,
  isSudokuGridValid,
  runConflictDetection,
  getRemainingCounts,
  computeAutoNotes,
} from './sudokuCore';
import { audioManager } from './utils/audioManager';
import { hapticsService } from './utils/haptics';
import { AudioSettings, BgmTheme } from './types';
import { solveWithLogicalSteps } from './utils/sudokuSolver';
import { PuzzleBankManifest } from './data/puzzles';
import { SudokuLogo } from './components/SudokuLogo';
import { Timer } from './components/Timer';
import { CellComponent } from './components/Cell';
import {
  calculateBestDailyStreak,
  calculateDailyStreak,
  formatLocalDateKey,
  isValidLocalDateKey,
  normalizeCompletedDates,
} from './utils/dailyProgress';
import {
  compactSnapshotActionLogs,
  createBoardFromGrid,
  GAME_SESSION_SCHEMA,
  GameSessionData,
  MAX_ACTION_LOG_ENTRIES,
  MAX_UNDO_SNAPSHOTS,
  parseGameSession,
  parseGameSessionJson,
} from './utils/gameSession';

const ONBOARDING_STORAGE_KEY = 'sudoku_onboarding_v1';
const SHOW_HINT_PANEL_STORAGE_KEY = 'sudoku_show_hint_panel_v1';
const AUTO_SAVE_INTERVAL_MS = 5_000;
const SAVE_OWNER_STORAGE_KEY = 'sudoku_save_owner_v1';
const STATS_STORAGE_KEY = 'sudoku_app_stats';
const DAILY_STORAGE_KEY = 'sudoku_daily_completed';
const STATS_BASE_STORAGE_KEY = 'sudoku_stats_base_v1';
const DAILY_BASE_STORAGE_KEY = 'sudoku_daily_base_v1';
const COMPLETION_EVENTS_STORAGE_KEY = 'sudoku_completion_events_v1';
const STATS_RESET_EPOCH_STORAGE_KEY = 'sudoku_stats_reset_epoch_v1';
const STATS_JOURNAL_STORAGE_KEY = 'sudoku_stats_journal_v2';
const MAX_COMPLETION_EVENTS = 2_000;
const DIFFICULTY_KEYS: Difficulty[] = [
  'gentle',
  'easy',
  'medium',
  'hard',
  'diabolical',
  'extreme',
];
const MAX_IMPORT_TEXT_LENGTH = 512_000;
const REVIEW_PLAY_SPEED_MS = 1200;

const BOX_CELL_INDICES: readonly (readonly number[])[] = Array.from({ length: 9 }, (_, boxIdx) => {
  const startRow = Math.floor(boxIdx / 3) * 3;
  const startCol = (boxIdx % 3) * 3;
  const indices: number[] = [];
  for (let r = startRow; r < startRow + 3; r++) {
    for (let c = startCol; c < startCol + 3; c++) {
      indices.push(r * 9 + c);
    }
  }
  return indices;
});

const DIFFICULTY_LEVELS: readonly {
  stars: number;
  id: Difficulty;
  name: string;
  title: string;
  techniques: string;
  desc: string;
}[] = [
  {
    stars: 0,
    id: 'gentle',
    name: '基础',
    title: '⭐0 基础',
    techniques: '满宫/行/列, 显性唯一',
    desc: '仅需单向交叉扫描，肉眼可直接识别，无需候选数笔记。',
  },
  {
    stars: 1,
    id: 'easy',
    name: '简单',
    title: '⭐1 简单',
    techniques: '隐性唯一, 区块排除和指向对',
    desc: '需要观察宫与行列的交集，开始涉及轻度的逻辑推演。',
  },
  {
    stars: 2,
    id: 'medium',
    name: '中等',
    title: '⭐2 中等',
    techniques: '显性/隐性对、三链数, 矩形删减法',
    desc: '必须依靠系统性的候选数标记，需要在二维网格中发现抽象的对称关系。',
  },
  {
    stars: 3,
    id: 'hard',
    name: '困难',
    title: '⭐3 困难',
    techniques: '剑鱼, 唯一矩形, Y形翼, 远程对',
    desc: '涉及三行三列的联动或者利用“盘面具有唯一解”这一元逻辑进行反证法。',
  },
  {
    stars: 4,
    id: 'diabolical',
    name: '骨灰',
    title: '⭐4 骨灰',
    techniques: 'XYZ型翼, 鳍形剑鱼, 交替推理链, W型翼',
    desc: '需要跨越多种数字建立长距离的强弱逻辑链条，对人类短期记忆负荷极大。',
  },
  {
    stars: 5,
    id: 'extreme',
    name: '极地',
    title: '⭐5 极地',
    techniques: '动态强制链, ☠️死神之花, 组合区块',
    desc: '难度极其繁复，需结合超长推理链和假设归谬，挑战人类脑力极限。',
  },
];

function formatTime(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function formatSecondsToMinutes(seconds: number | null): string {
  if (seconds === null) return '--:--';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}分${s.toString().padStart(2, '0')}秒`;
}

function getDifficultyLabel(diff: Difficulty): string {
  switch (diff) {
    case 'gentle': return '⭐0 基础';
    case 'easy': return '⭐1 简单';
    case 'medium': return '⭐2 中等';
    case 'hard': return '⭐3 困难';
    case 'diabolical': return '⭐4 骨灰';
    case 'extreme': return '⭐5 极地';
    default: return '⭐1 简单';
  }
}

function safeGetStorageItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function createOpaqueId(prefix: string): string {
  const randomPart = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}:${randomPart}`;
}

class SessionActivationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SessionActivationError';
  }
}

async function runExclusiveStatsUpdate<T>(task: () => T): Promise<T> {
  if ('locks' in navigator && navigator.locks) {
    return navigator.locks.request('classic-sudoku-stats', task);
  }
  if (!('indexedDB' in window) || !window.indexedDB) return task();

  let database: IDBDatabase;
  try {
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('classic-sudoku-coordination', 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('mutex')) {
          request.result.createObjectStore('mutex');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch {
    // Fallback cleanly when IndexedDB is unavailable or blocked (e.g. private mode over HTTP).
    return task();
  }

  let taskExecuted = false;
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('mutex', 'readwrite');
      const store = transaction.objectStore('mutex');
      const request = store.get('stats');
      let result: T;
      let taskError: unknown;

      request.onsuccess = () => {
        try {
          taskExecuted = true;
          result = task();
          store.put(Date.now(), 'stats');
        } catch (error) {
          taskError = error;
          transaction.abort();
        }
      };
      request.onerror = () => {
        taskError = request.error;
        transaction.abort();
      };
      transaction.oncomplete = () => {
        database.close();
        resolve(result!);
      };
      transaction.onabort = () => {
        database.close();
        reject(taskError ?? transaction.error);
      };
      transaction.onerror = () => {
        taskError ??= transaction.error;
      };
    });
  } catch (error) {
    if (taskExecuted) throw error;
    try {
      database.close();
    } catch {
      // Ignore close error on failed coordination database.
    }
    return task();
  }
}

interface OnboardingState {
  completed: boolean;
  step: 'idle' | 'entrance' | 'newbie_rules' | 'newbie_practice' | 'pro_practice';
  selectedCellIdx: number | null;
  selectedNumber: number | null;
  practiceFinished: boolean;
  tipsShown: {
    pencilMode?: boolean;
    checkpointIntro?: boolean;
    conflictWarning?: boolean;
    victoryReplay?: boolean;
  };
}

const DEFAULT_ONBOARDING_STATE: OnboardingState = {
  completed: false,
  step: 'entrance',
  selectedCellIdx: null,
  selectedNumber: null,
  practiceFinished: false,
  tipsShown: {},
};

function loadOnboardingState(): OnboardingState {
  try {
    const saved = localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const record = parsed as Partial<OnboardingState>;
        const completed = typeof record.completed === 'boolean' ? record.completed : DEFAULT_ONBOARDING_STATE.completed;
        const validSteps: OnboardingState['step'][] = ['idle', 'entrance', 'newbie_rules', 'newbie_practice', 'pro_practice'];
        let step: OnboardingState['step'] = validSteps.includes(record.step as OnboardingState['step'])
          ? (record.step as OnboardingState['step'])
          : (completed ? 'idle' : 'entrance');
        // Never restore transient practice lock across reloads onto the home screen.
        if (step === 'newbie_practice' || step === 'pro_practice') {
          step = completed ? 'idle' : 'entrance';
        }
        const rawTips = typeof record.tipsShown === 'object' && record.tipsShown !== null && !Array.isArray(record.tipsShown)
          ? record.tipsShown
          : {};
        return {
          ...DEFAULT_ONBOARDING_STATE,
          completed,
          step,
          selectedCellIdx: null,
          selectedNumber: null,
          practiceFinished: typeof record.practiceFinished === 'boolean' && step === 'idle'
            ? record.practiceFinished
            : completed,
          tipsShown: {
            ...DEFAULT_ONBOARDING_STATE.tipsShown,
            ...(typeof rawTips.pencilMode === 'boolean' ? { pencilMode: rawTips.pencilMode } : {}),
            ...(typeof rawTips.checkpointIntro === 'boolean' ? { checkpointIntro: rawTips.checkpointIntro } : {}),
            ...(typeof rawTips.conflictWarning === 'boolean' ? { conflictWarning: rawTips.conflictWarning } : {}),
            ...(typeof rawTips.victoryReplay === 'boolean' ? { victoryReplay: rawTips.victoryReplay } : {}),
          },
        };
      }
    }

    const hasExistingProgress = Boolean(
      localStorage.getItem('sudoku_app_stats') ||
      localStorage.getItem(STATS_JOURNAL_STORAGE_KEY) ||
      localStorage.getItem('sudoku_save'),
    );
    if (hasExistingProgress) {
      return {
        ...DEFAULT_ONBOARDING_STATE,
        completed: true,
        step: 'idle',
        practiceFinished: true,
        tipsShown: {
          pencilMode: true,
          checkpointIntro: true,
          conflictWarning: true,
          victoryReplay: true,
        },
      };
    }
  } catch {
    // Storage can be unavailable in privacy mode; onboarding still works in memory.
  }
  return DEFAULT_ONBOARDING_STATE;
}

interface TempCard {
  id: string;
  val: number;
  startX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  targetX: number;
  targetY: number;
  targetWidth: number;
  targetHeight: number;
  delay: number;
  duration?: number;
  cellIndex: number;
  onLand?: () => void;
}

function getDailyPuzzleIndex(dateStr: string, difficulty: string, totalCount: number, bankVersion: string): number {
  const seedStr = `${dateStr}_${difficulty}_${bankVersion}`;
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash << 5) - hash + seedStr.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % totalCount;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App() {
  // ------------------------------------------------------------------------
  // 1. React States (Embracing full-featured Android application structure)
  // ------------------------------------------------------------------------
  const [board, setBoard] = useState<Cell[]>([]);
  const prefersReducedMotion = useReducedMotion();
  const [initialBoard, setInitialBoard] = useState<Cell[]>([]);
  const [isLoadingPuzzle, setIsLoadingPuzzle] = useState<boolean>(false);
  const [difficulty, setDifficulty] = useState<Difficulty>('gentle');
  const [puzzleId, setPuzzleId] = useState<string>('');
  const [sessionId, setSessionId] = useState<string>(() => createOpaqueId('game'));
  const [rating, setRating] = useState<number>(0);
  const [solution, setSolution] = useState<number[][]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const [selectedNumber, setSelectedNumber] = useState<number | null>(null);
  const [isPencilMode, setIsPencilMode] = useState<boolean>(false);
  const [isEraseMode, setIsEraseMode] = useState<boolean>(false);
  const [isEraseLocked, setIsEraseLocked] = useState<boolean>(false);
  const lastEraseClickRef = useRef<number>(0);
  const lastCellClickRef = useRef<{ idx: number; time: number }>({ idx: -1, time: 0 });
  const [isHoldingHint, setIsHoldingHint] = useState<boolean>(false);
  const hintLongPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hintLongPressTriggeredRef = useRef<boolean>(false);
  const [undoStack, setUndoStack] = useState<BoardSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<BoardSnapshot[]>([]);
  const [isWon, setIsWon] = useState<boolean>(false);
  const elapsedTimeRef = useRef<number>(0);
  const [initialTimerSeconds, setInitialTimerSeconds] = useState<number>(0);
  const [timerResetKey, setTimerResetKey] = useState<number>(0);
  const [finalElapsedTime, setFinalElapsedTime] = useState<number>(0);
  const setElapsedTime = useCallback((timeOrUpdater: number | ((prev: number) => number)) => {
    const nextTime = typeof timeOrUpdater === 'function' ? timeOrUpdater(elapsedTimeRef.current) : timeOrUpdater;
    elapsedTimeRef.current = nextTime;
    setInitialTimerSeconds(nextTime);
    setTimerResetKey(k => k + 1);
  }, []);
  const handleTimerTick = useCallback((seconds: number) => {
    elapsedTimeRef.current = seconds;
  }, []);
  const [activeTab, setActiveTab] = useState<'game' | 'architecture'>('game');
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('sudoku_theme_dark');
      if (!saved) return false;
      const parsed = JSON.parse(saved) as unknown;
      return typeof parsed === 'boolean' ? parsed : false;
    } catch {
      return false;
    }
  }); // Default warm paper theme
  const [hasSave, setHasSave] = useState<boolean>(false);
  const [savedGamePreview, setSavedGamePreview] = useState<{
    completedPercent: number;
    elapsedTime: number;
  } | null>(null);
  const [saveStatus, setSaveStatus] = useState<string>('');
  const saveStatusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((message: string, durationMs = 2500) => {
    if (saveStatusTimerRef.current) {
      clearTimeout(saveStatusTimerRef.current);
      saveStatusTimerRef.current = null;
    }
    setSaveStatus(message);
    if (message && durationMs > 0) {
      saveStatusTimerRef.current = setTimeout(() => {
        setSaveStatus('');
        saveStatusTimerRef.current = null;
      }, durationMs);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (saveStatusTimerRef.current) clearTimeout(saveStatusTimerRef.current);
    };
  }, []);

  // 🌟 Dynamic feedback: unit completion sweep wave & conflict shaking
  const [completedSweep, setCompletedSweep] = useState<{
    centerIdx: number;
    cells: Set<number>;
  } | null>(null);
  const sweepTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [shakingCellIdx, setShakingCellIdx] = useState<number | null>(null);
  const [conflictSourceIndexes, setConflictSourceIndexes] = useState<Set<number>>(new Set());

  // 🔊 Audio Settings State (synchronized with AudioManager)
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(() => audioManager.getSettings());
  const [isSoundSettingsOpen, setIsSoundSettingsOpen] = useState<boolean>(false);

  // Adaptive first-run onboarding. Existing players are migrated without interruption.
  const [onboarding, setOnboarding] = useState<OnboardingState>(loadOnboardingState);
  const isOnboardingPractice =
    onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice';

  const saveOnboardingState = (updated: Partial<OnboardingState>) => {
    setOnboarding(previous => {
      const next = {
        ...previous,
        ...updated,
        tipsShown: updated.tipsShown
          ? { ...previous.tipsShown, ...updated.tipsShown }
          : previous.tipsShown,
      };
      try {
        localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(next));
      } catch (error) {
        console.warn('Failed to save onboarding state', error);
      }
      return next;
    });
  };

  // 💡 Contextual tip overlay state
  const [activeTip, setActiveTip] = useState<{
    id: 'pencilMode' | 'checkpointIntro' | 'conflictWarning' | 'victoryReplay';
    title: string;
    message: string;
  } | null>(null);

  const triggerTip = (id: 'pencilMode' | 'checkpointIntro' | 'conflictWarning' | 'victoryReplay', title: string, message: string) => {
    if (!onboarding.tipsShown[id]) {
      setActiveTip({ id, title, message });
    }
  };

  const dismissTip = () => {
    if (activeTip) {
      const updatedTips = { ...onboarding.tipsShown, [activeTip.id]: true };
      saveOnboardingState({ tipsShown: updatedTips });
      setActiveTip(null);
    }
  };

  const handleCloseTip = () => {
    dismissTip();
  };

  const handleSkipOnboarding = () => {
    saveOnboardingState({
      completed: true,
      step: 'idle',
      selectedCellIdx: null,
      selectedNumber: null,
      practiceFinished: true
    });
    setCurrentScreen('home');
    setIsWon(false);
  };

  const handleCompleteOnboarding = () => {
    saveOnboardingState({
      completed: true,
      step: 'idle',
      selectedCellIdx: null,
      selectedNumber: null,
      practiceFinished: true
    });
    setCurrentScreen('home');
  };

  const restartOnboarding = () => {
    const next = { ...DEFAULT_ONBOARDING_STATE, tipsShown: {} };
    setOnboarding(next);
    setIsSoundSettingsOpen(false);
    setAboutModalOpen(false);
    setCurrentScreen('home');
    try {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      console.warn('Failed to reset onboarding state', error);
    }
  };

  const handleToggleMasterMute = () => {
    const updated = { masterMuted: !audioSettings.masterMuted };
    audioManager.updateSettings(updated);
    setAudioSettings(audioManager.getSettings());
  };

  const handleToggleSFX = () => {
    const updated = { sfxEnabled: !audioSettings.sfxEnabled };
    audioManager.updateSettings(updated);
    setAudioSettings(audioManager.getSettings());
  };

  const handleToggleBGM = () => {
    const updated = { bgmEnabled: !audioSettings.bgmEnabled };
    audioManager.updateSettings(updated);
    setAudioSettings(audioManager.getSettings());
  };

  const handleToggleHaptics = () => {
    const nextVal = audioSettings.hapticsEnabled === false;
    audioManager.updateSettings({ hapticsEnabled: nextVal });
    setAudioSettings(audioManager.getSettings());
    if (nextVal) {
      void hapticsService.lightImpact();
    }
  };

  const handleSelectBgmTheme = (theme: BgmTheme) => {
    audioManager.updateSettings({ bgmTheme: theme, bgmEnabled: true });
    setAudioSettings(audioManager.getSettings());
    void hapticsService.selectionImpact();
  };

  const handleUpdateMasterVolume = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    const updated: Partial<AudioSettings> = { masterVolume: clamped };
    if (audioSettings.masterMuted && clamped > 0) {
      updated.masterMuted = false;
    }
    audioManager.updateSettings(updated);
    setAudioSettings(audioManager.getSettings());
  };

  const handleUpdateSFXVolume = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    const updated: Partial<AudioSettings> = { sfxVolume: clamped };
    if (!audioSettings.sfxEnabled && clamped > 0) {
      updated.sfxEnabled = true;
    }
    audioManager.updateSettings(updated);
    setAudioSettings(audioManager.getSettings());
  };

  const handleUpdateBGMVolume = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    const updated: Partial<AudioSettings> = { bgmVolume: clamped };
    if (!audioSettings.bgmEnabled && clamped > 0) {
      updated.bgmEnabled = true;
    }
    audioManager.updateSettings(updated);
    setAudioSettings(audioManager.getSettings());
  };

  // Sync remaining empty cells with audioManager for dynamic BGM density & brightness
  useEffect(() => {
    if (board && board.length === 81) {
      let emptyCount = 0;
      for (let i = 0; i < 81; i++) {
        if (board[i].val === 0) emptyCount++;
      }
      audioManager.setRemainingEmptyCells(emptyCount);
    }
  }, [board]);

  // Auto-save theme preference when isDarkMode changes
  useEffect(() => {
    try {
      localStorage.setItem('sudoku_theme_dark', JSON.stringify(isDarkMode));
    } catch (e) {
      console.error('Failed to save theme state', e);
    }
    const background = isDarkMode ? '#1C1C1E' : '#EBE5DB';
    document.documentElement.classList.toggle('dark', isDarkMode);
    document.documentElement.style.backgroundColor = background;
    document.body.style.backgroundColor = background;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
  }, [isDarkMode]);

  // Checkpoint, and IFrame custom confirmation overlays
  const [checkpoints, setCheckpoints] = useState<Record<number, GameSessionData>>({});
  const [activeMobileSlot, setActiveMobileSlot] = useState<number>(1);
  const [confirmClearStats, setConfirmClearStats] = useState<boolean>(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState<boolean>(false);
  const [showAnswerAssistanceConfirm, setShowAnswerAssistanceConfirm] = useState<boolean>(false);
  const [assistanceTargetIndex, setAssistanceTargetIndex] = useState<number>(-1);
  const [puzzleLoadError, setPuzzleLoadError] = useState<string | null>(null);
  const [retryParams, setRetryParams] = useState<{ diff: Difficulty, isDaily: boolean } | null>(null);

  // Custom import and export states
  const [importInput, setImportInput] = useState<string>('');
  const [importError, setImportError] = useState<string>('');
  const [copiedExport, setCopiedExport] = useState<'json' | 'string' | null>(null);

  // Mobile navigation and drawer states
  const [currentScreen, setCurrentScreen] = useState<'home' | 'game'>('home');
  const [showStats, setShowStats] = useState<boolean>(false);
  const [selectedStars, setSelectedStars] = useState<number>(0);
  const [hoveredStars, setHoveredStars] = useState<number | null>(null);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const pausedAtRef = useRef<number | null>(null);
  const [aboutModalOpen, setAboutModalOpen] = useState<boolean>(false);
  const [isDailyChallenge, setIsDailyChallenge] = useState<boolean>(false);
  const [dailyChallengeDate, setDailyChallengeDate] = useState<string | null>(null);
  const logoClickCountRef = useRef<number>(0);
  const [showCalendar, setShowCalendar] = useState<boolean>(false);
  const [showDebugPanel, setShowDebugPanel] = useState<boolean>(false);
  const [showHintPanel, setShowHintPanel] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SHOW_HINT_PANEL_STORAGE_KEY);
      if (saved !== null) {
        const parsed = JSON.parse(saved) as unknown;
        if (typeof parsed === 'boolean') return parsed;
      }
    } catch {
      // Fall back to visible hint explanations when storage is unavailable.
    }
    return true;
  });
  const [returnHomeConflictOpen, setReturnHomeConflictOpen] = useState<boolean>(false);
  const isNativeApp = useMemo(() => Capacitor.isNativePlatform(), []);

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_HINT_PANEL_STORAGE_KEY, JSON.stringify(showHintPanel));
    } catch {
      // Ignore storage write errors for UI preference.
    }
  }, [showHintPanel]);

  // 📱 PWA & Offline Installation States
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isPwaInstalled, setIsPwaInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  });
  const [isOnline, setIsOnline] = useState<boolean>(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  const isIOSDevice = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }, []);

  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsPwaInstalled(true);
      setDeferredPrompt(null);
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleInstallPWA = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsPwaInstalled(true);
      }
    } catch (err) {
      console.warn('PWA install prompt error', err);
    } finally {
      setDeferredPrompt(null);
    }
  };

  const [activeHint, setActiveHint] = useState<{
    type: 'naked_single' | 'hidden_single' | 'error' | 'fallback' | string;
    cellIndex: number | null;
    val?: number;
    title: string;
    message: string;
    desc?: string;
    highlightedIndexes: number[];
    eliminations?: { cellIndex: number; val: number }[];
  } | null>(null);

  const [animatedNumbers, setAnimatedNumbers] = useState<number[]>([]);
  const [activeDealingNumbers, setActiveDealingNumbers] = useState<number[]>([]);
  const [vanishedCellIndexes, setVanishedCellIndexes] = useState<Set<number>>(new Set());
  const [landedCellIndexes, setLandedCellIndexes] = useState<Set<number>>(new Set());
  const [tempCards, setTempCards] = useState<TempCard[]>([]);

  // Cinema Victory Replay States
  const [isReplaying, setIsReplaying] = useState<boolean>(false);
  const [isRewinding, setIsRewinding] = useState<boolean>(false);
  const [replayBoard, setReplayBoard] = useState<Cell[]>([]);
  const [showVictoryModal, setShowVictoryModal] = useState<boolean>(false);
  const [climaxCellIdx, setClimaxCellIdx] = useState<number | null>(null);
  const [showStrokeOfGenius, setShowStrokeOfGenius] = useState<boolean>(false);
  const [isGlobalFlash, setIsGlobalFlash] = useState<boolean>(false);
  const [victoryStyle, setVictoryStyle] = useState<'genius' | 'kintsugi' | 'chain'>('genius');
  const [actionLog, setActionLog] = useState<ActionLogEntry[]>([]);
  const lastInputTimeRef = useRef<number>(Date.now());
  const isReplayAbortedRef = useRef<boolean>(false);
  const replayRunIdRef = useRef<number>(0);
  const activeReplayLandResolverRef = useRef<(() => void) | null>(null);
  const victoryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const puzzleLoadRequestRef = useRef(0);
  const autoSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoSaveAtRef = useRef(0);
  const latestSessionRef = useRef<GameSessionData | null>(null);
  const saveRevisionRef = useRef(0);
  const saveConflictRef = useRef(false);
  const [saveWriterId] = useState(() => createOpaqueId('tab'));

  const readSaveOwner = (): { writerId: string; sessionId: string } | null => {
    try {
      const raw = localStorage.getItem(SAVE_OWNER_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as unknown;
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'writerId' in parsed &&
        'sessionId' in parsed &&
        typeof parsed.writerId === 'string' &&
        typeof parsed.sessionId === 'string'
      ) {
        return { writerId: parsed.writerId, sessionId: parsed.sessionId };
      }
    } catch {
      // A malformed owner record is treated as unclaimed.
    }
    return null;
  };

  const claimSaveOwnership = (nextSessionId: string) => {
    try {
      localStorage.setItem(SAVE_OWNER_STORAGE_KEY, JSON.stringify({
        writerId: saveWriterId,
        sessionId: nextSessionId,
      }));
      saveConflictRef.current = false;
    } catch (error) {
      console.warn('Failed to claim save ownership', error);
    }
  };

  const releaseSaveOwnership = () => {
    try {
      const owner = readSaveOwner();
      if (owner?.writerId === saveWriterId) {
        localStorage.removeItem(SAVE_OWNER_STORAGE_KEY);
      }
    } catch {
      // Storage cleanup is best effort.
    }
  };

  const stopSessionPersistence = () => {
    latestSessionRef.current = null;
    saveConflictRef.current = false;
    saveRevisionRef.current = 0;
    if (autoSaveTimeoutRef.current) {
      clearTimeout(autoSaveTimeoutRef.current);
      autoSaveTimeoutRef.current = null;
    }
    releaseSaveOwnership();
  };

  const logAction = (
    type: 'input' | 'undo' | 'redo' | 'erase' | 'hint' | 'answer_assistance' | 'auto_notes',
    cellIndex: number,
    number: number,
    prevVal?: number,
    technique?: string
  ) => {
    const now = Date.now();
    const elapsed = now - lastInputTimeRef.current;
    lastInputTimeRef.current = now;
    
    setActionLog(prev => {
      const entry = {
        type,
        cellIndex,
        number,
        prevVal: prevVal !== undefined ? prevVal : 0,
        timeSpent: elapsed,
        technique
      };
      return [...prev, entry].slice(-MAX_ACTION_LOG_ENTRIES);
    });
  };


  // Stats / Controls for Step-by-Step deduction review/replay
  const [reviewStepIndex, setReviewStepIndex] = useState<number>(-1);
  const [isReviewPlaying, setIsReviewPlaying] = useState<boolean>(false);

  const orderedMoves = useMemo(() => {
    if (board.length === 0) return [];
    const lastMoveByCellAndNumber = new Map<string, {
      entry: ActionLogEntry;
      order: number;
    }>();
    actionLog.forEach((entry, order) => {
      if (entry.type !== 'auto_notes') {
        lastMoveByCellAndNumber.set(`${entry.cellIndex}:${entry.number}`, { entry, order });
      }
    });
    const moves: {
      cellIndex: number;
      number: number;
      timeSpent: number;
      row: number;
      col: number;
      action: string;
      order: number;
    }[] = [];
    for (let i = 0; i < board.length; i++) {
      const cell = board[i];
      if (cell.isGiven) continue;
      const idx = cell.row * 9 + cell.col;
      const match = lastMoveByCellAndNumber.get(`${idx}:${cell.val}`);
      moves.push({
        cellIndex: idx,
        number: cell.val,
        timeSpent: match?.entry.timeSpent ?? 0,
        row: cell.row,
        col: cell.col,
        action: match?.entry.type || 'fill',
        order: match?.order ?? actionLog.length + idx,
      });
    }
    moves.sort((a, b) => a.order - b.order);
    return moves;
  }, [board, actionLog]);

  const reviewBoard = useMemo(() => {
    if (reviewStepIndex === -1) return board;
    const cleanBoard: Cell[] = initialBoard.map(cell => ({
      ...cell,
      notes: [...cell.notes],
    }));
    for (let i = 0; i < reviewStepIndex && i < orderedMoves.length; i++) {
      const move = orderedMoves[i];
      if (cleanBoard[move.cellIndex]) {
        cleanBoard[move.cellIndex].val = move.number;
        if (move.action === 'answer_assistance') {
          cleanBoard[move.cellIndex].isAnswerAssistancePlayed = true;
        } else if (move.action === 'hint') {
          cleanBoard[move.cellIndex].isHintPlayed = true;
        }
      }
    }
    return cleanBoard;
  }, [reviewStepIndex, board, initialBoard, orderedMoves]);

  const abortReplay = () => {
    replayRunIdRef.current += 1;
    if (victoryTimeoutRef.current) {
      clearTimeout(victoryTimeoutRef.current);
      victoryTimeoutRef.current = null;
    }
    isReplayAbortedRef.current = true;
    if (activeReplayLandResolverRef.current) {
      const resolvePending = activeReplayLandResolverRef.current;
      activeReplayLandResolverRef.current = null;
      resolvePending();
    }
    setIsReplaying(false);
    setIsRewinding(false);
    setTempCards([]);
    setVanishedCellIndexes(new Set());
    setLandedCellIndexes(new Set());
    setActiveDealingNumbers([]);
    setClimaxCellIdx(null);
    setShowStrokeOfGenius(false);
    setIsGlobalFlash(false);
    setReviewStepIndex(-1);
    setIsReviewPlaying(false);
  };

  const skipReplay = () => {
    abortReplay();
    setShowVictoryModal(true);
    audioManager.setAudioScene('victory');
  };

  // Daily Completed Days. Initialized to empty array for new users.
  const [dailyCompleted, setDailyCompleted] = useState<string[]>([]);
  const bestDailyStreak = useMemo(
    () => calculateBestDailyStreak(dailyCompleted),
    [dailyCompleted],
  );

  interface SudokuStats {
    gentle: { won: number; bestTime: number | null };
    easy: { won: number; bestTime: number | null };
    medium: { won: number; bestTime: number | null };
    hard: { won: number; bestTime: number | null };
    diabolical: { won: number; bestTime: number | null };
    extreme: { won: number; bestTime: number | null };
    streak: number;
    lastDailyDate: string | null;
    totalWon: number;
  }

  const [stats, setStats] = useState<SudokuStats>({
    gentle: { won: 0, bestTime: null },
    easy: { won: 0, bestTime: null },
    medium: { won: 0, bestTime: null },
    hard: { won: 0, bestTime: null },
    diabolical: { won: 0, bestTime: null },
    extreme: { won: 0, bestTime: null },
    streak: 0,
    lastDailyDate: null,
    totalWon: 0
  });

  interface CompletionEvent {
    id: string;
    difficulty: Difficulty;
    elapsedTime: number;
    dailyDate: string | null;
    resetGeneration: number;
  }

  interface StatsJournal {
    version: 2;
    resetGeneration: number;
    baseStats: SudokuStats;
    baseDates: string[];
    events: CompletionEvent[];
  }

  const normalizeStats = (value: unknown): SudokuStats => {
    const source = typeof value === 'object' && value !== null
      ? value as Record<string, unknown>
      : {};
    const normalized = {} as Pick<SudokuStats, Difficulty>;

    for (const key of DIFFICULTY_KEYS) {
      const rawMetric = typeof source[key] === 'object' && source[key] !== null
        ? source[key] as Record<string, unknown>
        : {};
      normalized[key] = {
        won: Number.isInteger(rawMetric.won) && Number(rawMetric.won) >= 0
          ? Math.min(Number(rawMetric.won), 10_000_000)
          : 0,
        bestTime: Number.isInteger(rawMetric.bestTime) && Number(rawMetric.bestTime) >= 0
          ? Math.min(Number(rawMetric.bestTime), 31_536_000)
          : null,
      };
    }

    const summedWins = DIFFICULTY_KEYS.reduce((sum, key) => sum + normalized[key].won, 0);
    return {
      ...normalized,
      streak: Number.isInteger(source.streak) && Number(source.streak) >= 0
        ? Math.min(Number(source.streak), 1_000_000)
        : 0,
      lastDailyDate: isValidLocalDateKey(source.lastDailyDate)
        ? source.lastDailyDate
        : null,
      totalWon: Number.isInteger(source.totalWon) && Number(source.totalWon) >= 0
        ? Math.max(summedWins, Math.min(Number(source.totalWon), 10_000_000))
        : summedWins,
    };
  };

  const readJsonStorage = (key: string): unknown => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) as unknown : null;
    } catch (error) {
      console.warn(`Ignoring malformed local data in ${key}`, error);
      return null;
    }
  };

  const normalizeCompletionEvents = (
    value: unknown,
    defaultResetGeneration: number,
    minimumOccurredAt = 0,
  ): CompletionEvent[] => {
    if (!Array.isArray(value)) return [];
    const events: CompletionEvent[] = [];
    const seen = new Set<string>();
    for (const candidate of value.slice(-MAX_COMPLETION_EVENTS * 2)) {
      if (typeof candidate !== 'object' || candidate === null) continue;
      const event = candidate as Record<string, unknown>;
      const occurredAt = Number.isInteger(event.occurredAt) && Number(event.occurredAt) >= 0
        ? Number(event.occurredAt)
        : 0;
      if (
        typeof event.id !== 'string' ||
        !event.id ||
        seen.has(event.id) ||
        !DIFFICULTY_KEYS.includes(event.difficulty as Difficulty) ||
        (minimumOccurredAt > 0 && occurredAt <= minimumOccurredAt)
      ) {
        continue;
      }
      seen.add(event.id);
      events.push({
        id: event.id.slice(0, 200),
        difficulty: event.difficulty as Difficulty,
        elapsedTime: Number.isInteger(event.elapsedTime) && Number(event.elapsedTime) >= 0
          ? Math.min(Number(event.elapsedTime), 31_536_000)
          : 0,
        dailyDate: isValidLocalDateKey(event.dailyDate) ? event.dailyDate : null,
        resetGeneration: Number.isInteger(event.resetGeneration) && Number(event.resetGeneration) >= 0
          ? Number(event.resetGeneration)
          : defaultResetGeneration,
      });
    }
    return events;
  };

  const readStatsJournal = (): StatsJournal => {
    const stored = readJsonStorage(STATS_JOURNAL_STORAGE_KEY);
    if (typeof stored === 'object' && stored !== null) {
      const source = stored as Record<string, unknown>;
      if (source.version === 2) {
        const resetGeneration = Number.isInteger(source.resetGeneration) && Number(source.resetGeneration) >= 0
          ? Number(source.resetGeneration)
          : 0;
        return {
          version: 2,
          resetGeneration,
          baseStats: normalizeStats(source.baseStats),
          baseDates: normalizeCompletedDates(source.baseDates),
          events: normalizeCompletionEvents(source.events, resetGeneration)
            .filter(event => event.resetGeneration === resetGeneration),
        };
      }
    }

    const legacyResetEpoch = Number(safeGetStorageItem(STATS_RESET_EPOCH_STORAGE_KEY)) || 0;
    const baseStats = safeGetStorageItem(STATS_BASE_STORAGE_KEY)
      ? normalizeStats(readJsonStorage(STATS_BASE_STORAGE_KEY))
      : normalizeStats(readJsonStorage(STATS_STORAGE_KEY));
    const baseDates = safeGetStorageItem(DAILY_BASE_STORAGE_KEY)
      ? normalizeCompletedDates(readJsonStorage(DAILY_BASE_STORAGE_KEY))
      : normalizeCompletedDates(readJsonStorage(DAILY_STORAGE_KEY));

    return {
      version: 2,
      resetGeneration: 0,
      baseStats,
      baseDates,
      events: normalizeCompletionEvents(
        readJsonStorage(COMPLETION_EVENTS_STORAGE_KEY),
        0,
        legacyResetEpoch,
      ),
    };
  };

  const deriveCompletionState = (
    baseStats: SudokuStats,
    baseDates: string[],
    events: CompletionEvent[],
  ): { nextStats: SudokuStats; nextDates: string[] } => {
    const nextStats = normalizeStats(baseStats);
    const completedDates = new Set(normalizeCompletedDates(baseDates));

    for (const event of events) {
      const metric = nextStats[event.difficulty];
      metric.won += 1;
      nextStats.totalWon += 1;
      if (metric.bestTime === null || event.elapsedTime < metric.bestTime) {
        metric.bestTime = event.elapsedTime;
      }
      if (event.dailyDate) completedDates.add(event.dailyDate);
    }

    const nextDates = [...completedDates].sort();
    const streakState = calculateDailyStreak(nextDates);
    nextStats.streak = streakState.streak;
    nextStats.lastDailyDate = streakState.lastCompletedDate;
    return { nextStats, nextDates };
  };

  const reconcileCompletionState = (newEvent?: CompletionEvent) => {
    const journal = readStatsJournal();
    let baseStats = journal.baseStats;
    let baseDates = journal.baseDates;
    let events = journal.events;
    if (
      newEvent &&
      newEvent.resetGeneration === journal.resetGeneration &&
      !events.some(event => event.id === newEvent.id)
    ) {
      events.push(newEvent);
    }

    if (events.length > MAX_COMPLETION_EVENTS) {
      const foldCount = events.length - Math.floor(MAX_COMPLETION_EVENTS / 2);
      const folded = deriveCompletionState(baseStats, baseDates, events.slice(0, foldCount));
      baseStats = folded.nextStats;
      baseDates = folded.nextDates;
      events = events.slice(foldCount);
    }

    const result = deriveCompletionState(baseStats, baseDates, events);
    const nextJournal: StatsJournal = {
      version: 2,
      resetGeneration: journal.resetGeneration,
      baseStats,
      baseDates,
      events,
    };
    localStorage.setItem(STATS_JOURNAL_STORAGE_KEY, JSON.stringify(nextJournal));
    return result;
  };

  const recordVictoryStats = async (event: CompletionEvent) => {
    const commit = () => {
      const result = reconcileCompletionState(event);
      setStats(result.nextStats);
      setDailyCompleted(result.nextDates);
    };
    await runExclusiveStatsUpdate(commit);
  };

  // Load Saved Game and Stats on Mount
  useEffect(() => {
    let cancelled = false;
    // 1. Reconcile idempotent completion events into stats and daily progress.
    void runExclusiveStatsUpdate(() => reconcileCompletionState())
      .then(reconciled => {
        if (cancelled) return;
        setStats(reconciled.nextStats);
        setDailyCompleted(reconciled.nextDates);
      })
      .catch(error => console.error('Failed to reconcile statistics', error));

    // 2. Save Game status check
    try {
      const rawSave = localStorage.getItem('sudoku_save');
      if (rawSave) {
        const savedSession = parseGameSessionJson(rawSave);
        setHasSave(true);
        setSavedGamePreview({
          completedPercent: Math.round(
            (savedSession.board.filter(cell => cell.val !== 0).length / 81) * 100,
          ),
          elapsedTime: savedSession.elapsedTime,
        });
      } else {
        setHasSave(false);
        setSavedGamePreview(null);
      }
    } catch (e) {
      console.error('Failed to check saved game', e);
      setHasSave(false);
      setSavedGamePreview(null);
      showToast('检测到损坏或不兼容的存档，已停止显示继续入口', 0);
    }
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  // ------------------------------------------------------------------------
  // 2. Game Initializers & Automatic Save Management
  // ------------------------------------------------------------------------
  const startNewGame = async (diff: Difficulty, isDaily: boolean = false) => {
    const requestId = ++puzzleLoadRequestRef.current;
    const challengeDate = isDaily ? formatLocalDateKey() : null;
    const nextSessionId = createOpaqueId('game');
    abortReplay();
    setActiveHint(null);
    setShowAnswerAssistanceConfirm(false);
    setReturnHomeConflictOpen(false);
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      saveOnboardingState({
        completed: true,
        step: 'idle',
        selectedCellIdx: null,
        selectedNumber: null,
        practiceFinished: true,
      });
    }
    setPuzzleLoadError(null);
    setRetryParams(null);
    setIsLoadingPuzzle(true);
    
    try {
      let puzzleIndex: number | undefined = undefined;
      if (challengeDate) {
        const count = PuzzleBankManifest.counts[diff];
        puzzleIndex = getDailyPuzzleIndex(challengeDate, diff, count, PuzzleBankManifest.version);
      }

      const puzzle = await createNewPuzzle(diff, puzzleIndex);
      if (requestId !== puzzleLoadRequestRef.current) return;
      
      setBoard(puzzle.board);
      setInitialBoard(JSON.parse(JSON.stringify(puzzle.board))); // Deep clone for clean resets
      setSolution(puzzle.solution);
      setDifficulty(diff);
      setPuzzleId(puzzle.puzzleId || '');
      setSessionId(nextSessionId);
      saveRevisionRef.current = 0;
      setRating(puzzle.rating || 0);
      setSelectedIndex(-1);
      setSelectedNumber(null);
      setIsPencilMode(false);
      setIsEraseMode(false);
      setIsEraseLocked(false);
      setIsDailyChallenge(isDaily);
      setDailyChallengeDate(challengeDate);
      setUndoStack([]);
      setRedoStack([]);
      setIsWon(false);
      setElapsedTime(0);
      setIsPaused(false);
      setCurrentScreen('game');

      setAnimatedNumbers([]);
      setActiveDealingNumbers([]);
      setVanishedCellIndexes(new Set());
      setLandedCellIndexes(new Set());
      setTempCards([]);

      // Reset Cinema replay parameters
      setIsReplaying(false);
      setReplayBoard([]);
      setShowVictoryModal(false);
      setClimaxCellIdx(null);
      setShowStrokeOfGenius(false);
      setActionLog([]);
      lastInputTimeRef.current = Date.now();
      pausedAtRef.current = null;

      // Clean out previous saves to clear state mismatch
      stopSessionPersistence();
      claimSaveOwnership(nextSessionId);
      try {
        localStorage.removeItem('sudoku_save');
      } catch (error) {
        console.warn('Failed to clear previous save', error);
      }
      setHasSave(false);
      setSavedGamePreview(null);

      // 🔊 Set Audio Scene and check for contextual tips
      audioManager.setAudioScene('game');
      if (diff !== 'gentle') {
        triggerTip('pencilMode', '💡 笔记/大字双重输入提示', '在较难的题目中，点击底部的【铅笔/大字】按钮可以切换到笔记模式，记录每个空格可能的候选数！');
      }
    } catch (e) {
      if (requestId !== puzzleLoadRequestRef.current) return;
      console.error("Failed to load puzzle:", e);
      setPuzzleLoadError('题目加载失败，请重试；离线使用前需至少加载过对应难度。');
      setRetryParams({ diff, isDaily });
    } finally {
      if (requestId === puzzleLoadRequestRef.current) {
        setIsLoadingPuzzle(false);
      }
    }
  };

  // Handle PWA launcher shortcuts (/?mode=daily and /?action=new) once on mount.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const action = params.get('action');
    if (mode !== 'daily' && action !== 'new') return;

    const cleanUrl = `${window.location.pathname}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);
    saveOnboardingState({
      completed: true,
      step: 'idle',
      selectedCellIdx: null,
      selectedNumber: null,
      practiceFinished: true,
    });
    if (mode === 'daily') {
      void startNewGame('medium', true);
    } else {
      const requestedDiff = params.get('difficulty') as Difficulty | null;
      const targetDiff: Difficulty = requestedDiff && DIFFICULTY_KEYS.includes(requestedDiff)
        ? requestedDiff
        : 'gentle';
      void startNewGame(targetDiff, false);
    }
    // Intentionally run once on mount to process launch query shortcuts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startOnboardingPractice = (isPro: boolean = false) => {
    abortReplay();
    setActiveHint(null);
    setShowAnswerAssistanceConfirm(false);
    setReturnHomeConflictOpen(false);
    // Solved board where only cell (0, 0) is empty (index 0, row 0, col 0, box 0)
    const solvedVals = [
      1, 2, 3, 4, 5, 6, 7, 8, 9,
      4, 5, 6, 7, 8, 9, 1, 2, 3,
      7, 8, 9, 1, 2, 3, 4, 5, 6,
      2, 3, 4, 5, 6, 7, 8, 9, 1,
      5, 6, 7, 8, 9, 1, 2, 3, 4,
      8, 9, 1, 2, 3, 4, 5, 6, 7,
      3, 4, 5, 6, 7, 8, 9, 1, 2,
      6, 7, 8, 9, 1, 2, 3, 4, 5,
      9, 1, 2, 3, 4, 5, 6, 7, 8
    ];

    const initialCells: Cell[] = solvedVals.map((val, idx) => {
      const row = Math.floor(idx / 9);
      const col = idx % 9;
      const box = Math.floor(row / 3) * 3 + Math.floor(col / 3);
      const isEmpty = idx === 0;
      return {
        row,
        col,
        box,
        val: isEmpty ? 0 : val,
        isGiven: !isEmpty,
        notes: [],
        hasConflict: false
      };
    });

    setBoard(initialCells);
    setInitialBoard(JSON.parse(JSON.stringify(initialCells)));
    setSolution([
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
      [4, 5, 6, 7, 8, 9, 1, 2, 3],
      [7, 8, 9, 1, 2, 3, 4, 5, 6],
      [2, 3, 4, 5, 6, 7, 8, 9, 1],
      [5, 6, 7, 8, 9, 1, 2, 3, 4],
      [8, 9, 1, 2, 3, 4, 5, 6, 7],
      [3, 4, 5, 6, 7, 8, 9, 1, 2],
      [6, 7, 8, 9, 1, 2, 3, 4, 5],
      [9, 1, 2, 3, 4, 5, 6, 7, 8]
    ]);
    setDifficulty('gentle');
    setSelectedIndex(-1);
    setSelectedNumber(null);
    setIsPencilMode(false);
    setIsEraseMode(false);
    setIsEraseLocked(false);
    setUndoStack([]);
    setRedoStack([]);
    setIsWon(false);
    setElapsedTime(0);
    setIsPaused(false);
    setCurrentScreen('game');

    setAnimatedNumbers([]);
    setActiveDealingNumbers([]);
    setVanishedCellIndexes(new Set());
    setLandedCellIndexes(new Set());
    setTempCards([]);

    setIsReplaying(false);
    setReplayBoard([]);
    setShowVictoryModal(false);
    setClimaxCellIdx(null);
    setShowStrokeOfGenius(false);
    setActionLog([]);
    setIsDailyChallenge(false);
    setDailyChallengeDate(null);
    const practiceSessionId = createOpaqueId('practice');
    setSessionId(practiceSessionId);
    saveRevisionRef.current = 0;
    stopSessionPersistence();
    lastInputTimeRef.current = Date.now();
    pausedAtRef.current = null;

    audioManager.setAudioScene('game');

    saveOnboardingState({
      step: isPro ? 'pro_practice' : 'newbie_practice',
      selectedCellIdx: null,
      selectedNumber: null,
      practiceFinished: false
    });
  };

  const createCurrentSession = (): GameSessionData => ({
    board,
    initialBoard,
    difficulty,
    solution,
    undoStack: compactSnapshotActionLogs(undoStack),
    redoStack: compactSnapshotActionLogs(redoStack),
    elapsedTime: elapsedTimeRef.current,
    isPencilMode,
    isEraseMode,
    isDailyChallenge,
    dailyChallengeDate,
    actionLog: actionLog.slice(-MAX_ACTION_LOG_ENTRIES),
    puzzleId,
    sessionId,
    saveRevision: saveRevisionRef.current,
    rating,
    bankVersion: PuzzleBankManifest.version,
    schemaVersion: GAME_SESSION_SCHEMA,
  });

  const readExistingSaveMetadata = (): { sessionId: string | null; saveRevision: number } | null => {
    try {
      const existingRaw = localStorage.getItem('sudoku_save');
      if (!existingRaw) return null;
      const existing = JSON.parse(existingRaw) as unknown;
      if (typeof existing !== 'object' || existing === null || Array.isArray(existing)) {
        return null;
      }
      const record = existing as { sessionId?: unknown; saveRevision?: unknown };
      return {
        sessionId: typeof record.sessionId === 'string' ? record.sessionId : null,
        saveRevision: Number.isInteger(record.saveRevision) ? Number(record.saveRevision) : 0,
      };
    } catch {
      // Treat malformed/corrupt saved JSON as absent so new sessions and imports can recover.
      return null;
    }
  };

  const persistSession = (session: GameSessionData, force = false): boolean => {
    try {
      if (force) {
        saveConflictRef.current = false;
        claimSaveOwnership(session.sessionId);
      } else {
        if (saveConflictRef.current) return false;

        const owner = readSaveOwner();
        if (owner && owner.writerId !== saveWriterId) {
          saveConflictRef.current = true;
          latestSessionRef.current = null;
          showToast('检测到另一个标签页正在保存；本标签页已停止自动保存以保护较新的进度', 0);
          return false;
        }
        if (!owner) claimSaveOwnership(session.sessionId);
      }

      const existingMeta = readExistingSaveMetadata();
      if (!force && existingMeta) {
        if (
          (existingMeta.sessionId && existingMeta.sessionId !== session.sessionId) ||
          existingMeta.saveRevision > saveRevisionRef.current
        ) {
          saveConflictRef.current = true;
          latestSessionRef.current = null;
          showToast('存档已被另一个标签页更新；本标签页不会覆盖它', 0);
          return false;
        }
      }

      const baseRevision = force
        ? Math.max(saveRevisionRef.current, existingMeta?.saveRevision ?? 0)
        : saveRevisionRef.current;
      const nextRevision = baseRevision + 1;
      const persistedSession = { ...session, saveRevision: nextRevision };
      localStorage.setItem('sudoku_save', JSON.stringify(persistedSession));
      saveRevisionRef.current = nextRevision;
      latestSessionRef.current = persistedSession;
      lastAutoSaveAtRef.current = Date.now();
      setHasSave(true);
      setSavedGamePreview({
        completedPercent: Math.round(
          (persistedSession.board.filter(cell => cell.val !== 0).length / 81) * 100,
        ),
        elapsedTime: persistedSession.elapsedTime,
      });
      return true;
    } catch (error) {
      console.error('Failed to auto-save game', error);
      showToast('自动保存失败：存储空间不足或浏览器已禁止本地存储', 0);
      return false;
    }
  };

  const applyGameSession = (session: GameSessionData, replaceStoredSave = true) => {
    puzzleLoadRequestRef.current += 1;
    let activeSession = session;
    if (replaceStoredSave) {
      const previousOwner = readSaveOwner();
      claimSaveOwnership(session.sessionId);
      try {
        const existingRevision = readExistingSaveMetadata()?.saveRevision ?? 0;
        const nextRevision = Math.max(session.saveRevision, existingRevision) + 1;
        activeSession = { ...session, saveRevision: nextRevision };
        localStorage.setItem('sudoku_save', JSON.stringify(activeSession));
      } catch (error) {
        try {
          if (previousOwner) {
            localStorage.setItem(SAVE_OWNER_STORAGE_KEY, JSON.stringify(previousOwner));
          } else {
            releaseSaveOwnership();
          }
        } catch {
          // Preserve the original activation failure.
        }
        throw new SessionActivationError('目标存储空间不可用，未切换当前对局', { cause: error });
      }
    }

    abortReplay();
    setActiveHint(null);
    setShowAnswerAssistanceConfirm(false);
    setReturnHomeConflictOpen(false);
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      saveOnboardingState({
        completed: true,
        step: 'idle',
        selectedCellIdx: null,
        selectedNumber: null,
        practiceFinished: true,
      });
    }
    stopSessionPersistence();
    claimSaveOwnership(activeSession.sessionId);
    if (replaceStoredSave) {
      lastAutoSaveAtRef.current = Date.now();
      setHasSave(true);
      setSavedGamePreview({
        completedPercent: Math.round(
          (activeSession.board.filter(cell => cell.val !== 0).length / 81) * 100,
        ),
        elapsedTime: activeSession.elapsedTime,
      });
    }

    setBoard(activeSession.board);
    setInitialBoard(activeSession.initialBoard);
    setDifficulty(activeSession.difficulty);
    setSolution(activeSession.solution);
    setUndoStack(activeSession.undoStack);
    setRedoStack(activeSession.redoStack);
    setElapsedTime(activeSession.elapsedTime);
    setIsPencilMode(activeSession.isPencilMode);
    setIsEraseMode(activeSession.isEraseMode);
    setIsEraseLocked(false);
    setIsDailyChallenge(activeSession.isDailyChallenge);
    setDailyChallengeDate(activeSession.dailyChallengeDate);
    setActionLog(activeSession.actionLog);
    setPuzzleId(activeSession.puzzleId);
    setSessionId(activeSession.sessionId);
    saveRevisionRef.current = activeSession.saveRevision;
    latestSessionRef.current = activeSession;
    setRating(activeSession.rating);
    setSelectedIndex(-1);
    setSelectedNumber(null);
    setIsWon(false);
    setIsPaused(false);
    setCurrentScreen('game');

    const remaining = getRemainingCounts(activeSession.board);
    const preCompleted = Array.from({ length: 9 }, (_, index) => index + 1)
      .filter(number => remaining[number] === 0)
      .filter(number => !activeSession.board.some(cell => cell.val === number && cell.hasConflict));
    setAnimatedNumbers(preCompleted);
    setActiveDealingNumbers([]);
    setVanishedCellIndexes(new Set());
    setLandedCellIndexes(new Set());
    setTempCards([]);
    setIsReplaying(false);
    setReplayBoard([]);
    setShowVictoryModal(false);
    setClimaxCellIdx(null);
    setShowStrokeOfGenius(false);
    lastInputTimeRef.current = Date.now();
    pausedAtRef.current = null;
  };

  // Throttled autosave. The latest valid session is also flushed on page exit.
  useEffect(() => {
    if (currentScreen !== 'game' || board.length !== 81 || isWon) return;
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') return;

    const session = createCurrentSession();
    latestSessionRef.current = session;
    const elapsedSinceSave = Date.now() - lastAutoSaveAtRef.current;

    if (autoSaveTimeoutRef.current) clearTimeout(autoSaveTimeoutRef.current);
    if (elapsedSinceSave >= AUTO_SAVE_INTERVAL_MS) {
      persistSession(session);
      return;
    }

    autoSaveTimeoutRef.current = setTimeout(() => {
      if (latestSessionRef.current) {
        persistSession({
          ...latestSessionRef.current,
          elapsedTime: elapsedTimeRef.current,
        });
      }
      autoSaveTimeoutRef.current = null;
    }, AUTO_SAVE_INTERVAL_MS - elapsedSinceSave);

    return () => {
      if (autoSaveTimeoutRef.current) {
        clearTimeout(autoSaveTimeoutRef.current);
        autoSaveTimeoutRef.current = null;
      }
    };
  }, [
    board,
    initialBoard,
    difficulty,
    solution,
    undoStack,
    redoStack,
    isPencilMode,
    isEraseMode,
    isDailyChallenge,
    dailyChallengeDate,
    actionLog,
    puzzleId,
    sessionId,
    rating,
    isWon,
    currentScreen,
    onboarding.step,
  ]);

  const handleGridCellKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (isPaused || isReplaying || hasBlockingModal) return;
    const movements: Record<string, number> = {
      ArrowLeft: index % 9 === 0 ? 8 : -1,
      ArrowRight: index % 9 === 8 ? -8 : 1,
      ArrowUp: index < 9 ? 72 : -9,
      ArrowDown: index >= 72 ? -72 : 9,
    };
    const offset = movements[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const nextIndex = index + offset;
    setSelectedIndex(nextIndex);
    requestAnimationFrame(() => {
      document.getElementById(`cell-${Math.floor(nextIndex / 9)}-${nextIndex % 9}`)?.focus();
    });
  };

  useEffect(() => {
    const flushLatestSession = () => {
      if (latestSessionRef.current) {
        persistSession({
          ...latestSessionRef.current,
          elapsedTime: elapsedTimeRef.current,
        });
      }
      releaseSaveOwnership();
    };
    window.addEventListener('pagehide', flushLatestSession);
    return () => window.removeEventListener('pagehide', flushLatestSession);
  }, []);

  const exitToHomeState = () => {
    setActiveHint(null);
    setShowAnswerAssistanceConfirm(false);
    setReturnHomeConflictOpen(false);
    setIsPaused(false);
    setSelectedIndex(-1);
    setSelectedNumber(null);
    setCurrentScreen('home');
  };

  const returnToHome = () => {
    if (isOnboardingPractice) {
      saveOnboardingState({
        completed: true,
        step: 'idle',
        selectedCellIdx: null,
        selectedNumber: null,
        practiceFinished: true,
      });
      exitToHomeState();
      return;
    }

    if (currentScreen === 'game' && !isWon && board.length === 81) {
      const session = createCurrentSession();
      latestSessionRef.current = session;
      if (!persistSession(session)) {
        setReturnHomeConflictOpen(true);
        return;
      }
      latestSessionRef.current = null;
      releaseSaveOwnership();
      if (autoSaveTimeoutRef.current) {
        clearTimeout(autoSaveTimeoutRef.current);
        autoSaveTimeoutRef.current = null;
      }
    }
    exitToHomeState();
  };

  const handleForceSaveAndReturnHome = () => {
    const session = createCurrentSession();
    latestSessionRef.current = session;
    if (!persistSession(session, true)) {
      showToast('本地存储当前不可写，您可以选择“放弃保存并返回主页”', 0);
      return;
    }
    latestSessionRef.current = null;
    releaseSaveOwnership();
    if (autoSaveTimeoutRef.current) {
      clearTimeout(autoSaveTimeoutRef.current);
      autoSaveTimeoutRef.current = null;
    }
    showToast('', 0);
    exitToHomeState();
  };

  const handleDiscardAndReturnHome = () => {
    stopSessionPersistence();
    showToast('', 0);
    exitToHomeState();
  };

  const loadGame = () => {
    try {
      const rawData = localStorage.getItem('sudoku_save');
      if (!rawData) return;
      applyGameSession(parseGameSessionJson(rawData), false);
      showToast('', 0);
    } catch (e) {
      console.error('Failed to load save', e);
      try {
        localStorage.removeItem('sudoku_save');
      } catch {
        // Ignore a second storage failure after the original load error.
      }
      setHasSave(false);
      setSavedGamePreview(null);
      showToast('存档已损坏或版本不兼容，未载入当前棋局', 0);
    }
  };

  // Multiple Checkpoint Load & Save handlers for each game
  const loadAllCheckpoints = () => {
    const list: Record<number, GameSessionData> = {};
    for (let i = 1; i <= 3; i++) {
      try {
        const raw = localStorage.getItem(`sudoku_checkpoint_${i}`);
        if (raw) {
          list[i] = parseGameSessionJson(raw);
        }
      } catch (e) {
        try {
          localStorage.removeItem(`sudoku_checkpoint_${i}`);
        } catch {
          // Storage may be unavailable; the invalid entry is simply ignored.
        }
        console.error(`Failed to parse checkpoint #${i}`, e);
      }
    }
    setCheckpoints(list);
  };

  const saveToCheckpoint = (slotId: number) => {
    // 🎓 Onboarding Intercept: block saving checkpoint during onboarding practice
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      audioManager.playCue('blocked');
      return;
    }

    audioManager.playCue('checkpoint');
    try {
      const checkpointData = createCurrentSession();
      localStorage.setItem(`sudoku_checkpoint_${slotId}`, JSON.stringify(checkpointData));
      loadAllCheckpoints();
      showToast(`已保存至存档点 ${slotId}`, 2000);
    } catch (error) {
      console.error(`Failed to save checkpoint #${slotId}`, error);
      showToast(`存档点 ${slotId} 保存失败`, 3000);
    }
  };

  const loadFromCheckpoint = (slotId: number) => {
    // 🎓 Onboarding Intercept: block loading checkpoint during onboarding practice
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      audioManager.playCue('blocked');
      return;
    }

    try {
      const raw = localStorage.getItem(`sudoku_checkpoint_${slotId}`);
      if (!raw) return;
      const data = parseGameSessionJson(raw);
      audioManager.playCue('checkpoint');

      const samePuzzle = Boolean(
        board.length === 81 &&
        initialBoard.length === 81 &&
        puzzleId &&
        data.puzzleId &&
        puzzleId === data.puzzleId &&
        data.initialBoard.every((cell, index) =>
          cell.val === initialBoard[index].val &&
          cell.isGiven === initialBoard[index].isGiven,
        ),
      );
      const currentSnap: BoardSnapshot = {
        vals: board.map(cell => cell.val),
        notes: board.map(cell => [...cell.notes]),
        actionLogLength: actionLog.length,
        actionLog: actionLog.slice(-MAX_ACTION_LOG_ENTRIES),
      };
      applyGameSession({
        ...data,
        undoStack: samePuzzle
          ? [...data.undoStack, currentSnap].slice(-MAX_UNDO_SNAPSHOTS)
          : data.undoStack,
      });
      
      showToast(`已载入存档点 ${slotId}`, 2000);
    } catch (e) {
      console.error(`Failed to load checkpoint #${slotId}`, e);
      if (e instanceof SessionActivationError) {
        showToast(`存档点 ${slotId} 有效，但自动存档不可写；已保留原对局和该存档点`, 0);
        return;
      }
      try {
        localStorage.removeItem(`sudoku_checkpoint_${slotId}`);
      } catch {
        // Invalid checkpoint stays hidden even if storage removal is blocked.
      }
      loadAllCheckpoints();
      showToast(`存档点 ${slotId} 已损坏，未载入`, 3500);
    }
  };

  const [confirmClearCheckpoints, setConfirmClearCheckpoints] = useState<boolean>(false);
  const confirmClearCheckpointsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (confirmClearCheckpointsTimerRef.current) {
        clearTimeout(confirmClearCheckpointsTimerRef.current);
      }
    };
  }, []);

  const clearAllCheckpoints = () => {
    if (!confirmClearCheckpoints) {
      setConfirmClearCheckpoints(true);
      showToast('再次点击以确认清除所有存档', 4000);
      if (confirmClearCheckpointsTimerRef.current) {
        clearTimeout(confirmClearCheckpointsTimerRef.current);
      }
      confirmClearCheckpointsTimerRef.current = setTimeout(() => {
        setConfirmClearCheckpoints(false);
        confirmClearCheckpointsTimerRef.current = null;
      }, 4000);
      return;
    }
    setConfirmClearCheckpoints(false);
    if (confirmClearCheckpointsTimerRef.current) {
      clearTimeout(confirmClearCheckpointsTimerRef.current);
      confirmClearCheckpointsTimerRef.current = null;
    }
    try {
      for (let i = 1; i <= 3; i++) {
        localStorage.removeItem(`sudoku_checkpoint_${i}`);
      }
      loadAllCheckpoints();
      showToast('已清除所有存档', 2000);
    } catch (error) {
      console.error('Failed to clear checkpoints', error);
      showToast('清除存档失败：本地存储当前不可写', 3500);
    }
  };

  const debugFillLeavingOne = () => {
    if (board.length === 0 || !solution || solution.length === 0) {
      showToast('调试：当前没有正在进行的对局或无解题', 2000);
      return;
    }
    const updated = board.map(cell => {
      return {
        ...cell,
        val: solution[cell.row][cell.col],
        hasConflict: false
      };
    });
    // Set the first non-given cell as 0 to leave 1 empty cell
    const firstNonGivenIndex = updated.findIndex(c => !c.isGiven);
    if (firstNonGivenIndex !== -1) {
      updated[firstNonGivenIndex].val = 0;
    }
    setBoard(updated);
    showToast('调试：已填满到仅剩 1 个空格 (手动填入最后一个数字即可自动触发隆重通关结算)', 3000);
  };

  const debugTriggerImmediateWin = () => {
    if (board.length === 0 || !solution || solution.length === 0) {
      showToast('调试：当前没有正在进行的对局或无解题', 2000);
      return;
    }
    const wonBoard = board.map(cell => ({
      ...cell,
      val: solution[cell.row][cell.col],
      hasConflict: false
    }));
    setBoard(wonBoard);
    setIsWon(true);
    stopSessionPersistence();
    void recordVictoryStats({
      id: sessionId,
      difficulty,
      elapsedTime: elapsedTimeRef.current,
      dailyDate: isDailyChallenge ? dailyChallengeDate ?? formatLocalDateKey() : null,
      resetGeneration: readStatsJournal().resetGeneration,
    }).catch(error => console.error('Failed to record debug victory', error));
    setFinalElapsedTime(elapsedTimeRef.current);
    if (victoryTimeoutRef.current) clearTimeout(victoryTimeoutRef.current);
    victoryTimeoutRef.current = setTimeout(() => {
      startVictoryReplay();
    }, 100);
    showToast('调试：已触发完美通关倒带与结算画面', 2500);
  };

  const debugDirectOpenVictoryModal = () => {
    setIsWon(true);
    setShowVictoryModal(true);
    showToast('调试：已强制弹出静态结算控制面板', 2000);
  };

  // Synchronize loading checkpoints, audio scene, and pause duration compensation on pause change
  useEffect(() => {
    if (isPaused) {
      if (pausedAtRef.current === null) {
        pausedAtRef.current = Date.now();
      }
      loadAllCheckpoints();
      // 🔊 Set Audio Scene to paused (fade out BGM smoothly)
      audioManager.setAudioScene('paused');
    } else {
      if (pausedAtRef.current !== null) {
        const pausedDurationMs = Math.max(0, Date.now() - pausedAtRef.current);
        lastInputTimeRef.current += pausedDurationMs;
        pausedAtRef.current = null;
      }
      if (currentScreen === 'game' && !isWon) {
        // 🔊 Set Audio Scene to game (fade in BGM smoothly if enabled)
        audioManager.setAudioScene('game');
      }
    }
  }, [isPaused, currentScreen, isWon]);

  // Sync home screen audio scene
  useEffect(() => {
    if (currentScreen === 'home') {
      audioManager.setAudioScene('home');
    }
  }, [currentScreen]);

  // Load checkpoints on startup as well
  useEffect(() => {
    loadAllCheckpoints();
  }, []);

  // Pause the game when tab/window is moved to background
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden && currentScreen === 'game' && !isWon && !isPaused) {
        setIsPaused(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentScreen, isWon, isPaused]);

  // Note: High-frequency live timer has been decoupled into dedicated <Timer> component

  // Keep selectedStars state in sync with difficulty
  useEffect(() => {
    if (currentScreen === 'home') {
      abortReplay();
      setIsWon(false);
      setShowVictoryModal(false);
    }
  }, [currentScreen]);

  // Automatic playback ticker for review mode steps
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (isReviewPlaying && isWon && !showVictoryModal) {
      const totalReviewSteps = orderedMoves.length;
      interval = setInterval(() => {
        setReviewStepIndex(prev => {
          const current = prev === -1 ? totalReviewSteps : prev;
          if (current >= totalReviewSteps) {
            setIsReviewPlaying(false);
            return totalReviewSteps;
          }
          return current + 1;
        });
      }, REVIEW_PLAY_SPEED_MS);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isReviewPlaying, isWon, showVictoryModal, orderedMoves.length]);

  useEffect(() => {
    if (difficulty === 'gentle') setSelectedStars(0);
    else if (difficulty === 'easy') setSelectedStars(1);
    else if (difficulty === 'medium') setSelectedStars(2);
    else if (difficulty === 'hard') setSelectedStars(3);
    else if (difficulty === 'diabolical') setSelectedStars(4);
    else if (difficulty === 'extreme') setSelectedStars(5);
  }, [difficulty]);

  // ------------------------------------------------------------------------
  // 3. Victory Checker (Syncs Stats & Achievements)
  // ------------------------------------------------------------------------
  useEffect(() => {
    if (board.length === 0) return;
    if (currentScreen !== 'game') return;
    if (isOnboardingPractice) return;
    
    // Check if fully filled with no empty cells and no conflicts
    const allFilled = board.every(c => c.val !== 0);
    const noConflicts = board.every(c => !c.hasConflict);
    const valids = board.every(c => c.val === solution[c.row][c.col]);

    if (allFilled && noConflicts && valids && !isWon) {
      const pool: ('genius' | 'kintsugi' | 'chain')[] = ['genius', 'kintsugi', 'chain'];
      const randomStyle = pool[Math.floor(Math.random() * pool.length)];
      setVictoryStyle(randomStyle);

      setIsWon(true);
      stopSessionPersistence();
      
      // Clean save since game is fully completed
      try {
        localStorage.removeItem('sudoku_save');
      } catch (error) {
        console.warn('Failed to clear completed save', error);
      }
      setHasSave(false);
      setSavedGamePreview(null);

      const completedDateKey = dailyChallengeDate ?? formatLocalDateKey();
      const resetGeneration = readStatsJournal().resetGeneration;
      void recordVictoryStats({
        id: sessionId,
        difficulty,
        elapsedTime: elapsedTimeRef.current,
        dailyDate: isDailyChallenge ? completedDateKey : null,
        resetGeneration,
      }).catch(error => {
        console.warn('Failed to save statistics', error);
        showToast('通关成功，但统计写入失败；请保留当前页面后重试', 0);
      });
      setFinalElapsedTime(elapsedTimeRef.current);

      // 🔊 Set Audio Scene to victory and trigger cinematic replay tip
      audioManager.setAudioScene('victory');
      triggerTip('victoryReplay', '🎬 电影级全盘复盘提示', '恭喜通关！结算面板已为您解锁【电影级复盘】。点击【开始复盘】按钮，即可完整重播放您这一局真实的解题思路和落子脉冲！');

      // Trigger Cinema Victory Replay Sequence!
      if (victoryTimeoutRef.current) clearTimeout(victoryTimeoutRef.current);
      if (prefersReducedMotion) {
        setShowVictoryModal(true);
      } else {
        victoryTimeoutRef.current = setTimeout(() => {
          void startVictoryReplay(randomStyle);
        }, 300);
      }
    }
  }, [
    board,
    solution,
    isWon,
    initialBoard,
    actionLog,
    difficulty,
    isDailyChallenge,
    dailyChallengeDate,
    sessionId,
    isOnboardingPractice,
    currentScreen,
    prefersReducedMotion,
  ]);

  const startVictoryReplay = async (styleOverride?: 'genius' | 'kintsugi' | 'chain') => {
    if (currentScreen !== 'game') return;
    if (prefersReducedMotion) {
      setShowVictoryModal(true);
      return;
    }

    const activeStyle = styleOverride ?? victoryStyle;
    const runId = ++replayRunIdRef.current;
    const isCancelled = () => isReplayAbortedRef.current || replayRunIdRef.current !== runId;

    // 🔊 Set Audio Scene to replay (BGM to 35%) and play rewind sound cue
    audioManager.setAudioScene('replay');
    audioManager.playCue('rewind');

    isReplayAbortedRef.current = false;
    // 🎭 第一幕：时光倒流（Rewind）
    const cleanInitial = JSON.parse(JSON.stringify(initialBoard));
    
    // Start with current board and trigger vanishing animation
    setReplayBoard(board);
    setIsReplaying(true);
    setIsRewinding(true);
    setShowVictoryModal(false);
    setClimaxCellIdx(null);
    setShowStrokeOfGenius(false);

    // Wait 800ms for rewind awareness (cells shrinking and fading)
    await new Promise(resolve => setTimeout(resolve, 800));
    if (isCancelled()) return;
    
    // Board is visually cleared, now swap to actual cleaned state
    setIsRewinding(false);
    setReplayBoard(cleanInitial);

    // Prepare chronological list of moves directly from real actionLog
    // "只播放真实动作" -> we map actionLog. If actionLog is empty or invalid, we fallback gracefully or play nothing.
    // "日志不完整时跳过缺失动作，不制造数据。"
    const moves = actionLog
      .filter(logItem => logItem.type !== 'auto_notes')
      .map((logItem, idx) => {
      return {
        type: logItem.type,
        cellIndex: logItem.cellIndex,
        number: logItem.number,
        prevVal: logItem.prevVal ?? 0,
        timeSpent: logItem.timeSpent ?? 1000,
        technique: logItem.technique,
        row: Math.floor(logItem.cellIndex / 9),
        col: logItem.cellIndex % 9,
        originalIndex: idx
      };
    }).filter(m => m.cellIndex >= 0 && m.cellIndex < 81);

    if (moves.length === 0) {
      // No real actions logged, skip replay and immediately show victory modal
      setIsReplaying(false);
      setShowVictoryModal(true);
      audioManager.setAudioScene('victory');
      return;
    }

    // Map difficulty (gentle, easy, medium, hard, diabolical, extreme) to stars (0 to 5)
    const diffToStars: Record<string, number> = {
      'gentle': 0,
      'easy': 1,
      'medium': 2,
      'hard': 3,
      'diabolical': 4,
      'extreme': 5
    };
    const stars = diffToStars[difficulty] ?? 1;

    // 计算特效次数 N:
    // 0~2星：N = 1
    // 3~4星：N = 2
    // 5星：N = 3
    let N = 1;
    if (stars >= 3 && stars <= 4) {
      N = 2;
    } else if (stars === 5) {
      N = 3;
    }

    // Only count 'input', 'hint', 'answer_assistance' moves with positive values for breakthrough detection
    const fillMoves = moves.filter(m => m.number !== 0);
    const sortedByTime = [...fillMoves]
      .map((m, idx) => ({ timeSpent: m.timeSpent, originalIndex: m.originalIndex }))
      .sort((a, b) => b.timeSpent - a.timeSpent);

    const breakthroughOriginalIndices = new Set(
      sortedByTime.slice(0, Math.min(N, sortedByTime.length)).map(item => item.originalIndex)
    );

    // 给这些对象打上标记 isBreakthrough = true
    const movesWithBreakthrough = moves.map(m => ({
      ...m,
      isBreakthrough: breakthroughOriginalIndices.has(m.originalIndex)
    }));

    // Find all indices of breakthrough moves
    const breakthroughIndicesList = movesWithBreakthrough
      .map((m, idx) => m.isBreakthrough ? idx : -1)
      .filter(idx => idx !== -1);

    // Helper external golden effect function
    const triggerGoldenEffect = (cellIdx: number, _style: string) => {
      setClimaxCellIdx(cellIdx);
      setShowStrokeOfGenius(true);
    };

    // Main Victory Replay controller loop
    // Default (势如破竹): base deal interval is 50ms
    for (let i = 0; i < movesWithBreakthrough.length; i++) {
      if (isCancelled()) return;

      const move = movesWithBreakthrough[i];
      const isBreakthrough = move.isBreakthrough;
      const isLastBreakthrough = isBreakthrough && (i === breakthroughIndicesList[breakthroughIndicesList.length - 1]);

      // If the action is a "clear" or "erase" or value goes back to 0:
      if (move.number === 0) {
        // "撤销和擦除使用倒带表现" -> we fade it out on replayBoard, and can play a reverse animation
        setReplayBoard(currBoard => {
          const updated = [...currBoard];
          updated[move.cellIndex] = {
            ...updated[move.cellIndex],
            val: 0,
            isHintPlayed: false,
            isAnswerAssistancePlayed: false
          };
          return updated;
        });

        // Set rewind visual flag temporarily to animate the cell clearing
        setVanishedCellIndexes(prev => {
          const next = new Set(prev);
          next.add(move.cellIndex);
          return next;
        });

        await new Promise(resolve => setTimeout(resolve, 150)); // quick rewind flash
        if (isCancelled()) return;

        setVanishedCellIndexes(prev => {
          const next = new Set(prev);
          next.delete(move.cellIndex);
          return next;
        });

        // Delay for the erase action
        await new Promise(resolve => setTimeout(resolve, 200));
        if (isCancelled()) return;
        continue;
      }

      let resolveLand!: () => void;
      const landedPromise = new Promise<void>(resolve => { resolveLand = resolve; });
      activeReplayLandResolverRef.current = resolveLand;

      const kbdEl = document.getElementById(`kbd-col-${move.number}`);
      const cellEl = document.getElementById(`cell-${move.row}-${move.col}`);

      let startX = window.innerWidth / 2;
      let startY = window.innerHeight;
      let startW = 50;
      let startH = 50;

      if (kbdEl) {
        const tileEl = kbdEl.querySelector('.main-tile') ?? kbdEl;
        const rect = tileEl.getBoundingClientRect();
        startX = rect.left;
        startY = rect.top;
        startW = rect.width;
        startH = rect.height;
      }

      let targetX = window.innerWidth / 2;
      let targetY = window.innerHeight / 2;
      let targetW = 60;
      let targetH = 60;

      if (cellEl) {
        const rect = cellEl.getBoundingClientRect();
        targetX = rect.left;
        targetY = rect.top;
        targetW = rect.width;
        targetH = rect.height;
      }

      const cardId = `replay-card-${move.cellIndex}-${i}-${Date.now()}`;

      // Vanish cell value inside grid before fly card lands
      setVanishedCellIndexes(prev => {
        const next = new Set(prev);
        next.add(move.cellIndex);
        return next;
      });

      const cardObj: TempCard = {
        id: cardId,
        val: move.number,
        startX,
        startY,
        startWidth: startW,
        startHeight: startH,
        targetX,
        targetY,
        targetWidth: targetW,
        targetHeight: targetH,
        delay: 0,
        // If it's a breakthrough move, fly a bit slower for cinematic elegance
        duration: isBreakthrough ? 0.72 : 0.35,
        cellIndex: move.cellIndex,
        onLand: () => {
          if (activeReplayLandResolverRef.current === resolveLand) {
            activeReplayLandResolverRef.current = null;
          }
          if (isCancelled()) {
            resolveLand();
            return;
          }
          // Restore grid cell visibility
          setVanishedCellIndexes(prev => {
            const next = new Set(prev);
            next.delete(move.cellIndex);
            return next;
          });
          // Update physical board state and keep residue on breakthrough land
          setReplayBoard(currBoard => {
            const updated = [...currBoard];
            updated[move.cellIndex] = { 
              ...updated[move.cellIndex], 
              val: move.number,
              // If this is a breakthrough move, mark it as golden residue!
              isGoldenResidue: isBreakthrough ? true : updated[move.cellIndex]?.isGoldenResidue,
              isHintPlayed: move.type === 'hint',
              isAnswerAssistancePlayed: move.type === 'answer_assistance'
            };
            return updated;
          });
          
          // 🔊 Play card-dealing sound effect on card landing during settlement replay
          audioManager.playCue('stack_complete');

          resolveLand();
        }
      };

      setTempCards(prev => [...prev, cardObj]);

      // Wait until the card lands
      await landedPromise;
      if (activeReplayLandResolverRef.current === resolveLand) {
        activeReplayLandResolverRef.current = null;
      }
      if (isCancelled()) return;

      if (isBreakthrough) {
        // Trigger external golden ripple or genius highlight rendering
        triggerGoldenEffect(move.cellIndex, activeStyle);

        // 🔊 Play climax sound cue
        if (activeStyle === 'genius') {
          audioManager.playCue('climax_genius');
        } else if (activeStyle === 'kintsugi') {
          audioManager.playCue('climax_kintsugi');
        } else if (activeStyle === 'chain') {
          audioManager.playCue('climax_chain');
        }

        if (isLastBreakthrough) {
          // Give a global screen flash and extra dramatic pause
          setIsGlobalFlash(true);
          setTimeout(() => {
            if (replayRunIdRef.current === runId) {
              setIsGlobalFlash(false);
            }
          }, 350);

          // Block/Pause for escalated last breakthrough
          await new Promise(resolve => setTimeout(resolve, 2000));
        } else {
          // Normal breakthrough pause
          await new Promise(resolve => setTimeout(resolve, 1500));
        }

        if (isCancelled()) return;

        // Hide special overlay highlight style after peak pauses
        setShowStrokeOfGenius(false);
      } else {
        // 🔊 Play normal card landing pulse tick (rate limited once every 4 cards)
        if (i % 4 === 0) {
          audioManager.playCue('replay_pulse');
        }

        // Dynamic Rate Replay Control (Speed Ramping):
        // "发牌速率不再固定，而是先慢后快触发神来一笔后，猛然加快逐渐变慢，先慢后快触发神来一笔后，猛然加快逐渐变慢，如此周期反复"
        
        // Find indices of previous and next breakthrough relative to current step i
        const prevBt = breakthroughIndicesList.reduce((acc, curr) => (curr < i ? Math.max(acc, curr) : acc), -1);
        const nextBt = breakthroughIndicesList.find(curr => curr > i) ?? movesWithBreakthrough.length;
        
        let delayMs = 50; // default backup
        
        if (prevBt === -1) {
          // Pre-first breakthrough or single breakthrough game: "先慢后快"
          // Starts slow (e.g. 320ms) and accelerates towards the first breakthrough (e.g. 40ms)
          const totalPre = Math.max(1, nextBt);
          const p = i / totalPre; // progress from 0 to near 1
          delayMs = 320 - (320 - 40) * Math.sin(p * Math.PI / 2);
        } else {
          // Subsequent cycles: "猛然加快逐渐变慢，先慢后快...如此周期反复"
          // We are between prevBt and nextBt. High-speed after prevBt (e.g. 20ms), slows down in middle (e.g. 320ms), speeds up again towards nextBt (e.g. 40ms)
          const segmentLen = nextBt - prevBt;
          if (segmentLen > 1) {
            const k = i - prevBt; // 1 to segmentLen - 1
            const p = (k - 1) / (segmentLen - 1); // progress from 0 to 1
            
            const baseTrend = 20 + (40 - 20) * p; // linearly transitions from initial speed-up (20ms) to final high-speed (40ms)
            const slowHump = 280 * Math.sin(p * Math.PI); // adds the slow deceleration wave peaking in the center
            delayMs = baseTrend + slowHump;
          } else {
            delayMs = 40;
          }
        }
        
        // 预判蓄力 (Bullet Time):
        // 当检测到下一个操作是 isBreakthrough 时，当前操作的延迟拉长至 400ms，营造屏息以待的凝滞感。
        const nextMove = movesWithBreakthrough[i + 1];
        const isNextMoveBreakthrough = nextMove && nextMove.isBreakthrough;
        if (isNextMoveBreakthrough) {
          delayMs = 400;
        }
        
        await new Promise(resolve => setTimeout(resolve, delayMs));
        if (isCancelled()) return;
      }
    }

    // Short cooldown to let the last hyper-speed cards finish flying
    await new Promise(resolve => setTimeout(resolve, 800));
    if (isCancelled()) return;
    setClimaxCellIdx(null);
    setIsReplaying(false);
    setShowVictoryModal(true);

    // 🔊 Set Audio Scene to victory (fade out BGM)
    audioManager.setAudioScene('victory');
  };

  // Completion animation observer trigger
  useEffect(() => {
    if (board.length === 0 || isWon) return;
    // Skip regular number-dealing animation on the final winning board so it never collides with victory replay.
    if (board.every(cell => cell.val !== 0 && !cell.hasConflict)) return;

    const remaining = getRemainingCounts(board);
    for (let num = 1; num <= 9; num++) {
      const left = remaining[num];
      if (left === 0) {
        // Check if there are no conflict errors for this number
        const valueCells = board.filter(cell => cell.val === num);
        const hasAnyConflict = valueCells.some(cell => cell.hasConflict);
        if (!hasAnyConflict) {
          if (!animatedNumbers.includes(num) && !activeDealingNumbers.includes(num)) {
            triggerDealingAnimation(num);
          }
          // Automatically cancel selection when filled up!
          if (selectedNumber === num) {
            setSelectedNumber(null);
            setSelectedIndex(-1);
          }
        }
      }
    }
  }, [board, animatedNumbers, activeDealingNumbers, isWon, selectedNumber]);

  // Sync animatedNumbers with currently complete numbers to allow re-trigger on undo/erase
  useEffect(() => {
    if (board.length === 0) return;
    const remaining = getRemainingCounts(board);
    setAnimatedNumbers(prev => {
      const validCompleted: number[] = [];
      prev.forEach(num => {
        if (remaining[num] === 0) {
          const valueCells = board.filter(cell => cell.val === num);
          const hasAnyConflict = valueCells.some(cell => cell.hasConflict);
          if (!hasAnyConflict) {
            validCompleted.push(num);
          }
        }
      });
      if (JSON.stringify(validCompleted) !== JSON.stringify(prev)) {
        return validCompleted;
      }
      return prev;
    });
  }, [board]);

  const triggerDealingAnimation = (num: number) => {
    const kbdEl = document.getElementById(`kbd-col-${num}`);
    if (!kbdEl) return;
    const tileEl = kbdEl.querySelector('.main-tile') ?? kbdEl;
    const kbdRect = tileEl.getBoundingClientRect();

    const newCards: TempCard[] = [];
    const completedIndices: number[] = [];

    board.forEach((cell, idx) => {
      if (cell.val === num) {
        const cellEl = document.getElementById(`cell-${cell.row}-${cell.col}`);
        if (cellEl) {
          const cellRect = cellEl.getBoundingClientRect();
          completedIndices.push(idx);
          newCards.push({
            id: `card-${num}-${idx}-${Date.now()}`,
            val: num,
            startX: kbdRect.left,
            startY: kbdRect.top,
            startWidth: kbdRect.width,
            startHeight: kbdRect.height,
            targetX: cellRect.left,
            targetY: cellRect.top,
            targetWidth: cellRect.width,
            targetHeight: cellRect.height,
            delay: newCards.length * 100, // 100ms staggered delay
            cellIndex: idx
          });
        }
      }
    });

    if (newCards.length === 0) return;

    // Mark as dealing only after cards are actually created
    setActiveDealingNumbers(prev => (prev.includes(num) ? prev : [...prev, num]));

    // Phase 1: Set cell indexes to vanished
    setVanishedCellIndexes(prev => {
      const next = new Set(prev);
      completedIndices.forEach(idx => next.add(idx));
      return next;
    });

    // Phase 2: Add cards to list to start flight
    let landedCount = 0;
    const totalBatchSize = newCards.length;

    const onLandTracker = () => {
      landedCount++;
      if (landedCount === totalBatchSize) {
        setActiveDealingNumbers(prev => prev.filter(n => n !== num));
        setAnimatedNumbers(prev => {
          if (!prev.includes(num)) {
            return [...prev, num];
          }
          return prev;
        });
      }
    };

    const cardsWithTracker = newCards.map(c => ({
      ...c,
      onLand: onLandTracker
    }));

    setTempCards(prev => [...prev, ...cardsWithTracker]);
  };

  const handleCardLanding = (card: TempCard) => {
    // Remove the card from temp list
    setTempCards(prev => prev.filter(c => c.id !== card.id));

    // Restore grid cell visibility
    setVanishedCellIndexes(prev => {
      const next = new Set(prev);
      next.delete(card.cellIndex);
      return next;
    });

    // Trigger bounce animation for cell
    setLandedCellIndexes(prev => {
      const next = new Set(prev);
      next.add(card.cellIndex);
      return next;
    });

    // End particle bounce style
    setTimeout(() => {
      setLandedCellIndexes(prev => {
        const next = new Set(prev);
        next.delete(card.cellIndex);
        return next;
      });
    }, 450);

    if (card.onLand) {
      card.onLand();
    }
  };

  // ------------------------------------------------------------------------
  // 4. Undo / Redo Snapshots Helper
  // ------------------------------------------------------------------------
  const saveSnapshot = (willLogAction = true) => {
    const snap: BoardSnapshot = {
      vals: board.map(c => c.val),
      notes: board.map(c => [...c.notes]),
      actionLogLength: actionLog.length,
      ...(willLogAction && actionLog.length >= MAX_ACTION_LOG_ENTRIES && actionLog[0]
        ? { actionLogHead: actionLog[0] }
        : {}),
    };
    setUndoStack(prev => [...prev, snap].slice(-MAX_UNDO_SNAPSHOTS));
    setRedoStack([]); // Clear redo stack on manual input
  };

  const handleAutoFillNotes = () => {
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return;
    // 🎓 Onboarding Intercept: block auto notes during onboarding practice
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      audioManager.playCue('blocked');
      return;
    }

    // 🌟 Hidden Easter Egg: only available on 3-star to 5-star puzzles (hard, diabolical, extreme)
    const diffToStars: Record<string, number> = {
      'gentle': 0, 'easy': 1, 'medium': 2, 'hard': 3, 'diabolical': 4, 'extreme': 5
    };
    const currentStars = diffToStars[difficulty] ?? 0;
    if (currentStars < 3) {
      audioManager.playCue('blocked');
      showToast('💡 全候选为高阶隐藏彩蛋，仅在 3星～5星 难度生效', 2500);
      return;
    }

    saveSnapshot();
    const updated = computeAutoNotes(board);
    setBoard(updated);
    logAction('auto_notes', 0, 0, 0, '一键填充候选数');
    audioManager.playCue('note');
    showToast('✨ 触发隐藏彩蛋：已自动填充全盘合法候选数！', 2500);
  };

  const handleUndo = () => {
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return;
    // 🎓 Onboarding Intercept: block undo/redo during onboarding practice
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      audioManager.playCue('blocked');
      return;
    }

    setActiveHint(null);
    if (undoStack.length === 0) return;
    audioManager.playCue('undo');
    const previous = undoStack[undoStack.length - 1];
    setUndoStack(prev => prev.slice(0, -1));

    let restoredLog = actionLog;
    let redoSnapshotLog: Pick<BoardSnapshot, 'actionLog' | 'actionLogTail'> = {};

    if (previous.actionLog) {
      restoredLog = previous.actionLog;
      // Preserve full current log when jumping across a checkpoint branch.
      redoSnapshotLog = { actionLog: [...actionLog] };
    } else if (previous.actionLogLength !== undefined) {
      if (
        previous.actionLogHead &&
        previous.actionLogLength === MAX_ACTION_LOG_ENTRIES &&
        actionLog.length === MAX_ACTION_LOG_ENTRIES
      ) {
        restoredLog = [previous.actionLogHead, ...actionLog.slice(0, -1)];
        const poppedTail = actionLog[actionLog.length - 1];
        redoSnapshotLog = poppedTail ? { actionLogTail: [poppedTail] } : {};
      } else if (actionLog.length >= previous.actionLogLength) {
        restoredLog = actionLog.slice(0, previous.actionLogLength);
        const removedTail = actionLog.slice(previous.actionLogLength);
        redoSnapshotLog = removedTail.length > 0 ? { actionLogTail: removedTail } : {};
      } else {
        restoredLog = actionLog;
        redoSnapshotLog = { actionLog: [...actionLog] };
      }
    }

    // Save current state to redo stack using compact delta whenever possible.
    const current: BoardSnapshot = {
      vals: board.map(c => c.val),
      notes: board.map(c => [...c.notes]),
      actionLogLength: actionLog.length,
      ...redoSnapshotLog,
    };
    setRedoStack(prev => [...prev, current].slice(-MAX_UNDO_SNAPSHOTS));

    // Restore board
    const updatedBoard = board.map((cell, idx) => {
      const given = initialBoard[idx]?.isGiven === true;
      return {
        ...cell,
        val: given ? initialBoard[idx].val : previous.vals[idx],
        notes: given ? [] : [...previous.notes[idx]],
        isGiven: given,
      };
    });

    setActionLog(restoredLog);
    setBoard(runConflictDetection(updatedBoard));
  };

  const handleRedo = () => {
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return;
    // 🎓 Onboarding Intercept: block undo/redo during onboarding practice
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      audioManager.playCue('blocked');
      return;
    }

    setActiveHint(null);
    if (redoStack.length === 0) return;
    audioManager.playCue('redo');
    const next = redoStack[redoStack.length - 1];
    setRedoStack(prev => prev.slice(0, -1));

    let restoredLog = actionLog;
    let undoSnapshotLog: Pick<BoardSnapshot, 'actionLog' | 'actionLogHead'> = {};

    if (next.actionLog) {
      restoredLog = next.actionLog;
      // Branching checkpoint redo: preserve current log so a subsequent undo restores it intact.
      undoSnapshotLog = { actionLog: [...actionLog] };
    } else if (next.actionLogTail && next.actionLogTail.length > 0) {
      const combined = [...actionLog, ...next.actionLogTail];
      restoredLog = combined.slice(-MAX_ACTION_LOG_ENTRIES);
      if (
        actionLog.length === MAX_ACTION_LOG_ENTRIES &&
        next.actionLogTail.length === 1 &&
        actionLog[0]
      ) {
        undoSnapshotLog = { actionLogHead: actionLog[0] };
      }
    } else if (next.actionLogLength !== undefined && next.actionLogLength <= actionLog.length) {
      restoredLog = actionLog.slice(0, next.actionLogLength);
    }

    // Save current state to undo stack
    const current: BoardSnapshot = {
      vals: board.map(c => c.val),
      notes: board.map(c => [...c.notes]),
      actionLogLength: actionLog.length,
      ...undoSnapshotLog,
    };
    setUndoStack(prev => [...prev, current].slice(-MAX_UNDO_SNAPSHOTS));

    // Restore board
    const updatedBoard = board.map((cell, idx) => {
      const given = initialBoard[idx]?.isGiven === true;
      return {
        ...cell,
        val: given ? initialBoard[idx].val : next.vals[idx],
        notes: given ? [] : [...next.notes[idx]],
        isGiven: given,
      };
    });

    setActionLog(restoredLog);
    setBoard(runConflictDetection(updatedBoard));
  };

  const applyHint = () => {
    if (!activeHint) return;
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return;

    let updated = [...board];

    if (activeHint.cellIndex !== null && activeHint.val !== undefined) {
      // Prioritize direct value fill (Naked Single / Hidden Single / Answer Assistance).
      const idx = activeHint.cellIndex;
      const value = activeHint.val;
      const targetCell = board[idx];
      if (!targetCell || targetCell.isGiven) {
        setActiveHint(null);
        return;
      }
      const prevVal = targetCell.val;
      saveSnapshot(true);

      updated = board.map((c, curIdx) => {
        if (curIdx === idx) {
          return { ...c, val: value, notes: [] };
        }
        return c;
      });

      // Clear candidates of the filled value in its row/col/box peers
      updated = updated.map((c, curIdx) => {
        if (curIdx === idx) return c;
        const isPeer = c.row === targetCell.row || c.col === targetCell.col || c.box === targetCell.box;
        if (isPeer && c.notes.includes(value)) {
          return { ...c, notes: c.notes.filter(n => n !== value) };
        }
        return c;
      });

      // Determine action type: Hint vs Answer Assistance
      const actionType = (activeHint.type === 'answer_assistance' || activeHint.title.includes('答案援助') || activeHint.title.includes('答案辅助') || activeHint.title.includes('Answer Assistance'))
        ? 'answer_assistance'
        : 'hint';
      logAction(actionType, idx, value, prevVal, activeHint.title);
    } else if (activeHint.eliminations && activeHint.eliminations.length > 0) {
      // Execute pure candidate eliminations (Locked Candidates / Naked Pair / X-Wing).
      saveSnapshot(false);
      updated = board.map((c, curIdx) => {
        const elims = activeHint.eliminations?.filter(e => e.cellIndex === curIdx) || [];
        if (elims.length > 0) {
          const valsToRemove = elims.map(e => e.val);
          return {
            ...c,
            notes: c.notes.filter(n => !valsToRemove.includes(n))
          };
        }
        return c;
      });
    } else {
      setActiveHint(null);
      return;
    }

    setBoard(runConflictDetection(updated));
    setActiveHint(null);
  };

  const handleHint = () => {
    // 🎓 Onboarding Intercept: block hint during onboarding practice
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      audioManager.playCue('blocked');
      return;
    }

    if (activeHint !== null) {
      setActiveHint(null);
      return;
    }

    // Play hint chime sound
    audioManager.playCue('hint');

    // 1. Conflict Detection
    // Check if there are any red circle conflicts in the board
    const conflictingCells = board.filter(cell => cell.hasConflict && cell.val !== 0);
    if (conflictingCells.length > 0) {
      // Find the first cell with a conflict
      const firstConflict = conflictingCells[0];
      const firstIdx = board.findIndex(cell => cell.row === firstConflict.row && cell.col === firstConflict.col);
      
      // Find its conflicting peer index (same value in row/col/box)
      let peerIdx = -1;
      for (let i = 0; i < 81; i++) {
        if (i === firstIdx) continue;
        const other = board[i];
        if (other.val === firstConflict.val) {
          if (other.row === firstConflict.row || other.col === firstConflict.col || other.box === firstConflict.box) {
            peerIdx = i;
            break;
          }
        }
      }

      setActiveHint({
        type: 'error',
        cellIndex: firstIdx,
        title: '排查冲突 (Conflict Warning)',
        message: `第 ${firstConflict.row + 1} 行第 ${firstConflict.col + 1} 列的数字 ${firstConflict.val} 产生了同宫/同行列冲突！`,
        desc: `该位置填入的【数字 ${firstConflict.val}】违反了数独的基本唯一性排斥规则。在继续推导其他步骤之前，您必须先清除或修改这两个冲突格子之一。`,
        highlightedIndexes: peerIdx !== -1 ? [firstIdx, peerIdx] : [firstIdx]
      });
      setSelectedIndex(firstIdx);
      return;
    }

    // 2. Impasse (No Solutions) Detection
    // Check if any empty cell has 0 possible candidates in its peer constraints
    for (let i = 0; i < 81; i++) {
      const cell = board[i];
      if (cell.val !== 0) continue;

      const allowed = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      for (let j = 0; j < 81; j++) {
        if (i === j) continue;
        const other = board[j];
        if (other.val !== 0) {
          if (other.row === cell.row || other.col === cell.col || other.box === cell.box) {
            allowed.delete(other.val);
          }
        }
      }

      if (allowed.size === 0) {
        // This cell has an absolute impasse! Find all its peers that are blocking it
        const blockingPeers: number[] = [];
        for (let j = 0; j < 81; j++) {
          if (i === j) continue;
          const other = board[j];
          if (other.val !== 0 && (other.row === cell.row || other.col === cell.col || other.box === cell.box)) {
            blockingPeers.push(j);
          }
        }

        setActiveHint({
          type: 'error',
          cellIndex: i,
          title: '盘面进入盲区 (Impasse Detected)',
          message: `第 ${cell.row + 1} 行第 ${cell.col + 1} 列无任何合法填入数字！`,
          desc: `因为周围的干扰单元格已经占据了 1 至 9 的全部数字，导致该格子目前是一个“无解死角”。当前推导已进入盲区，建议使用回撤或擦除某些格子。`,
          highlightedIndexes: [i, ...blockingPeers]
        });
        setSelectedIndex(i);
        return;
      }
    }

    // 2.5 Wrong-Entry Detection against the verified unique solution.
    // A puzzle with a unique solution becomes unsolvable as soon as any user cell deviates.
    if (solution.length === 9) {
      const wrongIdx = board.findIndex(
        cell => !cell.isGiven && cell.val !== 0 && cell.val !== solution[cell.row]?.[cell.col],
      );
      if (wrongIdx !== -1) {
        const wrongCell = board[wrongIdx];
        setActiveHint({
          type: 'error',
          cellIndex: wrongIdx,
          title: '排查错填 (Unsolvable Branch)',
          message: `第 ${wrongCell.row + 1} 行第 ${wrongCell.col + 1} 列填入的数字 ${wrongCell.val} 会导致后续无解！`,
          desc: `虽然当前尚未产生直接同行/列/宫冲突，但第 ${wrongCell.row + 1} 行第 ${wrongCell.col + 1} 列的【数字 ${wrongCell.val}】偏离了本题唯一解。请先擦除或撤销该格后再继续推理。`,
          highlightedIndexes: [wrongIdx],
        });
        setSelectedIndex(wrongIdx);
        return;
      }
    }

    // 3. Solve with Logical Steps
    // Convert current board cells to a 1D number array representing grid state (empty cells = 0)
    const gridArray = board.map(c => c.val);
    const solverResult = solveWithLogicalSteps(gridArray, solution.flat());

    if (solverResult.status === 'invalid') {
      setActiveHint({
        type: 'error',
        cellIndex: null,
        title: '盘面当前无解 (Invalid Board State)',
        message: '当前已填入的某些数字互相矛盾，导致整盘无解！',
        desc: '请使用撤销或擦除回退此前不确定的推测，再重新获取逻辑提示。',
        highlightedIndexes: [],
      });
      return;
    }

    if (solverResult.solved && solverResult.steps.length === 0) {
      // The grid is already fully and correctly solved
      setActiveHint({
        type: 'fallback',
        cellIndex: null,
        title: '盘面已完美解答 (Solved)',
        message: '恭喜！当前数独盘面已经全部正确填完！',
        desc: '所有格子都符合数独的标准规则，没有发现任何冲突或遗漏！',
        highlightedIndexes: []
      });
      return;
    }

    if (solverResult.steps && solverResult.steps.length > 0) {
      // Show the first logical step
      const step = solverResult.steps[0];
      const isDirectFillStep = step.finalCell !== undefined && step.finalVal !== undefined;
      
      setActiveHint({
        type: step.technique.toLowerCase().replace(/ /g, '_'),
        cellIndex: step.finalCell !== undefined ? step.finalCell : step.focusCells[0],
        val: step.finalVal,
        title: step.technique,
        message: step.description,
        desc: step.description,
        highlightedIndexes: [...step.focusCells, ...step.highlightCells],
        eliminations: isDirectFillStep ? undefined : step.eliminations
      });

      if (step.finalCell !== undefined) {
        setSelectedIndex(step.finalCell);
      } else if (step.focusCells.length > 0) {
        setSelectedIndex(step.focusCells[0]);
      }
      return;
    }

    // 4. Fallback Solution (if rule solver couldn't find a logical step but a solution exists)
    let fallbackIdx = -1;
    if (selectedIndex >= 0 && board[selectedIndex].val === 0) {
      fallbackIdx = selectedIndex;
    } else {
      fallbackIdx = board.findIndex(cell => cell.val === 0);
    }

    if (fallbackIdx >= 0) {
      setAssistanceTargetIndex(fallbackIdx);
      setShowAnswerAssistanceConfirm(true);
    }
  };

  const activateAnswerAssistance = (idx: number) => {
    if (idx < 0 || idx >= board.length || solution.length !== 9) {
      setShowAnswerAssistanceConfirm(false);
      return;
    }
    const cell = board[idx];
    if (!cell || cell.isGiven) {
      setShowAnswerAssistanceConfirm(false);
      return;
    }
    const correctVal = solution[cell.row][cell.col];
    audioManager.playCue('answer_assistance');
    saveSnapshot(true);

    let updated = board.map((c, curIdx) => {
      if (curIdx === idx) {
        return { ...c, val: correctVal, notes: [] };
      }
      return c;
    });
    updated = updated.map((c, curIdx) => {
      if (curIdx === idx) return c;
      const isPeer = c.row === cell.row || c.col === cell.col || c.box === cell.box;
      if (isPeer && c.notes.includes(correctVal)) {
        return { ...c, notes: c.notes.filter(n => n !== correctVal) };
      }
      return c;
    });

    logAction('answer_assistance', idx, correctVal, cell.val, '⚠️ 答案辅助 (Answer Assistance)');
    setBoard(runConflictDetection(updated));
    setSelectedIndex(idx);
    setActiveHint(null);
    setShowAnswerAssistanceConfirm(false);
    showToast(`已通过答案辅助填入：第 ${cell.row + 1} 行第 ${cell.col + 1} 列【${correctVal}】`, 2500);
  };

  const eraseCellByIndex = (idx: number): boolean => {
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return false;
    // 🎓 Onboarding Intercept: block erase during onboarding practice
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      audioManager.playCue('blocked');
      return false;
    }

    if (!Number.isInteger(idx) || idx < 0 || idx >= board.length) return false;
    const cell = board[idx];
    if (!cell || cell.isGiven) return false;
    if (cell.val === 0 && cell.notes.length === 0) return false;

    audioManager.playCue('erase');
    const prevVal = cell.val;
    saveSnapshot();
    const updated = board.map((c, i) => {
      if (i === idx) {
        return { ...c, val: 0, notes: [] };
      }
      return c;
    });

    logAction('erase', idx, 0, prevVal);
    setBoard(runConflictDetection(updated));
    return true;
  };

  const handleErase = () => {
    setActiveHint(null);
    if (selectedIndex !== -1) {
      eraseCellByIndex(selectedIndex);
    }
  };

  const handleEraseButtonClick = () => {
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return;
    const now = Date.now();
    const isDouble = now - lastEraseClickRef.current < 350;

    if (isEraseLocked) {
      // 单击后解除锁定
      setIsEraseLocked(false);
      setIsEraseMode(false);
      lastEraseClickRef.current = 0;
      audioManager.playCue('number_pick');
      return;
    }

    if (isDouble) {
      // 双击进入锁定状态，可以连续删除
      setIsEraseLocked(true);
      setIsEraseMode(true);
      lastEraseClickRef.current = 0;
      audioManager.playCue('number_pick');
      return;
    }

    // 单击未锁定状态：
    lastEraseClickRef.current = now;
    if (selectedIndex !== -1 && !board[selectedIndex]?.isGiven && (board[selectedIndex]?.val !== 0 || board[selectedIndex]?.notes.length > 0)) {
      eraseCellByIndex(selectedIndex);
    } else {
      setIsEraseMode(prev => !prev);
    }
  };

  const handleEraseButtonDoubleClick = () => {
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return;
    if (!isEraseLocked) {
      setIsEraseLocked(true);
      setIsEraseMode(true);
      lastEraseClickRef.current = 0;
      audioManager.playCue('number_pick');
    }
  };

  const handleCellInput = (idx: number, num: number) => {
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return;
    if (!Number.isInteger(idx) || idx < 0 || idx >= board.length || num < 1 || num > 9) return;
    // 🎓 Onboarding Intercept
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      if (idx !== 0 || num !== 1) {
        audioManager.playCue('blocked');
        return;
      }
    }

    setActiveHint(null);
    const cell = board[idx];
    if (cell.isGiven) return;

    const prevCounts = getRemainingCounts(board);
    if (!isPencilMode && cell.val !== num) {
      if (prevCounts[num] <= 0) {
        audioManager.playCue('blocked');
        return;
      }
    }

    const isUnitComplete = (b: Cell[], matchFn: (c: Cell) => boolean) => {
      const u = b.filter(matchFn);
      return u.length === 9 && u.every(c => c.val !== 0 && !c.hasConflict);
    };
    const wasRowComplete = isUnitComplete(board, c => c.row === cell.row);
    const wasColComplete = isUnitComplete(board, c => c.col === cell.col);
    const wasBoxComplete = isUnitComplete(board, c => c.box === cell.box);

    const prevVal = cell.val;
    const willLogAction = isPencilMode ? prevVal !== 0 : true;
    saveSnapshot(willLogAction);

    let updated = board.map((c, curIdx) => {
      if (curIdx !== idx) return c;

      if (isPencilMode) {
        // Toggle note
        const hasNote = c.notes.includes(num);
        const updatedNotes = hasNote
          ? c.notes.filter(n => n !== num)
          : [...c.notes, num].sort((a, b) => a - b);
        return { ...c, val: 0, notes: updatedNotes };
      } else {
        // Direct fill value (if same click, erase)
        const updatedVal = c.val === num ? 0 : num;
        return { ...c, val: updatedVal, notes: [] };
      }
    });

    let playedSound = false;

    if (isPencilMode) {
      if (prevVal !== 0) {
        logAction('erase', idx, 0, prevVal);
      }
      audioManager.playCue('note');
      playedSound = true;
    } else {
      const updatedVal = updated[idx].val;
      if (updatedVal !== prevVal) {
        const actionType = updatedVal === 0 ? 'erase' : 'input';
        logAction(actionType, idx, updatedVal, prevVal);

        if (actionType === 'erase') {
          audioManager.playCue('erase');
          playedSound = true;
        }

        const targetCell = board[idx];
        updated = updated.map((c, curIdx) => {
          if (curIdx === idx) return c;
          const isPeer = c.row === targetCell.row || c.col === targetCell.col || c.box === targetCell.box;
          if (isPeer && c.notes.includes(updatedVal)) {
            return { ...c, notes: c.notes.filter(n => n !== updatedVal) };
          }
          return c;
        });
      }
    }

    const finalBoard = runConflictDetection(updated);
    setBoard(finalBoard);

    // 🔊 Audio Cue & Motion Evaluation after board state updates
    if (!isPencilMode) {
      const placedCell = finalBoard[idx];
      if (placedCell && placedCell.val !== 0) {
        if (placedCell.hasConflict) {
          audioManager.playCue('conflict');
          setShakingCellIdx(idx);
          setTimeout(() => setShakingCellIdx(null), 250);

          // Highlight source peers that cause conflict
          const sources = new Set(
            finalBoard
              .map((c, i) => i)
              .filter(i => i !== idx && finalBoard[i].val === placedCell.val && (
                finalBoard[i].row === placedCell.row ||
                finalBoard[i].col === placedCell.col ||
                finalBoard[i].box === placedCell.box
              ))
          );
          setConflictSourceIndexes(sources);
          setTimeout(() => setConflictSourceIndexes(new Set()), 1200);

          triggerTip('conflictWarning', '⚠️ 盘面冲突排查提示', '检测到您的落子出现冲突。此时可以点击下方的【提示】按钮，它能帮您智能分析冲突原因或提供排查线索。');
        } else {
          // Check for line / col / box unit completion
          const isRowComplete = isUnitComplete(finalBoard, c => c.row === cell.row);
          const isColComplete = isUnitComplete(finalBoard, c => c.col === cell.col);
          const isBoxComplete = isUnitComplete(finalBoard, c => c.box === cell.box);

          let completedUnitsCount = 0;
          const sweepCells = new Set<number>();
          if (!wasRowComplete && isRowComplete) {
            completedUnitsCount++;
            finalBoard.forEach((c, i) => { if (c.row === cell.row) sweepCells.add(i); });
          }
          if (!wasColComplete && isColComplete) {
            completedUnitsCount++;
            finalBoard.forEach((c, i) => { if (c.col === cell.col) sweepCells.add(i); });
          }
          if (!wasBoxComplete && isBoxComplete) {
            completedUnitsCount++;
            finalBoard.forEach((c, i) => { if (c.box === cell.box) sweepCells.add(i); });
          }

          const finalCounts = getRemainingCounts(finalBoard);
          const isStackComplete = finalCounts[num] === 0 && prevCounts[num] > 0;

          if (isStackComplete) {
            audioManager.playCue('stack_complete');
            playedSound = true;
          }

          if (completedUnitsCount > 0) {
            audioManager.playUnitComplete(completedUnitsCount);
            playedSound = true;
            setCompletedSweep({ centerIdx: idx, cells: sweepCells });
            if (sweepTimeoutRef.current) clearTimeout(sweepTimeoutRef.current);
            sweepTimeoutRef.current = setTimeout(() => setCompletedSweep(null), 900);
          }

          // If no other sound played, play pentatonic-tuned place sound matching number 1..9
          if (!playedSound) {
            audioManager.playPlace(placedCell.val);
          }
        }
      } else if (placedCell && placedCell.val === 0 && !playedSound) {
        audioManager.playCue('erase');
      }
    }

    // 🎓 Onboarding: mark practice as finished if index 0 is correctly filled with 1
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      if (idx === 0 && finalBoard[0].val === 1) {
        saveOnboardingState({ practiceFinished: true });
      }
    }

    // Check for 10-moves manual checkpoint suggestion
    const validMovesCount = actionLog.filter(a => a.type === 'input').length;
    if (validMovesCount >= 10 && !onboarding.tipsShown.checkpointIntro) {
      triggerTip('checkpointIntro', '💾 游戏自动与手动存盘', '您已经完成了 10 次有效落子！游戏会为您【自动保存】进度。顶部的 1, 2, 3 是手动档位，可以供您手动保存分支路线，随时一键拉回！');
    }
  };

  const handleAutoFillNotesRef = useRef(handleAutoFillNotes);
  handleAutoFillNotesRef.current = handleAutoFillNotes;

  const cancelHintHold = useCallback(() => {
    if (hintLongPressTimerRef.current) {
      clearTimeout(hintLongPressTimerRef.current);
      hintLongPressTimerRef.current = null;
    }
    setIsHoldingHint(false);
  }, []);

  const startHintHold = (e: React.PointerEvent) => {
    if (isPaused || isWon || isReplaying || currentScreen !== 'game') return;
    if (e.button !== undefined && e.button !== 0) return;

    hintLongPressTriggeredRef.current = false;
    setIsHoldingHint(true);

    if (hintLongPressTimerRef.current) {
      clearTimeout(hintLongPressTimerRef.current);
    }

    hintLongPressTimerRef.current = setTimeout(() => {
      hintLongPressTriggeredRef.current = true;
      setIsHoldingHint(false);
      handleAutoFillNotesRef.current();
    }, 3000);
  };

  const handleHintButtonClick = () => {
    if (hintLongPressTriggeredRef.current) {
      hintLongPressTriggeredRef.current = false;
      return;
    }
    cancelHintHold();
    handleHint();
  };

  useEffect(() => {
    if (isPaused || isWon || isReplaying || currentScreen !== 'game') {
      cancelHintHold();
    }
  }, [isPaused, isWon, isReplaying, currentScreen, cancelHintHold]);

  useEffect(() => {
    return () => {
      if (hintLongPressTimerRef.current) {
        clearTimeout(hintLongPressTimerRef.current);
      }
    };
  }, []);

  const handleCellClick = (idx: number) => {
    if (isPaused || isReplaying) return;
    if (isWon) {
      setSelectedIndex(prev => prev === idx ? -1 : idx);
      return;
    }
    
    if (activeHint !== null) {
      setActiveHint(null);
    }
    
    const cell = board[idx];
    if (!cell) return;

    // 1. 如果处于擦除锁定模式或临时擦除模式
    if (isEraseLocked || isEraseMode) {
      eraseCellByIndex(idx);
      if (!isEraseLocked) {
        setIsEraseMode(false);
      }
      return;
    }

    // 2. 双击棋盘已填入数字快速移除 (笔记模式下禁用双击整格清空，防止快点候选数误删全格笔记)
    const now = Date.now();
    const isDouble = (lastCellClickRef.current.idx === idx) && (now - lastCellClickRef.current.time < 350);
    lastCellClickRef.current = { idx, time: now };

    if (!isPencilMode && isDouble && !cell.isGiven && (cell.val !== 0 || cell.notes.length > 0)) {
      eraseCellByIndex(idx);
      setSelectedIndex(idx);
      lastCellClickRef.current = { idx: -1, time: 0 };
      return;
    }
    
    if (selectedNumber !== null) {
      if (!cell.isGiven) {
        handleCellInput(idx, selectedNumber);
        setSelectedIndex(idx);
      } else {
        setSelectedIndex(prev => prev === idx ? -1 : idx);
      }
    } else {
      setSelectedIndex(prev => prev === idx ? -1 : idx);
    }
  };

  const handleNumberInput = (num: number) => {
    if (currentScreen !== 'game' || isPaused || isWon || isReplaying) return;
    setIsEraseMode(false);
    setIsEraseLocked(false);
    // 🎓 Onboarding intercept: only allow selecting number 1
    if (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') {
      if (num !== 1) {
        audioManager.playCue('blocked');
        return;
      }
    }

    const remCounts = getRemainingCounts(board);
    const hasConflictForNum = board.some(cell => cell.val === num && cell.hasConflict);
    if (!isPencilMode && !hasConflictForNum && remCounts[num] <= 0 && selectedNumber !== num) {
      audioManager.playCue('blocked');
      return;
    }

    // 移除选中空格时的自动填充功能，仅作为切换底部数字处理 (纯画笔选色模式)
    setSelectedNumber(prev => {
      const next = prev === num ? null : num;
      if (next !== null) {
        audioManager.playCue('number_pick');
      }
      return next;
    });
    setSelectedIndex(-1);
  };

  const handleCellClickRef = useRef(handleCellClick);
  handleCellClickRef.current = handleCellClick;
  const onCellClickStable = useCallback((idx: number) => {
    handleCellClickRef.current(idx);
  }, []);

  const handleGridCellKeyDownRef = useRef(handleGridCellKeyDown);
  handleGridCellKeyDownRef.current = handleGridCellKeyDown;
  const onCellKeyDownStable = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>, idx: number) => {
    handleGridCellKeyDownRef.current(event, idx);
  }, []);

  const cellThemeStyles = useMemo(() => ({
    givenText: isDarkMode ? 'text-[#E5E5EA]' : 'text-[#3D3730]',
    placedText: isDarkMode ? 'text-[#6BBF99]' : 'text-[#3E5C49]',
    conflictText: isDarkMode ? 'text-[#FF6961]' : 'text-[#A84545]',
    noteText: isDarkMode ? 'text-[#B7B7BD]' : 'text-[#514A42]',
  }), [isDarkMode]);

  const hasBlockingModal =
    onboarding.step === 'entrance' ||
    onboarding.step === 'newbie_rules' ||
    isLoadingPuzzle ||
    showStats ||
    showAnswerAssistanceConfirm ||
    returnHomeConflictOpen ||
    Boolean(puzzleLoadError) ||
    showCalendar ||
    aboutModalOpen ||
    showVictoryModal ||
    isSoundSettingsOpen;

  // ------------------------------------------------------------------------
  // 6. Keyboard Listener
  // ------------------------------------------------------------------------
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isReplaying) {
        e.preventDefault();
        skipReplay();
        return;
      }
      if (currentScreen !== 'game' || isPaused || isWon || isReplaying || hasBlockingModal) return;

      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }
      
      const key = e.key;
      const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
      if (!hasModifier && key >= '1' && key <= '9') {
        const num = parseInt(key, 10);
        if (selectedIndex !== -1) {
          const cell = board[selectedIndex];
          if (cell && !cell.isGiven) {
            handleCellInput(selectedIndex, num);
            if (!isPencilMode) setSelectedIndex(-1);
          }
        } else {
          handleNumberInput(num);
        }
      } else if (!hasModifier && (key === 'Backspace' || key === 'Delete')) {
        handleErase();
      } else if (key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        ((key.toLowerCase() === 'y' && (e.ctrlKey || e.metaKey)) ||
        (key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && e.shiftKey)) && !e.altKey
      ) {
        e.preventDefault();
        handleRedo();
      } else if (!hasModifier && (key === 'p' || key === 'P')) {
        setIsPencilMode(prev => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedIndex,
    isPencilMode,
    board,
    undoStack,
    redoStack,
    currentScreen,
    isPaused,
    isWon,
    isReplaying,
    hasBlockingModal,
    onboarding.step,
  ]);

  // Remaining counts (1-9)
  const activeBoardForCounts = isReplaying && replayBoard.length > 0 ? replayBoard : board;
  const remainingCounts = useMemo<number[]>(
    () => (activeBoardForCounts.length > 0 ? getRemainingCounts(activeBoardForCounts) : Array(10).fill(9)),
    [activeBoardForCounts],
  );

  // ------------------------------------------------------------------------
  // Helper to Import and Export Sudoku Codes
  // ------------------------------------------------------------------------
  const handleImportCode = () => {
    setImportError('');
    const trimmed = importInput.trim();
    if (!trimmed) {
      setImportError('请输入数独代码！');
      return;
    }
    if (trimmed.length > MAX_IMPORT_TEXT_LENGTH) {
      setImportError('导入文本过长，请检查后重试。');
      return;
    }

    // 1. JSON String parsing
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsedSession = parseGameSessionJson(trimmed, { rejectCompleted: true });
        applyGameSession({
          ...parsedSession,
          isDailyChallenge: false,
          dailyChallengeDate: null,
        });
        setAboutModalOpen(false); // Close modal
        
        showToast('成功导入数独存档状态！', 2000);
        return;
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : '格式解析错误';
        setImportError(`JSON 导入失败: ${message}`);
        return;
      }
    }

    // 2. 81-digit String parsing
    const cleaned = trimmed.replace(/\./g, '0').replace(/\s+/g, '');
    if (/^[0-9]{81}$/.test(cleaned)) {
      try {
        const gridArray = cleaned.split('').map(Number);
        const temp9x9 = Array.from({ length: 9 }, (_, row) =>
          gridArray.slice(row * 9, row * 9 + 9),
        );
        if (!isSudokuGridValid(temp9x9)) {
          throw new Error('题面已有同行、同列或同宫重复数字');
        }
        const importedBoard = createBoardFromGrid(gridArray);
        applyGameSession(parseGameSession({
          board: importedBoard,
          initialBoard: importedBoard,
          difficulty: 'medium',
          solution: undefined,
          undoStack: [],
          redoStack: [],
          elapsedTime: 0,
          isPencilMode: false,
          isEraseMode: false,
          isDailyChallenge: false,
          dailyChallengeDate: null,
          actionLog: [],
          puzzleId: `imported:${cleaned}`,
          sessionId: createOpaqueId('import'),
          saveRevision: 0,
          rating: 0,
          bankVersion: PuzzleBankManifest.version,
          schemaVersion: GAME_SESSION_SCHEMA,
        }, { rejectCompleted: true }));
        setAboutModalOpen(false); // Close modal

        showToast('成功导入 81 位数独字符棋盘！', 2000);
        return;
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : '未知错误';
        setImportError(`字符棋盘解析失败: ${message}`);
        return;
      }
    }

    setImportError('数独代码格式不正确：必须为 81 位数字，或者是导出的 JSON 存档对象。');
  };

  const copyText = async (text: string, kind: 'json' | 'string') => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('当前环境不支持剪贴板写入');
      }
      await navigator.clipboard.writeText(text);
      setCopiedExport(kind);
      setImportError('');
      setTimeout(() => setCopiedExport(null), 2000);
    } catch (error) {
      console.error('Failed to copy export', error);
      setCopiedExport(null);
      setImportError('复制失败，请在下方文本框中手动选择并复制。');
      setImportInput(text);
    }
  };

  const copyCurrentGameJSON = async () => {
    if (board.length === 0) return;
    await copyText(JSON.stringify(createCurrentSession()), 'json');
  };

  const copyCurrentGame81Char = async () => {
    if (board.length === 0) return;
    const str = board.map(c => c.val).join('');
    await copyText(str, 'string');
  };

  const C = useMemo(() => ({
    bgApp: isDarkMode ? 'bg-[#1C1C1E]' : 'bg-[#EBE5DB]',
    textApp: isDarkMode ? 'text-[#D4D4D4]' : 'text-[#48423B]',
    borderBase: isDarkMode ? 'border-[#3A3A3C]' : 'border-[#C8C0B4]',
    title: isDarkMode ? 'text-[#E5E5EA]' : 'text-[#48423B]',
    titleSub: isDarkMode ? 'text-[#8E8E93]' : 'text-[#82786D]',
    topBarBg: isDarkMode ? 'bg-[#2C2C2E] border-[#3A3A3C]' : 'bg-[#E0D8CC] border-[#C8C0B4]',
    timePillBg: isDarkMode ? 'bg-[#3A3A3C] border-[#48484A]' : 'bg-[#EAE4D9] border-[#C8C0B4]',
    timePillText: isDarkMode ? 'text-[#E5E5EA]' : 'text-[#48423B]',
    timePillDot: isDarkMode ? 'bg-[#30D158]' : 'bg-[#A39686]',
    iconBtn: isDarkMode ? 'bg-[#2C2C2E] border-[#3A3A3C] text-[#8E8E93] hover:bg-[#3A3A3C]' : 'bg-[#EAE4D9] border-[#C8C0B4] text-[#82786D] hover:bg-[#E0D8CC]',
    boardBg: isDarkMode ? 'bg-[#0D0D0E] border-[#0D0D0E]' : 'bg-[#9E9485] border-[#9E9485]',
    cellNormal: isDarkMode ? 'bg-[#2C2C2E]' : 'bg-[#DCD4C7]',
    cellGiven: isDarkMode ? 'bg-[#242426]' : 'bg-[#F5EFE6]',
    cellSelected: isDarkMode ? 'bg-[#636366]' : 'bg-[#AC9F8E]',
    cellSameNum: isDarkMode ? 'bg-[#48484A]' : 'bg-[#CFC6B6]',
    cellPeer: isDarkMode ? 'bg-[#3A3A3C]' : 'bg-[#D6CDBF]',
    cellInnerNormal: isDarkMode ? 'bg-[#2C2C2E] border-[#3A3A3C] shadow-[0_2px_4px_rgba(0,0,0,0.3)]' : 'bg-[#E5DFD4] border-[#C8C0B4] shadow-[0_2px_5px_rgba(72,66,59,0.06)]',
    cellInnerConflict: isDarkMode ? 'bg-[#4A2D2D] border-[#FF6961]/60 shadow-[0_2px_4px_rgba(255,105,97,0.18)]' : 'bg-[#F2DFDF] border-[#C96B6B] shadow-[0_2px_4px_rgba(239,68,68,0.15)]',
    bottomBtnDisabled: isDarkMode ? 'bg-[#1C1C1E] border-[#2C2C2E]' : 'bg-[#DED6C8] border-[#C8C0B4]',
    bottomBtn: isDarkMode ? 'bg-[#2C2C2E] border-[#3A3A3C] hover:bg-[#3A3A3C] text-[#E5E5EA]' : 'bg-[#E5DFD4] border-[#C8C0B4] hover:bg-[#DED6C8] text-[#48423B]',
    bottomBtnIcon: isDarkMode ? 'text-[#8E8E93]' : 'text-[#7D7368]',
    bottomBtnSub: isDarkMode ? 'text-[#8E8E93]' : 'text-[#857B6F]',
    hintBtnBg: isDarkMode ? 'bg-[#30D158]/20 border-[#30D158]/30 hover:bg-[#30D158]/30 text-[#30D158]' : 'bg-[#D0DDD4] border-[#B2C4B7] hover:bg-[#C2D1C7] text-[#3E5C49]',
    hintBtnIcon: isDarkMode ? 'text-[#30D158]' : 'text-[#3E5C49]',
    eraserIcon: isDarkMode ? 'text-[#FF6961]' : 'text-[#A84545]',
    pencilActiveBg: isDarkMode ? 'bg-[#30D158]/20 border-[#30D158]/40 hover:bg-[#30D158]/30 text-[#30D158]' : 'bg-[#D0DDD4] border-[#B2C4B7] hover:bg-[#C2D1C7] text-[#3E5C49]',
    pencilActiveIcon: isDarkMode ? 'text-[#30D158]' : 'text-[#3E5C49]',
    pencilActiveDot: isDarkMode ? 'bg-[#30D158]' : 'bg-[#3E5C49]',
    padCard: isDarkMode ? 'bg-[#2C2C2E] border-[#3A3A3C] shadow-[0_2px_4px_rgba(0,0,0,0.3)] text-[#E5E5EA]' : 'bg-[#E5DFD4] border-[#C8C0B4] shadow-[0_2px_4px_rgba(72,66,59,0.04)] text-[#48423B]',
    padCardCheckBg: isDarkMode ? 'bg-[#1C1C1E] border-[#2C2C2E]' : 'bg-[#DCD4C7] border-[#C8C0B4]',
    padCardCheckText: isDarkMode ? 'text-[#48484A]' : 'text-[#857B6F]',
    padCardSelBase: isDarkMode ? 'bg-[#3A3A3C] border-[#30D158]/40 ring-[#30D158]/20 text-[#30D158]' : 'bg-[#D0DDD4] border-[#3E5C49] ring-[#3E5C49]/20 text-[#3E5C49]',
    padCardSelOuter: isDarkMode ? 'border-[#30D158]/40' : 'border-[#3E5C49]',
    dashLine: isDarkMode ? 'border-[#30D158]/40' : 'border-[#3E5C49]/40',
    modalOverlay: isDarkMode ? 'bg-black/80' : 'bg-[#2B2824]/60',
    modalBg: isDarkMode ? 'bg-[#2C2C2E] border-[#3A3A3C]' : 'bg-[#EBE5DB] border-[#C8C0B4]',
    modalIconBg: isDarkMode ? 'bg-[#1C1C1E] border-[#2C2C2E]' : 'bg-[#DCD4C7] border-[#C8C0B4]',
    modalIconText: isDarkMode ? 'text-[#30D158]' : 'text-[#3E5C49]',
    subGridBg: isDarkMode ? 'bg-[#3A3A3C]' : 'bg-[#C8C0B4]',
  }), [isDarkMode]);

  // Helper to calculate cell fills percent for Resume progress
  const getCompletedPercent = () => {
    if (board.length === 0) return 0;
    const filled = board.filter(c => c.val !== 0).length;
    return Math.round((filled / 81) * 100);
  };

  // Build the Calendar grid representation for the current real month (only when open)
  // Mon=0, Tue=1, Wed=2, Thu=3, Fri=4, Sat=5, Sun=6
  const calendarDays = useMemo(() => {
    if (!showCalendar) return [];
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstDayIndex = new Date(year, month, 1).getDay();
    const emptyCells = firstDayIndex === 0 ? 6 : firstDayIndex - 1;
    
    const days: { placeholder: boolean; day: number; dateKey: string }[] = [];
    for (let i = 0; i < emptyCells; i++) {
      days.push({ placeholder: true, day: 0, dateKey: '' });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      days.push({
        placeholder: false,
        day: d,
        dateKey: formatLocalDateKey(new Date(year, month, d)),
      });
    }
    return days;
  }, [showCalendar]);

  // Reset core game state cleanly back to starting cells
  const handleResetBoard = () => {
    abortReplay();
    if (initialBoard.length === 0) return;
    const nextSessionId = createOpaqueId('game');
    setBoard(JSON.parse(JSON.stringify(initialBoard)));
    setUndoStack([]);
    setRedoStack([]);
    setActionLog([]);
    setSelectedIndex(-1);
    setSelectedNumber(null);
    setIsPencilMode(false);
    setIsEraseMode(false);
    setIsEraseLocked(false);
    setAnimatedNumbers([]);
    setCompletedSweep(null);
    setShakingCellIdx(null);
    setConflictSourceIndexes(new Set());
    setActiveHint(null);
    setShowAnswerAssistanceConfirm(false);
    setReturnHomeConflictOpen(false);
    setIsWon(false);
    setShowVictoryModal(false);
    setElapsedTime(0);
    setIsPaused(false);
    setSessionId(nextSessionId);
    stopSessionPersistence();
    claimSaveOwnership(nextSessionId);
    try {
      localStorage.removeItem('sudoku_save');
    } catch {
      // Ignore storage error during reset cleanup.
    }
    setHasSave(false);
    setSavedGamePreview(null);
    lastInputTimeRef.current = Date.now();
    pausedAtRef.current = null;
  };

  useEffect(() => {
    if (!hasBlockingModal) return;
    const modalElements = Array.from(
      document.querySelectorAll<HTMLElement>('[data-modal="true"]'),
    );
    const modal = modalElements.at(-1);
    if (!modal) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const focusableSelector =
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';
    const getFocusable = () =>
      Array.from(modal.querySelectorAll<HTMLElement>(focusableSelector))
        .filter(element => !element.hasAttribute('disabled') && element.offsetParent !== null);
    getFocusable()[0]?.focus();

    const handleModalKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (onboarding.step === 'entrance' || onboarding.step === 'newbie_rules' || isLoadingPuzzle) return;
        event.preventDefault();
        if (showVictoryModal) setShowVictoryModal(false);
        else if (returnHomeConflictOpen) setReturnHomeConflictOpen(false);
        else if (puzzleLoadError) setPuzzleLoadError(null);
        else if (showAnswerAssistanceConfirm) setShowAnswerAssistanceConfirm(false);
        else if (showCalendar) setShowCalendar(false);
        else if (showStats) {
          setShowStats(false);
          setConfirmClearStats(false);
        }
        else if (aboutModalOpen) setAboutModalOpen(false);
        else if (isSoundSettingsOpen) setIsSoundSettingsOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusable();
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleModalKeys);
    return () => {
      document.removeEventListener('keydown', handleModalKeys);
      previouslyFocused?.focus();
    };
  }, [
    hasBlockingModal,
    isLoadingPuzzle,
    onboarding.step,
    showVictoryModal,
    returnHomeConflictOpen,
    puzzleLoadError,
    showAnswerAssistanceConfirm,
    showCalendar,
    showStats,
    aboutModalOpen,
    isSoundSettingsOpen,
  ]);

  const totalWins = stats.totalWon || (
    stats.gentle.won +
    stats.easy.won +
    stats.medium.won +
    stats.hard.won +
    stats.diabolical.won +
    stats.extreme.won
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className={`safe-area-shell min-h-screen min-h-[100dvh] ${currentScreen === 'game' ? 'lg:h-[100dvh] lg:overflow-hidden' : ''} ${C.bgApp} ${C.textApp} flex flex-col font-sans transition-colors duration-300 relative`}>
      {/* Replay interaction guard with an explicit escape route. */}
      {isReplaying && (
        <div className="fixed inset-0 z-[100] cursor-default" aria-live="polite">
          <button
            type="button"
            onClick={skipReplay}
            className="pointer-events-auto fixed right-4 top-[calc(1rem+env(safe-area-inset-top,0px))] min-h-11 rounded-xl bg-black/75 px-4 text-sm font-bold text-white shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            跳过复盘（Esc）
          </button>
        </div>
      )}

      {/* 纸牌洗牌中加载动画层 */}
      <AnimatePresence>
        {isLoadingPuzzle && (
          <motion.div
            key="shuffling-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/45 backdrop-blur-[4px] z-[200] flex flex-col justify-center items-center"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className={`p-8 rounded-2xl border ${isDarkMode ? 'bg-[#252528] border-zinc-700 shadow-zinc-950/60' : 'bg-[#F4EFE6] border-[#D4CBB9] shadow-amber-950/20'} shadow-2xl flex flex-col items-center gap-5`}
            >
              {/* Shuffling Card Animation */}
              <div className="relative w-16 h-20 flex items-center justify-center">
                {[0, 1, 2].map((i) => (
                  <motion.div
                    key={i}
                    className={`absolute w-12 h-16 rounded-lg border-2 flex items-center justify-center font-black text-lg shadow-md ${
                      isDarkMode 
                        ? 'border-emerald-500 bg-zinc-800 text-emerald-400' 
                        : 'border-[#4C8577] bg-white text-[#4C8577]'
                    }`}
                    animate={{
                      x: [0, (i - 1) * 28, 0],
                      y: [0, -8, 0],
                      rotate: [0, (i - 1) * 12, 0],
                      zIndex: [3 - i, 5, 3 - i]
                    }}
                    transition={{
                      duration: 1.4,
                      repeat: Infinity,
                      delay: i * 0.22,
                      ease: "easeInOut"
                    }}
                  >
                    ♣
                  </motion.div>
                ))}
              </div>
              <span className={`text-xs font-black tracking-widest ${isDarkMode ? 'text-zinc-300' : 'text-[#48423B]'} animate-pulse`}>
                洗牌中...
              </span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      
      {/* 全局高光闪烁 */}
      <AnimatePresence>
        {isGlobalFlash && (
          <motion.div
            key="global-flash-overlay"
            initial={{ opacity: 1 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            className="fixed inset-0 bg-white/80 dark:bg-amber-400/25 z-[110] pointer-events-none"
          />
        )}
      </AnimatePresence>
      
      {/* Auto-save/Status toast alerts */}
      <AnimatePresence>
        {saveStatus && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -20, x: '-50%' }}
            animate={{ opacity: 1, y: 16, x: '-50%' }}
            exit={{ opacity: 0, y: -20, x: '-50%' }}
            className={`fixed top-[calc(1rem+env(safe-area-inset-top,0px))] left-1/2 z-[100] ${isDarkMode ? 'bg-[#30D158] text-[#1C1C1E]' : 'bg-[#4C8577] text-white'} px-6 py-2.5 rounded-full shadow-lg text-xs tracking-wider uppercase font-bold max-w-[90vw] text-center`}
          >
            {saveStatus}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {(onboarding.step === 'entrance' || onboarding.step === 'newbie_rules') && (
          <motion.div
            data-modal="true"
            role="dialog"
            aria-modal="true"
            aria-labelledby="onboarding-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[190] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          >
            <motion.section
              initial={{ scale: 0.96, y: 16 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.96, y: 16 }}
              className={`${C.modalBg} w-full max-w-md rounded-3xl border p-6 shadow-2xl`}
            >
              {onboarding.step === 'entrance' ? (
                <div className="space-y-5">
                  <div className="space-y-2 text-center">
                    <SudokuLogo isDarkMode={isDarkMode} className="mx-auto h-16 w-16" />
                    <h2 id="onboarding-title" className={`text-xl font-black ${C.title}`}>
                      欢迎来到数独大师
                    </h2>
                    <p className={`text-sm leading-6 ${C.titleSub}`}>
                      先告诉我你的熟悉程度，我会给你恰到好处的引导。
                    </p>
                  </div>
                  <div className="grid gap-3">
                    <button
                      type="button"
                      autoFocus
                      onClick={() => saveOnboardingState({ step: 'newbie_rules' })}
                      className="min-h-12 rounded-2xl bg-emerald-600 px-4 font-bold text-white shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                    >
                      我是新手，先看规则
                    </button>
                    <button
                      type="button"
                      onClick={() => startOnboardingPractice(true)}
                      className={`min-h-12 rounded-2xl border px-4 font-bold ${C.iconBtn} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500`}
                    >
                      我熟悉数独，直接试一格
                    </button>
                    <button
                      type="button"
                      onClick={handleSkipOnboarding}
                      className="min-h-11 rounded-xl px-4 text-sm font-semibold opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      暂时跳过
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div>
                    <h2 id="onboarding-title" className={`text-xl font-black ${C.title}`}>
                      30 秒掌握操作
                    </h2>
                    <ol className={`mt-3 space-y-3 text-sm leading-6 ${C.titleSub}`}>
                      <li>1. 先点底部数字，再点棋盘空格；这是默认的“数字优先”输入。</li>
                      <li>2. 需要记录候选时，打开铅笔模式再选择数字。</li>
                      <li>3. 红色冲突表示同行、同列或同宫出现重复数字。</li>
                    </ol>
                  </div>
                  <div className="grid gap-3">
                    <button
                      type="button"
                      autoFocus
                      onClick={() => startOnboardingPractice(false)}
                      className="min-h-12 rounded-2xl bg-emerald-600 px-4 font-bold text-white shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                    >
                      开始一步练习
                    </button>
                    <button
                      type="button"
                      onClick={handleSkipOnboarding}
                      className="min-h-11 rounded-xl px-4 text-sm font-semibold opacity-70 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      跳过并进入主页
                    </button>
                  </div>
                </div>
              )}
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>

      {isOnboardingPractice && (
        <aside
          aria-live="polite"
          className={`fixed left-1/2 top-3 z-[90] w-[min(92vw,420px)] -translate-x-1/2 rounded-2xl border p-3 shadow-xl ${C.modalBg}`}
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className={`text-sm font-black ${C.title}`}>
                {onboarding.practiceFinished ? '做对了！' : '练习：先选数字 1，再点左上角空格'}
              </p>
              <p className={`mt-0.5 text-xs ${C.titleSub}`}>
                {onboarding.practiceFinished ? '你已经掌握数字优先输入。' : '其他按键暂时锁定，放心尝试。'}
              </p>
            </div>
            {onboarding.practiceFinished ? (
              <button
                type="button"
                onClick={handleCompleteOnboarding}
                className="min-h-11 shrink-0 rounded-xl bg-emerald-600 px-4 text-xs font-black text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
              >
                完成引导
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSkipOnboarding}
                className="min-h-11 shrink-0 rounded-xl px-3 text-xs font-bold opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                跳过
              </button>
            )}
          </div>
        </aside>
      )}

      <div
        id="app-main-content"
        className="flex min-h-0 flex-1 flex-col"
        inert={hasBlockingModal ? true : undefined}
      >
      <AnimatePresence mode="wait">
        {/* ==================================================================== */}
        {/* 1. HOME SCREEN (主界面) */}
        {/* ==================================================================== */}
        {currentScreen === 'home' && (
          <motion.div
            key="home-screen"
            data-layout="home-screen"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            transition={{ duration: 0.25 }}
            className="mx-auto my-auto flex w-full max-w-lg shrink-0 flex-col px-4 py-6 select-none sm:max-w-2xl lg:py-3 xl:max-w-4xl"
          >
            {/* Header: Brand and Global Settings */}
            <header data-layout="home-header" className="flex justify-between items-center pb-4 border-b border-dashed border-gray-500/20">
              <button
                type="button"
                aria-label="数独大师标志"
                className="flex items-center gap-2 text-left cursor-pointer active:scale-95 transition-transform rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                onClick={() => {
                  logoClickCountRef.current += 1;
                  if (logoClickCountRef.current >= 5) {
                    setAboutModalOpen(true);
                    setActiveTab('architecture'); // Unlock easter egg tab
                    logoClickCountRef.current = 0;
                  }
                }}
              >
                <div className="p-0.5 rounded-xl flex items-center justify-center">
                  <SudokuLogo isDarkMode={isDarkMode} className="w-10 h-10 transition-transform duration-300 hover:scale-105" />
                </div>
                <div>
                  <h1 className={`text-lg font-black tracking-wider ${C.title}`}>SUDOKU</h1>
                  <p className={`text-[10px] ${C.titleSub} font-bold uppercase tracking-widest`}>Classic Master</p>
                </div>
              </button>

              {/* Header Actions */}
              <div className="flex items-center gap-2">
                {/* Rules & Audio Settings */}
                <button
                  type="button"
                  onClick={() => setIsSoundSettingsOpen(true)}
                  className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-2.5 rounded-xl transition-all border flex items-center justify-center ${C.iconBtn}`}
                  title="音效与音量设置"
                  aria-label="音效与音量设置"
                >
                  <Volume2 size={16} />
                </button>

                {/* Statistics icon */}
                <button
                  type="button"
                  onClick={() => setShowStats(true)}
                  className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-2.5 rounded-xl transition-all border flex items-center justify-center ${C.iconBtn}`}
                  title="个人统计数据"
                  aria-label="个人统计数据"
                >
                  <BarChart3 size={16} />
                </button>

                {/* Theme Toggle */}
                <button
                  type="button"
                  onClick={() => setIsDarkMode(prev => !prev)}
                  className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-2.5 rounded-xl transition-all border flex items-center justify-center ${isDarkMode ? 'bg-[#3A3A3C] text-[#E5E5EA] hover:bg-[#48484A]' : 'bg-[#EAE6DF] text-[#4A443B] hover:bg-[#D5D2C9]'}`}
                  title={isDarkMode ? '切换到浅色主题' : '切换到深色主题'}
                  aria-label={isDarkMode ? '切换到浅色主题' : '切换到深色主题'}
                >
                  {isDarkMode ? <Sun size={16} /> : <Moon size={16} />}
                </button>

                {/* About / Info */}
                <button
                  type="button"
                  onClick={() => setAboutModalOpen(true)}
                  className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-2.5 rounded-xl transition-all border flex items-center justify-center ${C.iconBtn}`}
                  title="关于与开发者代码导出"
                  aria-label="关于与导入导出"
                >
                  <Info size={16} />
                </button>
              </div>
            </header>

            {/* Main CTA Area */}
            <main data-layout="home-main" className="my-6 flex flex-col space-y-5 lg:my-3 lg:space-y-4">
              


              {/* Play / Resume Banner */}
              {hasSave && (
                <motion.button
                  type="button"
                  initial={{ scale: 0.95, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ delay: 0.1 }}
                  onClick={loadGame}
                  className={`relative w-full overflow-hidden cursor-pointer p-5 rounded-2xl border text-left active:scale-98 transition-all hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isDarkMode 
                      ? 'bg-[#2C2C2E]/90 hover:bg-[#323235] border-[#30D158]/30 shadow-[0_4px_20px_rgba(48,209,88,0.06)]' 
                      : 'bg-[#E5DFD4] hover:bg-[#DCD4C7] border-[#C8C0B4] shadow-[0_4px_20px_rgba(72,66,59,0.04)]'
                  }`}
                >
                  {/* Glowing background hint */}
                  <div className={`absolute top-0 right-0 w-24 h-24 rounded-full filter blur-xl ${isDarkMode ? 'bg-[#30D158]/10' : 'bg-[#4C8577]/10'} transform translate-x-4 -translate-y-4`} />
                  
                  <div className="flex justify-between items-center">
                    <div className="space-y-1">
                      <span className={`text-[10px] font-extrabold uppercase tracking-widest ${isDarkMode ? 'text-[#30D158]' : 'text-[#4C8577]'}`}>
                        检测到未完棋局
                      </span>
                      <h2 className={`text-xl font-black tracking-tight ${C.title}`}>继续解题</h2>
                      <div className="flex items-center gap-1.5 text-xs text-gray-500 font-medium">
                        <span>进度 {savedGamePreview?.completedPercent ?? getCompletedPercent()}%</span>
                        <span>•</span>
                        <span>已用时 {formatTime(savedGamePreview?.elapsedTime ?? elapsedTimeRef.current)}</span>
                      </div>
                    </div>

                    <div className={`w-12 h-12 rounded-full flex items-center justify-center text-white ${isDarkMode ? 'bg-[#30D158]/20 text-[#30D158]' : 'bg-[#4C8577]/10 text-[#4C8577]'} border ${isDarkMode ? 'border-[#30D158]/40' : 'border-[#4C8577]/30'} shadow`}>
                      <Play size={18} fill="currentColor" className="ml-0.5" />
                    </div>
                  </div>
                </motion.button>
              )}

              {/* Star Difficulty Selector on Main Screen */}
              <div className={`p-5 rounded-3xl border ${C.borderBase} ${C.topBarBg} space-y-4 shadow-sm`}>
                <div className="text-center space-y-0.5">
                  <h2 className={`text-xs font-black tracking-wider uppercase opacity-75 ${C.titleSub}`}>选择挑战难度</h2>
                </div>

                {(() => {
                  const currentLevelIndex = hoveredStars !== null ? hoveredStars : selectedStars;
                  const activeLevel = DIFFICULTY_LEVELS[currentLevelIndex] || DIFFICULTY_LEVELS[0];

                  return (
                    <div className="flex flex-col items-center justify-center space-y-4">
                      {/* Big Display Title and badge */}
                      <div className="text-center w-full">
                        <div className={`w-full text-center py-2.5 rounded-2xl text-base font-black tracking-wide border shadow-xs transition-colors duration-300 ${
                          activeLevel.id === 'gentle' ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20' :
                          activeLevel.id === 'easy' ? 'bg-[#30D158]/10 text-[#30D158] border-[#30D158]/20' :
                          activeLevel.id === 'medium' ? 'bg-amber-500/10 text-amber-500 border-amber-500/20' :
                          activeLevel.id === 'hard' ? 'bg-orange-500/10 text-orange-500 border-orange-500/20' :
                          activeLevel.id === 'diabolical' ? 'bg-purple-500/10 text-purple-500 border-purple-500/20' :
                          'bg-red-500/10 text-red-500 border-red-500/20'
                        }`}>
                          {activeLevel.title}
                        </div>
                      </div>

                      {/* Row with 0-star chip + 5 Stars */}
                      <div
                        role="radiogroup"
                        aria-label="数独难度"
                        className="flex items-center justify-center gap-2 bg-gray-500/5 p-2 sm:p-3 rounded-2xl border border-gray-500/10 w-full"
                      >
                        {/* 0-star selector chip */}
                        <button
                          type="button"
                          role="radio"
                          aria-checked={selectedStars === 0}
                          aria-label="0 星，基础"
                          onClick={() => {
                            setSelectedStars(0);
                            setHoveredStars(null);
                          }}
                          onMouseEnter={() => setHoveredStars(0)}
                          onMouseLeave={() => setHoveredStars(null)}
                          className={`min-h-11 px-3 py-1.5 rounded-xl text-xs font-black transition-all active:scale-95 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                            currentLevelIndex === 0
                              ? 'bg-emerald-500 text-white border-emerald-500 shadow-md shadow-emerald-500/10'
                              : `bg-transparent opacity-60 hover:opacity-100 ${C.titleSub} border-transparent`
                          }`}
                        >
                          基础
                        </button>

                        {/* Vertical divider */}
                        <div className="w-[1px] h-6 bg-gray-500/20" />

                        {/* Star icons */}
                        <div 
                          className="flex items-center gap-0.5 sm:gap-1.5"
                          onMouseLeave={() => setHoveredStars(null)}
                        >
                          {[1, 2, 3, 4, 5].map((s) => {
                            // Star is active if s is <= currentLevelIndex
                            const isActive = s <= currentLevelIndex;
                            return (
                              <button
                                type="button"
                                role="radio"
                                aria-checked={selectedStars === s}
                                aria-label={`${s} 星，${DIFFICULTY_LEVELS[s].name}`}
                                key={s}
                                onClick={() => {
                                  if (selectedStars === s) {
                                    setSelectedStars(0); // Toggle back to 0
                                  } else {
                                    setSelectedStars(s);
                                  }
                                }}
                                onMouseEnter={() => setHoveredStars(s)}
                                className="min-h-11 min-w-11 p-2 transition-all duration-150 transform hover:scale-110 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-xl"
                                style={{ touchAction: 'manipulation' }}
                              >
                                <svg
                                  xmlns="http://www.w3.org/2000/svg"
                                  viewBox="0 0 24 24"
                                  className={`w-7 h-7 transition-colors duration-200 ${
                                    isActive
                                      ? 'fill-amber-400 stroke-amber-500 filter drop-shadow-[0_0_2px_rgba(251,191,36,0.3)]'
                                      : 'fill-transparent stroke-gray-400 dark:stroke-zinc-600 opacity-45'
                                  }`}
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                >
                                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                                </svg>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Live description card */}
                      <div className={`w-full p-4 rounded-2xl border ${C.borderBase} bg-gray-500/5 shadow-inner space-y-2 transition-all duration-300 min-h-[145px] flex flex-col justify-center`}>
                        <div className="text-left">
                          <span className="text-[11px] uppercase tracking-wider font-extrabold opacity-65">重点突破技术</span>
                          <h3 className={`font-black text-xs leading-relaxed ${C.title} mt-0.5`}>
                            {activeLevel.techniques}
                          </h3>
                        </div>
                        <div className="border-t border-dashed border-gray-500/10 pt-2 text-left">
                          <span className="text-[11px] uppercase tracking-wider font-extrabold opacity-65">逻辑难度描述</span>
                          <p className="text-xs opacity-80 mt-0.5 leading-relaxed">
                            {activeLevel.desc}
                          </p>
                        </div>
                      </div>

                      {/* New Game Command Action */}
                      <button
                        type="button"
                        onClick={() => {
                          startNewGame(activeLevel.id);
                        }}
                        className={`w-full py-3.5 px-6 rounded-2xl text-white font-black tracking-wider uppercase flex items-center justify-center gap-2 shadow-lg hover:-translate-y-0.5 active:scale-98 transition-all duration-300 ${
                          activeLevel.id === 'gentle' ? 'bg-emerald-600 shadow-emerald-500/10' :
                          activeLevel.id === 'easy' ? 'bg-[#30D158] shadow-[#30D158]/10' :
                          activeLevel.id === 'medium' ? 'bg-amber-500 shadow-amber-500/10' :
                          activeLevel.id === 'hard' ? 'bg-orange-500 shadow-orange-500/10' :
                          activeLevel.id === 'diabolical' ? 'bg-purple-500 shadow-purple-500/10' :
                          'bg-red-500 shadow-red-500/10'
                        }`}
                      >
                        <Play size={15} fill="currentColor" />
                        <span>开启【{activeLevel.name}】数独挑战</span>
                      </button>
                    </div>
                  );
                })()}
              </div>

              {/* 每日挑战 Daily Challenge calendar launcher option */}
              <button
                type="button"
                onClick={() => setShowCalendar(true)}
                className={`w-full py-4 px-5 rounded-2xl border ${C.borderBase} ${C.topBarBg} hover:bg-gray-500/5 hover:border-yellow-500/30 active:scale-98 transition-all flex items-center justify-between shadow-sm`}
              >
                <div className="flex items-center gap-3">
                  <div className={`p-2.5 rounded-xl ${isDarkMode ? 'bg-yellow-500/10 text-yellow-500' : 'bg-yellow-500/5 text-yellow-600'} flex items-center justify-center border ${isDarkMode ? 'border-yellow-500/20' : 'border-yellow-500/15'}`}>
                    <Calendar size={18} />
                  </div>
                  <div className="text-left">
                    <h2 className={`font-black text-sm ${C.title}`}>📅 每日签到挑战</h2>
                    <p className="text-[11px] opacity-70 leading-relaxed mt-0.5">参与今日打卡挑战，赢独享皇冠</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-yellow-500/90 bg-yellow-500/10 border border-yellow-500/20 px-2 py-0.5 rounded-full">
                    🔥 连胜 {stats.streak} 天
                  </span>
                  <ChevronRight size={16} className="opacity-60" />
                </div>
              </button>


              {/* Mini Stats Card */}
              <button
                type="button"
                onClick={() => setShowStats(true)}
                aria-label="查看个人统计数据"
                className={`w-full grid grid-cols-3 gap-3 p-4 rounded-2xl border ${C.topBarBg} border-dashed cursor-pointer hover:bg-gray-500/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500`}
              >
                <div className="text-center">
                  <p className="text-[11px] opacity-70 font-bold">已解开</p>
                  <p className={`text-lg font-black ${C.title}`}>{totalWins} 局</p>
                </div>
                <div className="text-center border-x border-gray-500/10">
                  <p className="text-[11px] opacity-70 font-bold">签到连胜</p>
                  <p className="text-lg font-black text-yellow-500">🔥 {stats.streak} 天</p>
                </div>
                <div className="text-center">
                  <p className="text-[11px] opacity-70 font-bold">最佳纪录</p>
                  <p className={`text-lg font-black ${C.title}`}>
                    {(() => {
                      const times = [
                        stats.gentle?.bestTime,
                        stats.easy?.bestTime,
                        stats.medium?.bestTime,
                        stats.hard?.bestTime,
                        stats.diabolical?.bestTime,
                        stats.extreme?.bestTime
                      ].filter((t): t is number => t !== null && t !== undefined);
                      if (times.length === 0) return '--:--';
                      return formatTime(Math.min(...times));
                    })()}
                  </p>
                </div>
              </button>

            </main>

            <footer data-layout="home-footer" className="text-center py-2 text-[10px] opacity-40 font-bold select-none">
              Classic Sudoku Engine • 离线纯净状态安全托管
            </footer>
          </motion.div>
        )}

        {/* ==================================================================== */}
        {/* 2. GAME PLAYING SCREEN (经典极简沉浸界面) */}
        {/* ==================================================================== */}
        {currentScreen === 'game' && (
          <motion.div
            key="game-screen"
            data-layout="game-screen"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.2 }}
            className="flex-1 min-h-0 w-full max-w-[700px] lg:max-w-[1440px] 2xl:max-w-[1600px] mx-auto px-3 sm:px-4 lg:px-5 py-3 sm:py-4 lg:py-3 flex flex-col lg:flex-row justify-center items-center gap-3 sm:gap-4 lg:gap-4 xl:gap-5"
          >
            {/* Left Vertical Bar (desktop, height = board) / Top Bar (mobile) */}
            <nav
              data-layout="game-nav-rail"
              aria-label="对局导航与存档"
              className={`w-full lg:w-[68px] xl:w-[76px] sudoku-rail-height lg:shrink-0 flex flex-wrap sm:flex-nowrap lg:flex-col justify-between items-center ${C.topBarBg} px-2 sm:px-4 lg:px-1.5 py-2 sm:py-3 lg:py-2.5 rounded-2xl shadow-sm border ${C.borderBase} transition-colors duration-300`}
            >
              
              {/* Back Arrow + Difficulty Star */}
              <div className="flex items-center gap-1 sm:gap-2 shrink-0 lg:order-1 lg:flex-col lg:gap-1.5">
                <button
                  type="button"
                  onClick={returnToHome}
                  className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-1.5 sm:p-2 lg:w-9 lg:h-9 xl:w-10 xl:h-10 rounded-lg sm:rounded-xl transition-all border ${C.iconBtn} flex items-center justify-center`}
                  title="返回主页 (自动保存)"
                  aria-label="返回主页（自动保存）"
                >
                  <ArrowLeft className="size-3.5 sm:size-4 xl:size-[18px] shrink-0" />
                </button>
                {/* 难度星标 */}
                <div 
                  className="p-1.5 sm:p-2 lg:w-9 lg:h-9 xl:w-10 xl:h-10 rounded-lg sm:rounded-xl border border-gray-500/15 bg-gray-500/10 flex items-center justify-center transition-all cursor-help"
                  title={`当前难度: ${isDailyChallenge ? '每日挑战' : getDifficultyLabel(difficulty)}`}
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    className={`w-3.5 h-3.5 sm:w-4 sm:h-4 xl:w-[18px] xl:h-[18px] shrink-0 filter drop-shadow-xs transition-colors duration-300 ${
                      difficulty === 'gentle' ? 'fill-emerald-500 stroke-emerald-600' :
                      difficulty === 'easy' ? 'fill-[#30D158] stroke-[#24a142]' :
                      difficulty === 'medium' ? 'fill-amber-500 stroke-amber-600' :
                      difficulty === 'hard' ? 'fill-orange-500 stroke-orange-600' :
                      difficulty === 'diabolical' ? 'fill-purple-500 stroke-purple-600' :
                      'fill-red-500 stroke-red-600'
                    }`}
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                  </svg>
                </div>
              </div>

              {/* Checkpoints Bar (middle vertical stack on lg left rail) */}
              <div className="order-3 sm:order-none lg:order-2 basis-full sm:basis-auto w-full sm:w-auto lg:w-full flex-1 lg:flex-none max-w-[390px] lg:max-w-none mx-0 sm:mx-2 lg:mx-0 mt-2 sm:mt-0 flex lg:flex-col justify-between items-center gap-1 sm:gap-2 lg:gap-2">
                {/* Desktop & Tablet Version: Three slots (row on sm..md, vertical capsules on lg+) */}
                <div className="hidden sm:flex lg:flex-col flex-1 lg:flex-none lg:w-full items-center gap-1.5 sm:gap-2 lg:gap-1.5">
                  {[1, 2, 3].map(slotId => {
                    const cp = checkpoints[slotId];
                    return (
                      <div 
                        key={slotId} 
                        className={`flex-1 lg:flex-none lg:w-full flex lg:flex-col items-center justify-between gap-1 lg:gap-1 p-1 lg:py-1.5 lg:px-1 rounded-xl border ${
                          cp 
                            ? (isDarkMode ? 'border-emerald-500/45 bg-emerald-500/10' : 'border-emerald-600/35 bg-emerald-500/10') 
                            : (isDarkMode ? 'border-zinc-700/70 bg-zinc-800/45' : 'border-[#C8C0B4] bg-[#EAE4D9]/75')
                        } ${cp ? 'opacity-100' : 'opacity-85 hover:opacity-100'} shadow-xs transition-all duration-200`}
                      >
                        {/* Slot number badge and state dot */}
                        <div className="flex items-center justify-center gap-0.5 pl-0.5 lg:pl-0 select-none">
                          <span className={`text-[10px] sm:text-xs xl:text-[13px] font-black ${isDarkMode ? 'text-[#30D158]' : 'text-[#3E5C49]'} leading-none`}>
                            {slotId}
                          </span>
                          {cp && (
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="已存储数据" />
                          )}
                        </div>
                        
                        <div className="flex lg:flex-col items-center gap-1.5 lg:gap-1">
                          {/* Save Trigger */}
                          <button
                            type="button"
                            onClick={() => saveToCheckpoint(slotId)} 
                            title={`保存盘面到档位 ${slotId}`}
                            aria-label={`保存盘面到档位 ${slotId}`}
                            className={`w-7 h-7 sm:w-8 sm:h-8 lg:w-8 lg:h-7 xl:w-9 xl:h-8 rounded-lg flex items-center justify-center transition-all border ${
                              cp 
                                ? (isDarkMode ? 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-400 border-sky-400/40' : 'bg-sky-600/15 hover:bg-sky-600/25 text-sky-700 border-sky-600/30')
                                : (isDarkMode ? 'bg-sky-500/10 hover:bg-sky-500/20 text-sky-400/90 hover:text-sky-300 border-sky-500/25' : 'bg-sky-600/10 hover:bg-sky-600/20 text-sky-700/80 hover:text-sky-800 border-sky-600/20')
                            } active:scale-95`}
                          >
                            <Save size={13} className="sm:size-[14px] xl:size-[15px]" />
                          </button>
                          
                          {/* Load Trigger */}
                          {cp ? (
                            <button
                              type="button"
                              onClick={() => loadFromCheckpoint(slotId)} 
                              title={`从档位 ${slotId} 读取并载入游戏`}
                              aria-label={`从档位 ${slotId} 读取并载入游戏`}
                              className={`w-7 h-7 sm:w-8 sm:h-8 lg:w-8 lg:h-7 xl:w-9 xl:h-8 rounded-lg flex items-center justify-center bg-emerald-500/15 hover:bg-emerald-500/25 ${isDarkMode ? 'text-[#30D158]' : 'text-[#3E5C49]'} active:scale-95 transition-all border border-emerald-500/35`}
                            >
                              <FolderOpen size={13} className="sm:size-[14px] xl:size-[15px]" />
                            </button>
                          ) : (
                            <div 
                              title="该档位目前为空"
                              aria-hidden="true"
                              className={`w-7 h-7 sm:w-8 sm:h-8 lg:w-8 lg:h-7 xl:w-9 xl:h-8 rounded-lg flex items-center justify-center border border-transparent select-none cursor-not-allowed ${isDarkMode ? 'bg-zinc-900/40 text-zinc-500/40' : 'bg-black/5 text-stone-400/60'}`}
                            >
                              <FolderOpen size={13} className="sm:size-[14px] xl:size-[15px]" />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Mobile Version: Single merged slot with lateral arrows to toggle/cycle */}
                <div className="flex sm:hidden flex-1 items-center justify-between gap-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMobileSlot(prev => prev === 1 ? 3 : prev - 1);
                    }}
                    className={`min-h-11 min-w-11 rounded-md flex items-center justify-center bg-gray-500/10 text-gray-400 border border-transparent hover:bg-gray-500/15 active:scale-90 transition-all`}
                    title="上一个存档位"
                    aria-label="上一个存档位"
                  >
                    <ChevronLeft size={12} className="opacity-80" />
                  </button>

                  {/* Active mobile slot status container */}
                  {(() => {
                    const slotId = activeMobileSlot;
                    const cp = checkpoints[slotId];
                    return (
                      <div 
                        className={`flex-1 flex items-center justify-between gap-0.5 p-0.5 rounded-lg bg-gray-500/10 border ${
                          cp 
                            ? (isDarkMode ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-emerald-500/30 bg-emerald-500/5') 
                            : (isDarkMode ? 'border-zinc-700/50' : 'border-slate-300/40')
                        } ${cp ? 'opacity-100' : 'opacity-80'} shadow-sm transition-all duration-300`}
                      >
                        {/* Slot index badge with small state indicator dot */}
                        <div className="flex items-center gap-0.5 pl-0.5 select-none text-[10px]">
                          <span className={`font-black ${isDarkMode ? 'text-[#30D158]/90' : 'text-[#4C8577]'} w-2.5 text-center`}>
                            {slotId}
                          </span>
                          {cp && (
                            <span className="w-1 h-1 rounded-full bg-emerald-500 animate-pulse" title="已存储数据" />
                          )}
                        </div>
                        
                        <div className="flex items-center gap-0.5">
                          {/* Save Trigger - Custom Action */}
                          <button
                            type="button"
                            onClick={() => saveToCheckpoint(slotId)} 
                            title={`保存盘面到档位 ${slotId}`}
                            aria-label={`保存盘面到档位 ${slotId}`}
                            className={`w-11 h-11 rounded-md flex items-center justify-center transition-all border ${
                              cp 
                                ? (isDarkMode ? 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-400 border-sky-400/40' : 'bg-sky-600/15 hover:bg-sky-600/25 text-sky-700 border-sky-600/30')
                                : (isDarkMode ? 'bg-sky-500/10 hover:bg-sky-500/20 text-sky-400/90 hover:text-sky-300 border-sky-500/25' : 'bg-sky-600/10 hover:bg-sky-600/20 text-sky-700/85 hover:text-sky-800 border-sky-600/20')
                            } active:scale-95`}
                          >
                            <Save size={13} />
                          </button>
                          
                          {/* Load Trigger - Custom Action */}
                          {cp ? (
                            <button
                              type="button"
                              onClick={() => loadFromCheckpoint(slotId)} 
                              title={`从档位 ${slotId} 读取并载入游戏`}
                              aria-label={`从档位 ${slotId} 读取并载入游戏`}
                              className={`w-11 h-11 rounded-md flex items-center justify-center bg-emerald-500/15 hover:bg-emerald-500/25 ${isDarkMode ? 'text-[#30D158]' : 'text-[#3E5C49]'} active:scale-95 transition-all border border-emerald-500/35`}
                            >
                              <FolderOpen size={13} />
                            </button>
                          ) : (
                            <div 
                              title="该档位目前为空"
                              aria-hidden="true"
                              className={`w-11 h-11 rounded-md flex items-center justify-center border border-transparent select-none cursor-not-allowed ${isDarkMode ? 'bg-zinc-900/40 text-zinc-500/45' : 'bg-black/5 text-stone-400/60'}`}
                            >
                              <FolderOpen size={13} />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => {
                      setActiveMobileSlot(prev => prev === 3 ? 1 : prev + 1);
                    }}
                    className={`min-h-11 min-w-11 rounded-md flex items-center justify-center bg-gray-500/10 text-gray-400 border border-transparent hover:bg-gray-500/15 active:scale-90 transition-all`}
                    title="下一个存档位"
                    aria-label="下一个存档位"
                  >
                    <ChevronRight size={12} className="opacity-80" />
                  </button>
                </div>

                {/* Clear all checkpoints button */}
                <button
                  type="button"
                  onClick={clearAllCheckpoints}
                  title="清除所有游戏存档"
                  aria-label="清除所有游戏存档"
                  className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-1 sm:p-2 lg:w-9 lg:h-9 xl:w-10 xl:h-10 rounded-md sm:rounded-xl transition-all border border-red-500/25 bg-red-500/10 hover:bg-red-500/20 text-red-500 flex items-center justify-center shadow-xs active:scale-95 shrink-0"
                >
                  <Trash2 className="size-3 sm:size-4 xl:size-[18px] shrink-0" />
                </button>
              </div>

              {/* Audio, Timer & Pause Module (bottom of lg left rail, all upright) */}
              <div className="flex items-center gap-1 sm:gap-2 shrink-0 relative lg:order-3 lg:flex-col lg:items-center lg:gap-1.5 lg:w-full">
                {/* Rules & Audio Settings */}
                <button
                  type="button"
                  onClick={() => setIsSoundSettingsOpen(true)}
                  className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-1.5 sm:p-2 lg:w-9 lg:h-9 xl:w-10 xl:h-10 rounded-lg sm:rounded-xl transition-all border ${C.iconBtn} flex items-center justify-center`}
                  title="音效与音量设置"
                  aria-label="音效与音量设置"
                >
                  <Volume2 className="size-3.5 sm:size-4 xl:size-[18px] shrink-0" />
                </button>

                <Timer
                  key={`${sessionId}-${timerResetKey}-${initialTimerSeconds}`}
                  initialSeconds={initialTimerSeconds}
                  isRunning={currentScreen === 'game' && !isWon}
                  isPaused={isPaused}
                  onTick={handleTimerTick}
                  formatTime={formatTime}
                  className="lg:w-full lg:justify-center lg:px-1 lg:py-1.5"
                  pillBgClass={C.timePillBg}
                  pillTextClass={C.timePillText}
                  pillDotClass={C.timePillDot}
                />

                <button
                  type="button"
                  onClick={() => setIsPaused(prev => !prev)}
                  disabled={isWon || isReplaying}
                  aria-pressed={isPaused}
                  aria-label={isPaused ? '继续游戏' : '暂停游戏'}
                  className={`min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 p-1.5 sm:p-2 lg:w-9 lg:h-9 xl:w-10 xl:h-10 rounded-lg sm:rounded-xl transition-all border ${
                    isWon || isReplaying
                      ? `${C.iconBtn} opacity-40 cursor-not-allowed`
                      : isPaused
                      ? 'bg-amber-500 border-amber-600 text-white animate-bounce'
                      : C.iconBtn
                  } flex items-center justify-center`}
                  title={isPaused ? '继续游戏' : '暂停游戏'}
                >
                  <Pause className="size-3.5 sm:size-4 xl:size-[18px] shrink-0" />
                </button>
              </div>

            </nav>

            {/* Center Stage: Adaptive Square Sudoku Board */}
            <div
              id="sudoku-board-card-wrapper"
              data-layout="board-frame"
              className="sudoku-board-stage relative w-full aspect-square lg:shrink-0 rounded-2xl overflow-hidden shadow-xl select-none"
            >
              
              {/* Blur Overlay panel when game is paused */}
              <AnimatePresence>
                {isPaused && (
                  <motion.div
                    data-layout="pause-overlay"
                    role="dialog"
                    aria-modal="true"
                    aria-label="游戏已暂停"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="absolute inset-0 z-40 bg-black/80 backdrop-blur-xl flex flex-col items-center justify-center p-5 text-center select-none overflow-y-auto scrollbar-none"
                  >
                    <div data-layout="pause-panel" className="flex w-full flex-col items-center">
                      <div className="w-12 h-12 rounded-full bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-amber-500 text-xl mb-3 animate-pulse">
                        ⏸️
                      </div>
                      <h3 className="text-lg font-black text-white tracking-wide">游戏已暂停</h3>
                      <p className="text-[11px] text-slate-300 mt-1 max-w-[240px] leading-relaxed">
                        棋盘已隐藏以防窥探，计时已成功停止
                      </p>

                      <div className="mt-5 flex flex-col gap-2 w-full max-w-[220px]">
                        {confirmResetOpen ? (
                          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-center space-y-2">
                            <p className="text-[10px] font-bold text-amber-500 leading-tight">确定要清空全部填入的数据并重新计时吗？</p>
                            <div className="flex gap-2 justify-center">
                              <button
                                onClick={() => {
                                  handleResetBoard();
                                  setConfirmResetOpen(false);
                                  setIsPaused(false);
                                }}
                                className="px-3 py-1.5 rounded-lg text-[10px] font-bold bg-amber-500 hover:bg-amber-600 text-white active:scale-95 transition-all"
                              >
                                确定
                              </button>
                              <button
                                onClick={() => setConfirmResetOpen(false)}
                                className="px-3 py-1.5 rounded-lg text-[10px] font-bold bg-zinc-800 text-zinc-300 hover:bg-zinc-700 active:scale-95 transition-all"
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <button
                              onClick={() => setIsPaused(false)}
                              className={`py-2 rounded-xl font-bold text-xs shadow-md transition-all ${isDarkMode ? 'bg-[#30D158] text-[#1C1C1E] active:scale-95 hover:bg-[#30D158]/90' : 'bg-[#4C8577] text-white active:scale-95 hover:bg-[#4C8577]/90'}`}
                            >
                              继续解答
                            </button>
                            
                            <button
                              onClick={() => setConfirmResetOpen(true)}
                              className="py-2 rounded-xl font-bold text-xs bg-gray-500/20 border border-gray-500/30 text-white hover:bg-gray-500/30 active:scale-95 transition-all"
                            >
                              全新开始 (重置)
                            </button>

                            <button
                              onClick={returnToHome}
                              className="py-2 rounded-xl font-bold text-xs bg-slate-800 border border-slate-700 text-slate-300 hover:bg-slate-700 active:scale-95 transition-all"
                            >
                              返回主页
                            </button>
                          </>
                        )}
                      </div>

                      {/* 数独标准规则提示 */}
                      <div className="mt-3.5 p-3 rounded-2xl bg-white/5 border border-white/10 text-left text-xs max-w-[240px] w-full space-y-1 shadow-inner">
                        <p className="font-black text-[10px] text-amber-400 uppercase tracking-wider flex items-center gap-1">
                          <span>✍️</span>
                          <span>数独标准规则</span>
                        </p>
                        <ul className="list-disc list-inside space-y-0.5 text-[10px] text-slate-300 leading-relaxed">
                          <li>每一<strong className={isDarkMode ? 'text-[#30D158]' : 'text-emerald-400'}>行</strong>包含 1~9，不能重复</li>
                          <li>每一<strong className={isDarkMode ? 'text-[#30D158]' : 'text-emerald-400'}>列</strong>包含 1~9，不能重复</li>
                          <li>每个<strong className={isDarkMode ? 'text-[#30D158]' : 'text-emerald-400'}>宫 (3x3)</strong>包含 1~9，不能重复</li>
                        </ul>
                      </div>
                    </div>

                    {/* Checkpoints and slots removed, moved to header */}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* 核心数独网格 */}
              <div 
                id="sudoku-board-card"
                role="grid"
                aria-label="数独棋盘"
                inert={isPaused ? true : undefined}
                className={`w-full h-full ${C.boardBg} p-1 sm:p-[6px] grid grid-cols-3 grid-rows-3 gap-[2px] transition-colors duration-300 relative`}
              >
                {/* 金色流动呼吸特效 */}
                <AnimatePresence>
                  {showStrokeOfGenius && climaxCellIdx !== null && (() => {
                    const climaxRow = Math.floor(climaxCellIdx / 9);
                    const climaxCol = climaxCellIdx % 9;
                    const climaxBoxRow = Math.floor(climaxRow / 3);
                    const climaxBoxCol = Math.floor(climaxCol / 3);

                    return (
                      <>
                        {/* 方案一：默认妙手生花 (Stroke of Genius) */}
                        {victoryStyle === 'genius' && (
                          <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden rounded-xl">
                            {/* Wave 1: Core Cross-beams */}
                            {/* Horizontal Cross-beam */}
                            <motion.div
                              className="absolute left-0 right-0 h-[4px] bg-gradient-to-r from-transparent via-amber-400 to-transparent pointer-events-none z-35 mix-blend-plus-lighter"
                              style={{
                                top: `${(climaxRow + 0.5) * (100 / 9)}%`,
                                transform: 'translateY(-50%)',
                                boxShadow: '0 0 25px #fbbf24, 0 0 8px #ffffff'
                              }}
                              initial={{ scaleX: 0, opacity: 0 }}
                              animate={{
                                scaleX: [0, 1.2, 1],
                                opacity: [0, 1, 1, 0]
                              }}
                              transition={{
                                duration: 0.8,
                                times: [0, 0.25, 0.75, 1],
                                ease: "circOut"
                              }}
                            />
                            {/* Vertical Cross-beam */}
                            <motion.div
                              className="absolute top-0 bottom-0 w-[4px] bg-gradient-to-b from-transparent via-amber-400 to-transparent pointer-events-none z-35 mix-blend-plus-lighter"
                              style={{
                                left: `${(climaxCol + 0.5) * (100 / 9)}%`,
                                transform: 'translateX(-50%)',
                                boxShadow: '0 0 25px #fbbf24, 0 0 8px #ffffff'
                              }}
                              initial={{ scaleY: 0, opacity: 0 }}
                              animate={{
                                scaleY: [0, 1.2, 1],
                                opacity: [0, 1, 1, 0]
                              }}
                              transition={{
                                duration: 0.8,
                                times: [0, 0.25, 0.75, 1],
                                ease: "circOut"
                              }}
                            />

                            {/* Refraction currents on horizontal grid lines */}
                            {Array.from({ length: 8 }).map((_, lineIdx) => {
                              const lineY = ((lineIdx + 1) / 9) * 100;
                              const distRow = Math.abs((lineIdx + 1) - (climaxRow + 0.5));
                              const delay = 0.08 + distRow * 0.035;
                              const transformOrigin = `${(climaxCol + 0.5) * (100 / 9)}% 50%`;
                              return (
                                <motion.div
                                  key={`circuit-refract-h-${lineIdx}`}
                                  className="absolute left-0 right-0 h-[1.5px] bg-gradient-to-r from-amber-600/30 via-amber-400 to-amber-600/30 pointer-events-none z-30 mix-blend-plus-lighter"
                                  style={{ 
                                    top: `${lineY}%`, 
                                    transformOrigin,
                                    boxShadow: '0 0 10px rgba(245, 158, 11, 0.7)'
                                  }}
                                  initial={{ scaleX: 0, opacity: 0 }}
                                  animate={{
                                    scaleX: [0, 1, 1],
                                    opacity: [0, 1, 0]
                                  }}
                                  transition={{
                                    duration: 0.35,
                                    delay,
                                    ease: "easeOut"
                                  }}
                                />
                              );
                            })}

                            {/* Refraction currents on vertical grid lines */}
                            {Array.from({ length: 8 }).map((_, lineIdx) => {
                              const lineX = ((lineIdx + 1) / 9) * 100;
                              const distCol = Math.abs((lineIdx + 1) - (climaxCol + 0.5));
                              const delay = 0.08 + distCol * 0.035;
                              const transformOrigin = `50% ${(climaxRow + 0.5) * (100 / 9)}%`;
                              return (
                                <motion.div
                                  key={`circuit-refract-v-${lineIdx}`}
                                  className="absolute top-0 bottom-0 w-[1.5px] bg-gradient-to-b from-amber-600/30 via-amber-400 to-amber-600/30 pointer-events-none z-30 mix-blend-plus-lighter"
                                  style={{ 
                                    left: `${lineX}%`, 
                                    transformOrigin,
                                    boxShadow: '0 0 10px rgba(245, 158, 11, 0.7)'
                                  }}
                                  initial={{ scaleY: 0, opacity: 0 }}
                                  animate={{
                                    scaleY: [0, 1, 1],
                                    opacity: [0, 1, 0]
                                  }}
                                  transition={{
                                    duration: 0.35,
                                    delay,
                                    ease: "easeOut"
                                  }}
                                />
                              );
                            })}
                          </div>
                        )}

                        {/* 方案二：金缮工艺风 (The Kintsugi Flow) */}
                        {victoryStyle === 'kintsugi' && (
                          <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden rounded-xl">
                            <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                              {/* Liquid Gold Path surrounding Climax Cell */}
                              <motion.path
                                d={`M ${climaxCol * 11.11} ${climaxRow * 11.11} h 11.11 v 11.11 h -11.11 z`}
                                fill="none"
                                stroke="#fbbf24"
                                strokeWidth="1.2"
                                strokeLinecap="round"
                                filter="drop-shadow(0 0 4px #f59e0b) drop-shadow(0 0 1px #fff)"
                                initial={{ pathLength: 0, opacity: 0 }}
                                animate={{ pathLength: [0, 1, 1], opacity: [0, 1, 0.4] }}
                                transition={{ duration: 0.6, ease: "easeInOut" }}
                              />
                              
                              {/* Liquid Gold Paths filling the 3x3 Box boundaries first */}
                              <motion.path
                                d={`M ${climaxBoxCol * 33.33} ${climaxBoxRow * 33.33} h 33.33 v 33.33 h -33.33 z`}
                                fill="none"
                                stroke="#fbbf24"
                                strokeWidth="2.0"
                                strokeLinecap="round"
                                filter="drop-shadow(0 0 6px #f59e0b) drop-shadow(0 0 1.5px #fff)"
                                initial={{ pathLength: 0, opacity: 0 }}
                                animate={{ pathLength: [0, 0, 1, 1], opacity: [0, 0, 1, 0.6] }}
                                transition={{ duration: 1.0, times: [0, 0.25, 0.85, 1], ease: "easeInOut" }}
                              />

                              {/* Liquid Overflow into remaining horizontal divides */}
                              <motion.path
                                d={`M 0 33.33 H 100 M 0 66.66 H 100`}
                                fill="none"
                                stroke="#f59e0b"
                                strokeWidth="1.8"
                                filter="drop-shadow(0 0 8px #d97706) drop-shadow(0 0 1px #fff)"
                                initial={{ pathLength: 0, opacity: 0 }}
                                animate={{ pathLength: [0, 0, 1], opacity: [0, 0, 0.7] }}
                                transition={{ duration: 1.2, delay: 0.3, ease: "easeOut" }}
                              />

                              {/* Liquid Overflow into remaining vertical divides */}
                              <motion.path
                                d={`M 33.33 0 V 100 M 66.66 0 V 100`}
                                fill="none"
                                stroke="#f59e0b"
                                strokeWidth="1.8"
                                filter="drop-shadow(0 0 8px #d97706) drop-shadow(0 0 1px #fff)"
                                initial={{ pathLength: 0, opacity: 0 }}
                                animate={{ pathLength: [0, 0, 1], opacity: [0, 0, 0.7] }}
                                transition={{ duration: 1.2, delay: 0.32, ease: "easeOut" }}
                              />

                              {/* Tiny detail grids flow */}
                              {Array.from({ length: 8 }).map((_, li) => {
                                const pos = (li + 1) * 11.11;
                                if (li === 2 || li === 5) return null; // skip thick lines
                                return (
                                  <g key={li}>
                                    {/* Horizontal subtle line */}
                                    <motion.path
                                      d={`M 0 ${pos} H 100`}
                                      fill="none"
                                      stroke="#b45309"
                                      strokeWidth="0.8"
                                      opacity="0.3"
                                      initial={{ pathLength: 0 }}
                                      animate={{ pathLength: 1 }}
                                      transition={{ duration: 0.8, delay: 0.5 + li * 0.04 }}
                                    />
                                    {/* Vertical subtle line */}
                                    <motion.path
                                      d={`M ${pos} 0 V 100`}
                                      fill="none"
                                      stroke="#b45309"
                                      strokeWidth="0.8"
                                      opacity="0.3"
                                      initial={{ pathLength: 0 }}
                                      animate={{ pathLength: 1 }}
                                      transition={{ duration: 0.8, delay: 0.5 + li * 0.04 }}
                                    />
                                  </g>
                                );
                              })}
                            </svg>
                          </div>
                        )}

                        {/* 方案三：逻辑链式反应 (The Sudoku Chain-Reaction) */}
                        {victoryStyle === 'chain' && (
                          <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden rounded-xl">
                            {/* Row Highlight Panel */}
                            <motion.div
                              className="absolute left-0 right-0 bg-amber-500/10 border-y-2 border-amber-400 pointer-events-none mix-blend-plus-lighter shadow-[0_0_15px_rgba(251,191,36,0.2)]"
                              style={{
                                top: `${climaxRow * 11.111}%`,
                                height: '11.111%'
                              }}
                              initial={{ scaleX: 0, opacity: 0 }}
                              animate={{
                                scaleX: [0, 1, 1],
                                opacity: [0, 1, 1, 0]
                              }}
                              transition={{ duration: 1.1, times: [0, 0.25, 0.75, 1], ease: "circOut" }}
                            >
                              {/* Laser Sweep line */}
                              <motion.div
                                className="absolute top-0 bottom-0 w-[40px] bg-gradient-to-r from-transparent via-white/80 to-transparent"
                                initial={{ left: '-10%' }}
                                animate={{ left: '110%' }}
                                transition={{ duration: 0.9, ease: "easeInOut" }}
                              />
                            </motion.div>

                            {/* Column Highlight Panel */}
                            <motion.div
                              className="absolute top-0 bottom-0 bg-amber-500/10 border-x-2 border-amber-400 pointer-events-none mix-blend-plus-lighter shadow-[0_0_15px_rgba(251,191,36,0.2)]"
                              style={{
                                left: `${climaxCol * 11.111}%`,
                                width: '11.111%'
                              }}
                              initial={{ scaleY: 0, opacity: 0 }}
                              animate={{
                                scaleY: [0, 1, 1],
                                opacity: [0, 1, 1, 0]
                              }}
                              transition={{ duration: 1.1, times: [0, 0.25, 0.75, 1], ease: "circOut" }}
                            >
                              {/* Laser Sweep line */}
                              <motion.div
                                className="absolute left-0 right-0 h-[40px] bg-gradient-to-b from-transparent via-white/80 to-transparent"
                                initial={{ top: '-10%' }}
                                animate={{ top: '110%' }}
                                transition={{ duration: 0.9, ease: "easeInOut" }}
                              />
                            </motion.div>

                            {/* 3x3 Block Highlight Box */}
                            <motion.div
                              className="absolute bg-amber-500/15 border-4 border-amber-400 pointer-events-none mix-blend-plus-lighter shadow-[0_0_25px_rgba(251,191,36,0.3)] rounded-md"
                              style={{
                                left: `${climaxBoxCol * 33.333}%`,
                                width: '33.333%',
                                top: `${climaxBoxRow * 33.333}%`,
                                height: '33.333%'
                              }}
                              initial={{ scale: 0.82, opacity: 0 }}
                              animate={{
                                scale: [0.82, 1.04, 1, 1],
                                opacity: [0, 1, 1, 0]
                              }}
                              transition={{ duration: 1.2, times: [0, 0.2, 0.8, 1], ease: "backOut" }}
                            >
                              {/* Radial wave */}
                              <motion.div
                                className="absolute inset-2 border-2 border-white rounded-md opacity-70"
                                initial={{ scale: 0.5, opacity: 0 }}
                                animate={{ scale: [0.5, 1.2], opacity: [0, 0.8, 0] }}
                                transition={{ duration: 0.8, delay: 0.1, ease: "easeOut" }}
                              />
                            </motion.div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </AnimatePresence>



                {(() => {
                  const activeBoardForCells = isReplaying 
                    ? replayBoard 
                    : (isWon && reviewStepIndex !== -1 ? reviewBoard : board);
                  const activeSelectedCell = (selectedIndex >= 0 && activeBoardForCells[selectedIndex]) 
                    ? activeBoardForCells[selectedIndex] 
                    : null;

                  return BOX_CELL_INDICES.map((cellIndices, boxIdx) => {
                    return (
                      <div key={boxIdx} className={`grid grid-cols-3 grid-rows-3 gap-[1px] ${C.subGridBg} rounded-lg overflow-hidden`}>
                        {cellIndices.map((idx) => {
                          const cell = activeBoardForCells[idx];
                          if (!cell) return null;
                          const isSelected = selectedIndex === idx;
                          let highlightClass = C.cellNormal;

                          if (cell.isGiven) {
                            highlightClass = C.cellGiven;
                          }

                          if (isSelected) {
                            highlightClass = C.cellSelected;
                          } else {
                            const isSameAsSelectedNum = selectedNumber !== null && cell.val !== 0 && cell.val === selectedNumber;
                            const isSameAsSelectedCellVal = selectedNumber === null && activeSelectedCell && activeSelectedCell.val !== 0 && cell.val === activeSelectedCell.val;

                            if (isSameAsSelectedNum || isSameAsSelectedCellVal) {
                              highlightClass = C.cellSameNum;
                            } else if (activeSelectedCell) {
                              const isPeer = cell.row === activeSelectedCell.row || cell.col === activeSelectedCell.col || cell.box === activeSelectedCell.box;
                              if (isPeer) {
                                highlightClass = C.cellPeer;
                              }
                            }
                          }

                        // 提示卡片视觉高亮效果覆盖（聚光灯效果：目标格高光呼吸，其余格变暗）
                        const isHintTarget = Boolean(activeHint && activeHint.cellIndex === idx);
                        const isHintHighlighted = Boolean(activeHint && activeHint.highlightedIndexes && activeHint.highlightedIndexes.includes(idx));
                        const isHintDimmed = Boolean(activeHint && !isHintTarget && !isHintHighlighted);

                        if (isHintTarget) {
                          if (activeHint?.type === 'error') {
                            highlightClass = "bg-rose-100 dark:bg-rose-950/70 ring-2 ring-rose-600 text-rose-600 rounded-[8px] shadow-[0_0_14px_rgba(225,29,72,0.45)]";
                          } else {
                            highlightClass = "bg-sky-100 dark:bg-sky-950/60 ring-2 ring-sky-500 rounded-[8px] shadow-[0_0_14px_rgba(14,165,233,0.45)]";
                          }
                        } else if (isHintHighlighted) {
                          if (activeHint?.type === 'error') {
                            highlightClass = "bg-rose-100/50 dark:bg-rose-900/25 ring-1 ring-rose-500/80 rounded-[8px]";
                          } else {
                            highlightClass = "bg-amber-100/50 dark:bg-amber-950/25 ring-1 ring-amber-400/60 rounded-[8px]";
                          }
                        }

                        const isClimaxStroke = climaxCellIdx === idx;
                        if (isClimaxStroke) {
                          highlightClass = "stroke-of-genius relative z-[5] rounded-[8px] overflow-visible";
                        }

                        const isVanished = vanishedCellIndexes.has(idx);
                        const isLanded = landedCellIndexes.has(idx);
                        const isRewindingVanish = isRewinding && !cell.isGiven;

                        const targetRow = climaxCellIdx !== null ? Math.floor(climaxCellIdx / 9) : 0;
                        const targetCol = climaxCellIdx !== null ? climaxCellIdx % 9 : 0;
                        const manhattanDist = climaxCellIdx !== null ? Math.abs(cell.row - targetRow) + Math.abs(cell.col - targetCol) : 0;

                        // 确定单元格的内部容器样式及其阴影/边框高亮
                        const isPeerCell = activeSelectedCell && (cell.row === activeSelectedCell.row || cell.col === activeSelectedCell.col || cell.box === activeSelectedCell.box) && idx !== selectedIndex;
                        
                        let innerClass = "";
                        if (cell.val !== 0 && cell.hasConflict) {
                          innerClass = C.cellInnerConflict;
                        } else if (isSelected) {
                          innerClass = isDarkMode
                            ? 'bg-[#3E3E42] border-[#55555A] shadow-[0_2px_8px_rgba(0,0,0,0.4)]'
                            : 'bg-[#D2C7B5] border-[#BCB09E] shadow-[0_2px_8px_rgba(72,66,59,0.08)]';
                        } else if (cell.val === 0) {
                          // 空格颜色略微加深
                          if (isPeerCell) {
                            innerClass = isDarkMode
                              ? 'bg-[#252527] border-[#39393C]/80 shadow-[0_2px_4px_rgba(0,0,0,0.25)]'
                              : 'bg-[#DFD7C7] border-[#C3B8A5] shadow-[0_2px_4px_rgba(72,66,59,0.04)]';
                          } else {
                            innerClass = isDarkMode
                              ? 'bg-[#1E1E20] border-[#2D2D2F]/80 shadow-[0_1px_3px_rgba(0,0,0,0.15)]'
                              : 'bg-[#D7CEBE] border-[#C2B7A5] shadow-[0_1px_3px_rgba(72,66,59,0.03)]';
                          }
                        } else {
                          // 已填入数字的单元格
                          if (isPeerCell) {
                            innerClass = isDarkMode 
                              ? 'bg-[#313134] border-[#444447]/70 shadow-[0_2px_4px_rgba(0,0,0,0.25)]' 
                              : 'bg-[#ECE5D9] border-[#D3C9BA] shadow-[0_2px_4px_rgba(72,66,59,0.04)]';
                          } else {
                            innerClass = C.cellInnerNormal;
                          }
                        }

                        if (cell.isGoldenResidue) {
                          innerClass += " golden-residue";
                        }

                        const isSameAsSelectedVal = cell.val !== 0 && !cell.isGoldenResidue && (
                          (selectedNumber !== null && cell.val === selectedNumber) || 
                          (activeSelectedCell && activeSelectedCell.val !== 0 && cell.val === activeSelectedCell.val)
                        );

                        const isOnboardingTarget = (onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') && idx === 0 && !onboarding.practiceFinished && selectedNumber === 1;

                        const isPeerForChain = climaxCellIdx !== null && (
                          cell.row === targetRow || cell.col === targetCol || cell.box === Math.floor(targetRow / 3) * 3 + Math.floor(targetCol / 3)
                        );

                        const isSweepCell = Boolean(completedSweep && completedSweep.cells.has(idx));
                        const sweepDist = completedSweep
                          ? Math.abs(cell.row - Math.floor(completedSweep.centerIdx / 9)) + Math.abs(cell.col - (completedSweep.centerIdx % 9))
                          : 0;

                        return (
                          <CellComponent
                            key={idx}
                            idx={idx}
                            cell={cell}
                            isSelected={isSelected}
                            highlightClass={highlightClass}
                            innerClass={innerClass}
                            isSameAsSelectedVal={Boolean(isSameAsSelectedVal)}
                            themeStyles={cellThemeStyles}
                            tabIndex={selectedIndex === -1 ? (idx === 0 ? 0 : -1) : (isSelected ? 0 : -1)}
                            onClick={onCellClickStable}
                            onKeyDown={onCellKeyDownStable}
                            isShaking={shakingCellIdx === idx}
                            isConflictSource={conflictSourceIndexes.has(idx)}
                            isSweepPulse={isSweepCell}
                            sweepDelay={sweepDist * 0.03}
                            isOnboardingTarget={isOnboardingTarget}
                            isHintTarget={isHintTarget}
                            isHintDimmed={isHintDimmed}
                            showStrokeOfGenius={showStrokeOfGenius && climaxCellIdx !== null}
                            victoryStyle={victoryStyle}
                            manhattanDist={manhattanDist}
                            isPeer={Boolean(isPeerForChain)}
                            targetRow={targetRow}
                            targetCol={targetCol}
                            isLanded={isLanded}
                            isVanished={isVanished}
                            isRewindingVanish={isRewindingVanish}
                          />
                        );
                      })}
                    </div>
                  );
                });
              })()}
              </div>
            </div>

            {/* Right Control Strips (desktop: exact board height [5 Actions | 1-9 Stack]) / Bottom Controls (mobile) */}
            <section
              data-layout="game-control-panel"
              aria-label="对局操作与数字面板"
              className="w-full lg:w-auto lg:shrink-0 flex flex-col lg:flex-row lg:items-center gap-2 sm:gap-3 lg:gap-3 xl:gap-4 transition-colors duration-300"
            >
            {isWon && !showVictoryModal && !isReplaying ? (() => {
              const moves = orderedMoves;
              const totalSteps = moves.length;
              const currentDisplayStep = reviewStepIndex === -1 ? totalSteps : reviewStepIndex;
              const currentMove = currentDisplayStep > 0 ? moves[currentDisplayStep - 1] : null;

              // Find the top 3 moves with the highest duration (excluding givens)
              const indexedMoves = moves.map((move, idx) => ({
                stepIndex: idx + 1,
                timeSpent: move.timeSpent,
                row: move.row,
                col: move.col,
                val: move.number
              }));

              const topThree = [...indexedMoves]
                .sort((a, b) => b.timeSpent - a.timeSpent)
                .slice(0, 3);
              
              const isCurrentDifficult = topThree.some(item => item.stepIndex === currentDisplayStep);
              const difficultyRank = isCurrentDifficult 
                ? topThree.findIndex(item => item.stepIndex === currentDisplayStep) + 1 
                : 0;

              return (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  className={`w-full max-w-[700px] lg:w-[272px] xl:w-[300px] ${C.topBarBg} rounded-2xl p-3.5 border ${C.borderBase} shadow-lg flex flex-col gap-2.5 lg:gap-3 mt-1 lg:mt-0 z-20 relative select-none`}
                >
                  {/* 极简步骤信息栏 */}
                  <div className="flex items-center justify-between text-left px-1 min-h-6 gap-2">
                    <div className="flex items-center gap-1.5 overflow-hidden">
                      <Eye size={14} className="text-amber-500 shrink-0" />
                      <span className={`text-xs font-bold ${C.title} truncate whitespace-nowrap`}>
                        {currentDisplayStep === 0 ? (
                          '复盘推理: 初始盘面'
                        ) : currentMove && currentMove.action === 'answer_assistance' ? (
                          `复盘第 ${currentDisplayStep}/${totalSteps} 步 [⚠️ 答案辅助] (行${currentMove.row + 1}列${currentMove.col + 1} ➔ 【${currentMove.number}】)`
                        ) : (
                          `复盘第 ${currentDisplayStep}/${totalSteps} 步 ${currentMove ? `(行${currentMove.row + 1}列${currentMove.col + 1} ➔ 【${currentMove.number}】)` : ''}`
                        )}
                      </span>
                    </div>
                    
                    <div className="flex items-center gap-2 shrink-0 h-5">
                      {isCurrentDifficult ? (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-black rounded-md bg-rose-500/10 border border-rose-500/25 text-rose-500 animate-pulse select-none">
                          🔥 难点突破 #{difficultyRank}
                        </span>
                      ) : (
                        <span className="text-[10px] opacity-40 font-mono hidden sm:inline lg:hidden select-none">
                          Classic Masters Review
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 进度条刻度滑块 */}
                  <div className="flex items-center gap-2 w-full px-1 h-6">
                    <span className="text-[9px] font-bold opacity-45 font-mono select-none">0</span>
                    
                    <div className="relative flex-1 flex items-center h-5">
                      <input
                        type="range"
                        aria-label="复盘步骤进度"
                        min="0"
                        max={totalSteps}
                        value={currentDisplayStep}
                        onChange={(e) => {
                          setIsReviewPlaying(false);
                          setReviewStepIndex(Number(e.target.value));
                        }}
                        className="w-full h-1.5 rounded-lg appearance-none cursor-pointer accent-amber-500 bg-gray-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 z-10 m-0 p-0 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-amber-500 [&::-webkit-slider-thumb]:appearance-none [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-amber-500 [&::-moz-range-thumb]:border-0"
                        style={{
                          background: `linear-gradient(to right, #f59e0b 0%, #f59e0b ${
                            (currentDisplayStep / Math.max(1, totalSteps)) * 100
                          }%, rgba(156, 163, 175, 0.15) ${
                            (currentDisplayStep / Math.max(1, totalSteps)) * 100
                          }%, rgba(156, 163, 175, 0.15) 100%)`
                        }}
                      />

                      {/* 标注花费时间最多的三个关键点 */}
                      {totalSteps > 0 && topThree.map((item, idx) => {
                        const percent = (item.stepIndex / totalSteps) * 100;
                        const seconds = (item.timeSpent / 1000).toFixed(1);
                        const isPastOrCurrent = currentDisplayStep >= item.stepIndex;

                        return (
                          <div
                            key={item.stepIndex}
                            className="absolute group"
                            style={{
                              left: `calc(6px + ${percent} * (100% - 12px) / 100)`,
                              top: '50%',
                              transform: 'translate(-50%, -50%)',
                              zIndex: 15
                            }}
                          >
                            {/* 关键时间点脉冲指示圈 */}
                            <button
                              type="button"
                              aria-label={`跳至第 ${item.stepIndex} 步（思考最久 #${idx + 1}，用时 ${seconds} 秒）`}
                              onClick={() => {
                                setIsReviewPlaying(false);
                                setReviewStepIndex(item.stepIndex);
                              }}
                              className="flex h-6 w-6 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                            >
                              <span
                                className={`block w-2.5 h-2.5 rounded-full border cursor-pointer group-hover:scale-125 active:scale-95 transition-all duration-150 ${
                                  isPastOrCurrent
                                    ? 'bg-rose-500 border-white dark:border-slate-900 shadow-[0_0_6px_rgba(239,68,68,0.85)]'
                                    : 'bg-rose-400/50 border-rose-300'
                                }`}
                              />
                            </button>
                            
                            {/* 悬停微型气泡提示 */}
                            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 scale-0 group-hover:scale-100 opacity-0 group-hover:opacity-100 transition-all duration-150 origin-bottom bg-slate-900/95 dark:bg-slate-950/95 text-white text-[10px] px-1.5 py-0.5 rounded-md font-sans font-bold whitespace-nowrap shadow-md pointer-events-none border border-rose-500/30 flex items-center gap-1 z-30">
                              <span className="text-[10px] px-1 py-0.5 bg-rose-500/20 rounded text-rose-300">思考最久 #{idx + 1}</span>
                              <span>第{item.stepIndex}步 ({seconds}秒)</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <span className="text-[10px] font-bold opacity-60 font-mono">{totalSteps}</span>
                  </div>

                  {/* 控制栏：推导控制器 + 操作按键 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    {/* 极简播放组 */}
                    <div className="flex items-center gap-1 bg-gray-500/5 dark:bg-black/15 p-0.5 rounded-lg border border-gray-500/5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setIsReviewPlaying(false);
                          setReviewStepIndex(0);
                        }}
                        disabled={currentDisplayStep === 0}
                        title="第一步"
                        aria-label="跳至第一步"
                        className="min-h-9 min-w-9 flex items-center justify-center rounded-md font-bold text-slate-400 hover:text-amber-500 hover:bg-gray-500/5 active:scale-90 transition-all disabled:opacity-25 disabled:pointer-events-none"
                      >
                        <SkipBack size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsReviewPlaying(false);
                          setReviewStepIndex(prev => {
                            const current = prev === -1 ? totalSteps : prev;
                            return Math.max(0, current - 1);
                          });
                        }}
                        disabled={currentDisplayStep === 0}
                        title="上一步"
                        aria-label="上一步"
                        className="min-h-9 min-w-9 flex items-center justify-center rounded-md font-bold text-slate-400 hover:text-amber-500 hover:bg-gray-500/5 active:scale-90 transition-all disabled:opacity-25 disabled:pointer-events-none"
                      >
                        <ChevronLeft size={13} />
                      </button>
                      
                      <button
                        type="button"
                        onClick={() => {
                          if (!isReviewPlaying && currentDisplayStep >= totalSteps) {
                            setReviewStepIndex(0);
                          }
                          setIsReviewPlaying(!isReviewPlaying);
                        }}
                        title={isReviewPlaying ? '暂停复盘' : '自动播放复盘'}
                        aria-label={isReviewPlaying ? '暂停复盘' : '自动播放复盘'}
                        aria-pressed={isReviewPlaying}
                        className={`min-h-9 min-w-9 rounded-md font-extrabold transition-all active:scale-95 flex items-center justify-center ${
                          isReviewPlaying 
                            ? 'bg-emerald-500 text-white hover:bg-emerald-600' 
                            : 'bg-amber-500 text-white hover:bg-amber-600'
                        }`}
                      >
                        {isReviewPlaying ? <Pause size={13} /> : <Play size={13} />}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsReviewPlaying(false);
                          setReviewStepIndex(prev => {
                            const current = prev === -1 ? totalSteps : prev;
                            return Math.min(totalSteps, current + 1);
                          });
                        }}
                        disabled={currentDisplayStep === totalSteps}
                        title="下一步"
                        aria-label="下一步"
                        className="min-h-9 min-w-9 flex items-center justify-center rounded-md font-bold text-slate-400 hover:text-amber-500 hover:bg-gray-500/5 active:scale-90 transition-all disabled:opacity-25 disabled:pointer-events-none"
                      >
                        <ChevronRight size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsReviewPlaying(false);
                          setReviewStepIndex(totalSteps);
                        }}
                        disabled={currentDisplayStep === totalSteps}
                        title="最后一步"
                        aria-label="跳至最后一步"
                        className="min-h-9 min-w-9 flex items-center justify-center rounded-md font-bold text-slate-400 hover:text-amber-500 hover:bg-gray-500/5 active:scale-90 transition-all disabled:opacity-25 disabled:pointer-events-none"
                      >
                        <SkipForward size={13} />
                      </button>
                    </div>

                    {/* 右侧动作按钮 */}
                    <div className="flex items-center gap-1.5 font-sans lg:w-full lg:grid lg:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsReviewPlaying(false);
                          setShowVictoryModal(true);
                        }}
                        className="py-1.5 lg:py-2 px-3 rounded-lg font-bold text-[11px] lg:text-xs bg-amber-500 hover:bg-amber-600 text-white transition-all text-center active:scale-95 shadow-xs flex items-center justify-center gap-1"
                      >
                        <Sparkles size={11} />
                        <span>结算</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsReviewPlaying(false);
                          setIsWon(false);
                          setCurrentScreen('home');
                        }}
                        className="py-1.5 lg:py-2 px-3 rounded-lg font-bold text-[11px] lg:text-xs bg-gray-500/10 hover:bg-gray-500/15 border border-gray-500/10 transition-all text-center text-slate-400 active:scale-95 flex items-center justify-center gap-1"
                      >
                        <ArrowLeft size={11} />
                        <span>主页</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              );
            })() : (
              <>
                {/* 提示卡片 (Hint Explanation Card: above tools on mobile, companion side card on desktop without breaking rail height) */}
                <AnimatePresence>
                  {(showHintPanel || activeHint?.type === 'error' || activeHint?.type === 'answer_assistance') && activeHint && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.18, ease: 'easeOut' }}
                      className={`w-full shrink-0 lg:order-3 lg:fixed lg:bottom-4 lg:right-4 lg:w-[280px] lg:z-40 lg:shadow-2xl 2xl:static 2xl:w-[244px] 2xl:self-center 2xl:z-auto 2xl:shadow-md p-3.5 rounded-2xl border shadow-md flex flex-col gap-2.5 relative transition-colors duration-300 mt-1 lg:mt-0 backdrop-blur-md ${
                        activeHint.type === 'error'
                          ? (isDarkMode ? 'bg-[#351F22]/95 border-red-500/35 text-red-100' : 'bg-[#F7E8E8]/95 border-red-500/30 text-red-900')
                          : activeHint.type === 'answer_assistance'
                          ? (isDarkMode ? 'bg-[#331F36]/95 border-fuchsia-500/35 text-fuchsia-100 shadow-[0_0_15px_rgba(217,70,239,0.15)]' : 'bg-[#F5E8F7]/95 border-fuchsia-500/30 text-fuchsia-950')
                          : (isDarkMode ? 'bg-[#2E2A21]/95 border-amber-500/35 text-amber-100' : 'bg-[#F5EEDB]/95 border-amber-500/30 text-amber-950')
                      }`}
                    >
                      {/* Top Bar inside Card */}
                      <div className="flex justify-between items-start gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`p-1.5 rounded-xl flex items-center justify-center shrink-0 ${
                            activeHint.type === 'error'
                              ? 'bg-red-500/10 text-red-500 border border-red-500/20'
                              : activeHint.type === 'answer_assistance'
                              ? 'bg-fuchsia-500/20 text-fuchsia-500 border border-fuchsia-500/30'
                              : 'bg-amber-500/10 text-amber-500 border border-amber-500/20'
                          }`}>
                            {activeHint.type === 'error' ? <Info size={15} /> : activeHint.type === 'answer_assistance' ? <AlertTriangle size={15} /> : <Sparkles size={15} />}
                          </span>
                          <div className="min-w-0">
                            <span className="text-[10px] font-bold opacity-60">智能逻辑提示</span>
                            <h4 className={`font-black text-xs sm:text-sm leading-snug ${C.title}`}>
                              {activeHint.title}
                            </h4>
                          </div>
                        </div>
                        {/* Close button X */}
                        <button
                          type="button"
                          onClick={() => setActiveHint(null)}
                          aria-label="关闭逻辑提示"
                          className="min-h-9 min-w-9 flex items-center justify-center rounded-lg hover:bg-gray-500/10 transition-colors text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 shrink-0"
                        >
                          <X size={15} />
                        </button>
                      </div>

                      {/* Detail Description */}
                      <div className="text-xs opacity-85 leading-relaxed font-medium">
                        {activeHint.desc || activeHint.message}
                      </div>

                      {/* Action Button */}
                      {activeHint.type !== 'error' && (
                        <div className="flex flex-wrap gap-2 justify-end border-t border-dashed border-gray-500/15 pt-2.5">
                          <button
                            type="button"
                            onClick={() => setActiveHint(null)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                              isDarkMode ? 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            } transition-all active:scale-95`}
                          >
                            关闭提示
                          </button>
                          <button
                            type="button"
                            onClick={applyHint}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-black text-white shadow-md active:scale-95 transition-all flex items-center gap-1.5 ${
                              activeHint.cellIndex !== null && activeHint.val !== undefined
                                ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/10'
                                : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-500/10'
                            }`}
                          >
                            {activeHint.cellIndex !== null && activeHint.val !== undefined ? (
                              <>
                                <Check size={13} />
                                <span>自动填入推荐值</span>
                              </>
                            ) : (
                              <>
                                <Trash2 size={13} />
                                <span>执行排除 ({activeHint.eliminations?.length ?? 0}个候选数)</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* 结算调试面板 (Settlement Debug Panel) */}
                {import.meta.env.DEV && showDebugPanel && (
                  <div className="w-full lg:fixed lg:bottom-4 lg:left-4 lg:w-[260px] lg:z-40 flex flex-col gap-2 p-3 rounded-2xl border border-rose-500/20 bg-rose-500/10 backdrop-blur-md mt-1 lg:mt-0">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] sm:text-[11px] font-extrabold tracking-wider text-rose-500 flex items-center gap-1.5 uppercase font-mono">
                        <Sparkles size={11} className="text-rose-500 animate-pulse" />
                        结算与动画调试面板 (DEBUG)
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 mt-1">
                      <button
                        type="button"
                        onClick={debugFillLeavingOne}
                        className="py-1.5 px-1.5 rounded-xl text-[10px] sm:text-xs font-bold bg-amber-500/10 border border-amber-500/20 text-amber-600 hover:bg-amber-500/15 active:scale-95 transition-all text-center flex items-center justify-center gap-1"
                      >
                        <span>只留一格</span>
                      </button>
                      <button
                        type="button"
                        onClick={debugTriggerImmediateWin}
                        className="py-1.5 px-1.5 rounded-xl text-[10px] sm:text-xs font-bold bg-green-500/10 border border-green-500/20 text-green-600 hover:bg-green-500/15 active:scale-95 transition-all text-center flex items-center justify-center gap-1"
                      >
                        <span>一键过关</span>
                      </button>
                      <button
                        type="button"
                        onClick={debugDirectOpenVictoryModal}
                        className="py-1.5 px-1.5 rounded-xl text-[10px] sm:text-xs font-bold bg-blue-500/10 border border-blue-500/20 text-blue-600 hover:bg-blue-500/15 active:scale-95 transition-all text-center flex items-center justify-center gap-1"
                      >
                        <span>直达结算板</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* 核心操作键列表 (5-col row on mobile / exact board-height 5-key vertical strip on lg+) */}
                <div
                  data-layout="game-action-rail"
                  className="w-full shrink-0 grid grid-cols-5 gap-1.5 sm:gap-2.5 mt-1 sm:mt-2 lg:mt-0 lg:order-1 lg:flex lg:flex-col lg:justify-between lg:gap-2.5 lg:w-[68px] xl:w-[76px] sudoku-rail-height font-medium z-20 relative"
                >
                  {/* 撤销(Undo) */}
                  <button
                    type="button"
                    id="ctrl-undo"
                    onClick={handleUndo}
                    disabled={undoStack.length === 0 || isPaused}
                    className={`lg:flex-1 lg:w-full flex flex-col items-center justify-center py-2.5 px-1 lg:py-0 rounded-2xl border shadow-sm transition-all duration-100 ${
                      undoStack.length === 0 || isPaused
                        ? `opacity-40 cursor-not-allowed ${C.bottomBtnDisabled}`
                        : `${C.bottomBtn} active:scale-95`
                    }`}
                  >
                    <Undo className={`size-[19px] lg:size-5 xl:size-[22px] ${C.bottomBtnIcon}`} />
                    <span className={`text-[10px] lg:text-xs xl:text-[13px] ${C.bottomBtnSub} font-bold mt-1 lg:mt-1.5`}>撤销</span>
                  </button>

                  {/* 重做(Redo) */}
                  <button
                    type="button"
                    id="ctrl-redo"
                    onClick={handleRedo}
                    disabled={redoStack.length === 0 || isPaused}
                    className={`lg:flex-1 lg:w-full flex flex-col items-center justify-center py-2.5 px-1 lg:py-0 rounded-2xl border shadow-sm transition-all duration-100 ${
                      redoStack.length === 0 || isPaused
                        ? `opacity-40 cursor-not-allowed ${C.bottomBtnDisabled}`
                        : `${C.bottomBtn} active:scale-95`
                    }`}
                  >
                    <Redo className={`size-[19px] lg:size-5 xl:size-[22px] ${C.bottomBtnIcon}`} />
                    <span className={`text-[10px] lg:text-xs xl:text-[13px] ${C.bottomBtnSub} font-bold mt-1 lg:mt-1.5`}>重做</span>
                  </button>

                  {/* 擦除(Erase) */}
                  <button
                    type="button"
                    id="ctrl-erase"
                    onClick={handleEraseButtonClick}
                    onDoubleClick={handleEraseButtonDoubleClick}
                    disabled={isPaused}
                    className={`lg:flex-1 lg:w-full flex flex-col items-center justify-center py-2.5 px-1 lg:py-0 rounded-2xl border shadow-sm transition-all duration-100 relative ${
                      isPaused
                        ? `opacity-40 cursor-not-allowed ${C.bottomBtnDisabled} border-transparent`
                        : isEraseLocked
                        ? `bg-red-500/20 border-red-500/60 text-red-500 active:scale-95 shadow-[0_0_10px_rgba(239,68,68,0.25)]`
                        : isEraseMode
                        ? `bg-red-500/10 border-red-500/30 text-red-500 active:scale-95`
                        : `${C.bottomBtn} active:scale-95`
                    }`}
                  >
                    <Eraser className={`size-[19px] lg:size-5 xl:size-[22px] ${isEraseLocked ? 'text-red-500 animate-pulse' : isEraseMode ? 'text-red-500' : C.eraserIcon}`} />
                    <span className={`text-[10px] lg:text-xs xl:text-[13px] ${isEraseLocked ? 'text-red-500 font-black' : isEraseMode ? 'text-red-500' : C.bottomBtnSub} font-bold mt-1 lg:mt-1.5`}>
                      {isEraseLocked ? '已锁定' : '擦除'}
                    </span>
                    {/* Locked dot badge */}
                    {isEraseLocked && (
                      <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-red-500 animate-ping" />
                    )}
                  </button>

                  {/* 笔记模式切换(Pencil Mode) */}
                  <button
                    type="button"
                    id="ctrl-pencil"
                    onClick={() => setIsPencilMode(prev => !prev)}
                    disabled={isPaused}
                    className={`lg:flex-1 lg:w-full flex flex-col items-center justify-center py-2.5 px-1 lg:py-0 rounded-2xl border shadow-sm transition-all duration-100 relative ${
                      isPaused
                        ? `opacity-40 cursor-not-allowed ${C.bottomBtnDisabled}`
                        : isPencilMode
                        ? `${C.pencilActiveBg} active:scale-95`
                        : `${C.bottomBtn} active:scale-95`
                    }`}
                  >
                    <Pencil className={`size-[19px] lg:size-5 xl:size-[22px] ${isPencilMode ? C.pencilActiveIcon : C.bottomBtnIcon}`} />
                    <span className={`text-[10px] lg:text-xs xl:text-[13px] font-black mt-1 lg:mt-1.5 ${isPencilMode ? C.pencilActiveIcon : C.bottomBtnSub}`}>
                      {isPencilMode ? '笔记' : '大字'}
                    </span>
                    
                    {/* 小提示点 */}
                    <span className={`absolute top-2 right-2 w-1.5 h-1.5 rounded-full ${isPencilMode ? `${C.pencilActiveDot} animate-pulse` : (isDarkMode ? 'bg-zinc-600' : 'bg-[#DCE5E0]')}`}></span>
                  </button>

                  {/* 提示(Hint) 与长按全候选隐藏彩蛋 */}
                  <button
                    id="ctrl-hint"
                    type="button"
                    onClick={handleHintButtonClick}
                    onPointerDown={startHintHold}
                    onPointerUp={cancelHintHold}
                    onPointerLeave={cancelHintHold}
                    onPointerCancel={cancelHintHold}
                    onContextMenu={e => e.preventDefault()}
                    disabled={isPaused}
                    title="轻触查看智能提示，长按3秒触发高阶全候选彩蛋"
                    aria-label="提示（长按3秒触发全候选）"
                    className={`lg:flex-1 lg:w-full flex flex-col items-center justify-center py-2.5 px-1 lg:py-0 rounded-2xl border shadow-sm transition-all duration-100 relative overflow-hidden select-none ${
                      isPaused
                        ? `opacity-40 cursor-not-allowed ${C.bottomBtnDisabled}`
                        : `${C.hintBtnBg} active:scale-95`
                    }`}
                  >
                    {isHoldingHint && (
                      <motion.div
                        className="absolute bottom-0 left-0 h-1 bg-amber-400 z-10"
                        initial={{ width: 0 }}
                        animate={{ width: '100%' }}
                        transition={{ duration: 3, ease: 'linear' }}
                      />
                    )}
                    <Lightbulb className={`size-[19px] lg:size-5 xl:size-[22px] ${!isPaused ? `${isHoldingHint ? 'text-amber-500 animate-bounce' : `${C.hintBtnIcon} animate-pulse`}` : C.bottomBtnIcon}`} />
                    <span className={`text-[10px] lg:text-xs xl:text-[13px] font-bold mt-1 lg:mt-1.5 ${!isPaused ? (isHoldingHint ? 'text-amber-500 font-black' : C.hintBtnIcon) : C.bottomBtnSub}`}>
                      {isHoldingHint ? '蓄力中' : '提示'}
                    </span>
                  </button>
                </div>

                {/* 数字 1-9 输入面板 - 高级层叠物理滑板 (mobile 1x9 bottom / desktop exact board-height 9x1 right stack) */}
                <div
                  data-layout="game-keypad-rail"
                  className="w-full shrink-0 max-w-[700px] lg:max-w-none lg:w-auto mx-auto lg:mx-0 mt-1 sm:mt-2 lg:mt-0 mb-1 lg:mb-0 lg:order-2 z-10 relative"
                >
                  <div className="keyboard-row w-full">
                    {Array.from({ length: 9 }, (_, i) => i + 1).map(num => {
                      const itemsLeft = Math.max(0, remainingCounts[num] ?? 9);
                      const hasConflictForNum = activeBoardForCounts.some(cell => cell.val === num && cell.hasConflict);
                      const finished = itemsLeft === 0 && !hasConflictForNum;
                      const isNumDealing = activeDealingNumbers.includes(num);
                      const isFinishedVisual = finished && !isNumDealing && !isReplaying;
                      const isNumSelected = selectedNumber === num;

                      const tileBaseClass = "relative w-full shrink-0 aspect-square flex flex-col justify-center items-center rounded-[9px] transition-all duration-300";
                      const tileBgClass = C.padCard;

                      return (
                        <div key={num} className="keyboard-row-cell">
                          <button
                            type="button"
                            id={`kbd-col-${num}`}
                            onClick={() => !isPaused && !isReplaying && handleNumberInput(num)}
                            disabled={isPaused || isReplaying || isWon}
                            aria-pressed={isNumSelected}
                            aria-label={`数字 ${num}，剩余 ${itemsLeft} 个`}
                            className={`key-column relative flex flex-col justify-between items-center appearance-none border-0 bg-transparent p-0 transition-[height,opacity,transform] duration-300 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 ${
                              isFinishedVisual ? 'key-column-finished' : ''
                            } ${
                              isPaused
                                ? 'opacity-30 cursor-not-allowed'
                                : isFinishedVisual 
                                ? isNumSelected ? 'selected cursor-pointer opacity-80' : 'cursor-pointer opacity-40 grayscale' 
                                : isNumSelected 
                                  ? 'selected cursor-pointer' 
                                  : 'cursor-pointer hover:opacity-90 hover:-translate-y-0.5 lg:hover:translate-y-0 lg:hover:-translate-x-0.5 active:scale-95'
                            }`}
                            style={{ 
                              transitionTimingFunction: 'cubic-bezier(0.34, 1.56, 0.64, 1)' 
                            }}
                          >
                            {/* 🎓 Onboarding Bottom Card Highlight */}
                            {(onboarding.step === 'newbie_practice' || onboarding.step === 'pro_practice') && num === 1 && !onboarding.practiceFinished && selectedNumber !== 1 && (
                              <motion.div
                                className="absolute inset-x-0 -top-1 bottom-0 border-[3px] border-emerald-500 rounded-[12px] z-30 pointer-events-none"
                                animate={{
                                  boxShadow: [
                                    "0 0 0 0px rgba(16, 185, 129, 0.5)",
                                    "0 0 0 10px rgba(16, 185, 129, 0)",
                                    "0 0 0 0px rgba(16, 185, 129, 0.5)"
                                  ]
                                }}
                                transition={{
                                  duration: 1.5,
                                  repeat: Infinity,
                                  ease: "easeInOut"
                                }}
                              />
                            )}
                            {isFinishedVisual ? (
                              <div className={`finished-tile w-full aspect-square rounded-[9px] ${C.padCardCheckBg} border flex items-center justify-center shrink-0 transition-all ${isNumSelected ? `${C.padCardSelOuter} ring-2 ring-[#4C8577]/20 scale-105` : C.borderBase.split(' ')[0]}`}>
                                <span className={`text-xl lg:text-[clamp(1.25rem,calc(var(--lg-card-size)*0.38),2rem)] font-black ${C.padCardCheckText}`}>{num}</span>
                              </div>
                            ) : (
                              <>
                                {/* connector 连线 */}
                                <div className={`dashed-line absolute ${C.dashLine} transition-opacity duration-300 pointer-events-none ${isNumSelected ? 'opacity-100' : 'opacity-0'}`} style={{ zIndex: 0 }} />

                                {/* top-tile 主卡 */}
                                <div className={`tile main-tile z-20 ${tileBaseClass} border-[1.5px] ${
                                  isNumSelected 
                                    ? `${C.padCardSelBase} shadow-[0_4px_12px_rgba(76,133,119,0.2)] scale-[1.05]`
                                    : tileBgClass
                                }`}>
                                  <span className={`text-[24px] sm:text-[28px] lg:text-[clamp(1.4rem,calc(var(--lg-card-size)*0.44),2.35rem)] font-sans leading-none ${isNumSelected ? 'font-black' : 'font-bold'}`}>
                                    {num}
                                  </span>
                                </div>

                                {/* sub-tiles 堆叠卡层 (mobile向下 / desktop向右) */}
                                {itemsLeft > 1 && Array.from({ length: itemsLeft - 1 }).map((_, idx) => (
                                  <div 
                                    key={idx} 
                                    className={`tile sub-tile pointer-events-none ${tileBaseClass} border-[1.5px] ${
                                      isDarkMode 
                                        ? (isNumSelected 
                                            ? 'bg-[#2C2C2E] border-[#30D158]/50 shadow-[0_4px_12px_rgba(0,0,0,0.45)] brightness-[0.95] text-[#E5E5EA]' 
                                            : 'bg-[#2C2C2E] border-[#3A3A3C]/80 shadow-md text-[#E5E5EA]')
                                        : (isNumSelected
                                            ? 'bg-[#C6D5CA] border-[#3E5C49]/35 shadow-[0_4px_10px_rgba(76,92,82,0.12)] text-[#3E5C49]'
                                            : 'bg-[#E5DFD4] border-[#C8C0B4]/85 shadow-[0_2px_5px_rgba(72,66,59,0.06)] text-[#48423B]')
                                    }`}
                                    style={{ 
                                      zIndex: 10 - idx
                                    }}
                                  >
                                    <span className={`text-[24px] sm:text-[28px] lg:text-[clamp(1.4rem,calc(var(--lg-card-size)*0.44),2.35rem)] font-sans font-bold opacity-[0.15] leading-none ${isNumSelected ? C.padCardSelOuter.replace('border-', 'text-') : C.padCardCheckText}`}>
                                      {num}
                                    </span>
                                  </div>
                                ))}
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
            </section>

          </motion.div>
        )}
      </AnimatePresence>
      </div>

      {/* ==================================================================== */}
      {/* 4. STATISTICS MODAL (个人数据统计) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {showStats && (
          <motion.div
            data-modal="true"
            role="dialog"
            aria-modal="true"
            aria-label="个人统计"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 select-none"
            onClick={() => {
              setShowStats(false);
              setConfirmClearStats(false);
            }}
          >
            <motion.div
              initial={{ scale: 0.93, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.93, y: 15 }}
              className={`${C.modalBg} rounded-3xl p-6 max-w-sm w-full shadow-2xl border flex flex-col gap-5 transition-colors duration-300`}
              onClick={e => e.stopPropagation()}
            >
              <div className="text-center space-y-1">
                <div className={`w-12 h-12 rounded-full ${C.modalIconBg} flex items-center justify-center text-yellow-500 text-xl border mx-auto shadow-inner`}>
                  📊
                </div>
                <h3 className={`text-lg font-black tracking-tight ${C.title} mt-2`}>数独个人成就榜</h3>
                <p className="text-xs opacity-60">记录您在这部设备上解答的每一个巅峰时刻</p>
              </div>

              {/* Grid indicators */}
              <div className="grid grid-cols-2 gap-3">
                <div className={`${C.topBarBg} border p-3 rounded-xl text-center`}>
                  <p className="text-[10px] opacity-60 font-bold">总成功盘数</p>
                  <p className={`text-2xl font-black ${C.title}`}>{totalWins} 局</p>
                </div>
                <div className={`${C.topBarBg} border p-3 rounded-xl text-center`}>
                  <p className="text-[10px] opacity-60 font-bold">打卡签到连胜</p>
                  <p className="text-2xl font-black text-amber-500">🔥 {stats.streak} 天</p>
                </div>
              </div>

              {/* Difficulty stats details */}
              <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                {[
                  { title: '⭐0 基础级别', won: stats.gentle?.won || 0, time: stats.gentle?.bestTime ?? null },
                  { title: '⭐1 简单级别', won: stats.easy?.won || 0, time: stats.easy?.bestTime ?? null },
                  { title: '⭐2 中等级别', won: stats.medium?.won || 0, time: stats.medium?.bestTime ?? null },
                  { title: '⭐3 困难级别', won: stats.hard?.won || 0, time: stats.hard?.bestTime ?? null },
                  { title: '⭐4 骨灰级别', won: stats.diabolical?.won || 0, time: stats.diabolical?.bestTime ?? null },
                  { title: '⭐5 极地级别', won: stats.extreme?.won || 0, time: stats.extreme?.bestTime ?? null }
                ].map((row, idx) => (
                  <div key={idx} className={`flex justify-between items-center p-2 rounded-xl border ${C.topBarBg} text-xs`}>
                    <span className="font-bold">{row.title}</span>
                    <div className="text-right">
                      <p className={`font-black ${C.title}`}>已通关 {row.won} 局</p>
                      <p className="text-[10px] opacity-50 mt-0.5">最佳: {formatSecondsToMinutes(row.time)}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-gray-500/10 pt-3 flex flex-col gap-2">
                {confirmClearStats ? (
                  <div className={`p-3 rounded-2xl bg-red-500/5 border border-red-500/20 text-center space-y-2`}>
                    <p className={`text-[11px] font-bold text-red-500`}>确定要清空目前所有统计和挑战荣誉吗？不可还原！</p>
                    <div className="flex gap-2 justify-center">
                      <button
                        onClick={() => {
                          setConfirmClearStats(false);
                          void runExclusiveStatsUpdate(() => {
                            const currentJournal = readStatsJournal();
                            const clearedJournal: StatsJournal = {
                              version: 2,
                              resetGeneration: currentJournal.resetGeneration + 1,
                              baseStats: normalizeStats(null),
                              baseDates: [],
                              events: [],
                            };
                            localStorage.setItem(
                              STATS_JOURNAL_STORAGE_KEY,
                              JSON.stringify(clearedJournal),
                            );
                            localStorage.removeItem(STATS_STORAGE_KEY);
                            localStorage.removeItem(DAILY_STORAGE_KEY);
                            localStorage.removeItem(STATS_BASE_STORAGE_KEY);
                            localStorage.removeItem(DAILY_BASE_STORAGE_KEY);
                            localStorage.removeItem(COMPLETION_EVENTS_STORAGE_KEY);
                            localStorage.removeItem(STATS_RESET_EPOCH_STORAGE_KEY);
                          }).then(() => {
                          setStats({
                            gentle: { won: 0, bestTime: null },
                            easy: { won: 0, bestTime: null },
                            medium: { won: 0, bestTime: null },
                            hard: { won: 0, bestTime: null },
                            diabolical: { won: 0, bestTime: null },
                            extreme: { won: 0, bestTime: null },
                            streak: 0,
                            lastDailyDate: null,
                            totalWon: 0
                          });
                          setDailyCompleted([]);
                          setShowStats(false);
                          showToast('数据已重置', 2000);
                          }).catch(error => {
                            console.error('Failed to clear statistics', error);
                            showToast('清除统计失败，原数据已保留', 3500);
                          });
                        }}
                        className="px-4 py-2 rounded-xl text-[10px] font-bold bg-red-500 hover:bg-red-600 text-white transition-all active:scale-95"
                      >
                        确定清除
                      </button>
                      <button
                        onClick={() => setConfirmClearStats(false)}
                        className={`px-4 py-2 rounded-xl text-[10px] font-bold ${isDarkMode ? 'bg-zinc-800 text-zinc-300' : 'bg-slate-100 text-slate-600'} transition-all active:scale-95`}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-2 w-full">
                    <button
                      onClick={() => setConfirmClearStats(true)}
                      className="px-3.5 py-2.5 rounded-xl font-bold text-[10px] bg-red-500/10 hover:bg-red-500/20 text-red-500 active:scale-95 transition-all"
                    >
                      清除记录
                    </button>
                    <button
                      onClick={() => {
                        setShowStats(false);
                        setConfirmClearStats(false);
                      }}
                      className={`flex-1 py-2.5 rounded-xl font-bold text-xs ${isDarkMode ? 'bg-[#30D158] text-[#1C1C1E]' : 'bg-[#4C8577] text-white'} text-center shadow active:scale-95 transition-all`}
                    >
                      关闭
                    </button>
                  </div>
                )}
              </div>

            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================================================================== */}
      {/* ANSWER ASSISTANCE CONFIRMATION MODAL (答案辅助确认二级弹窗) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {showAnswerAssistanceConfirm && (
          <motion.div
            data-modal="true"
            role="dialog"
            aria-modal="true"
            aria-label="答案辅助确认"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 select-none"
            onClick={() => setShowAnswerAssistanceConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.93, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.93, y: 15 }}
              className={`${C.modalBg} rounded-3xl p-6 max-w-sm w-full shadow-2xl border flex flex-col gap-4 text-center transition-colors duration-300 border-fuchsia-500/20`}
              onClick={e => e.stopPropagation()}
            >
              <div className="mx-auto w-12 h-12 rounded-full bg-fuchsia-500/10 text-fuchsia-500 border border-fuchsia-500/20 flex items-center justify-center text-xl shadow-inner">
                <AlertTriangle size={22} className="text-fuchsia-500 animate-pulse" />
              </div>
              
              <div>
                <h3 className={`text-base font-black ${C.title}`}>是否启动【答案辅助】？</h3>
                <p className="text-xs text-red-500 font-bold mt-1.5 leading-relaxed">
                  警告：当前盘面无基础逻辑解法。答案辅助会直接为你填入一格正确答案。这会被标记为辅助（作弊）动作！
                </p>
                <p className="text-[11px] opacity-65 mt-2 leading-relaxed">
                  真正的数独大师崇尚严密的逻辑演绎。使用辅助动作会在最后通关复盘时被单独高亮并淡化。你确定要开启吗？
                </p>
              </div>

              <div className="flex gap-2.5 w-full mt-2">
                <button
                  onClick={() => setShowAnswerAssistanceConfirm(false)}
                  className="flex-1 py-3 rounded-xl font-bold text-xs bg-gray-500/10 hover:bg-gray-500/15 transition-all text-center text-slate-400"
                >
                  坚守脑力 (取消)
                </button>
                <button
                  onClick={() => activateAnswerAssistance(assistanceTargetIndex)}
                  className="flex-1 py-3 rounded-xl font-extrabold text-xs bg-fuchsia-600 hover:bg-fuchsia-700 text-white shadow-md active:scale-95 transition-all text-center"
                >
                  启动辅助 (作弊)
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================================================================== */}
      {/* RETURN HOME SAVE CONFLICT MODAL (保存失败/多标签冲突逃生弹窗) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {returnHomeConflictOpen && (
          <motion.div
            data-modal="true"
            role="alertdialog"
            aria-modal="true"
            aria-label="进度保存冲突确认"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[115] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 select-none"
            onClick={() => setReturnHomeConflictOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.93, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.93, y: 15 }}
              className={`${C.modalBg} rounded-3xl p-6 max-w-sm w-full shadow-2xl border flex flex-col gap-4 text-center transition-colors duration-300 border-amber-500/30`}
              onClick={e => e.stopPropagation()}
            >
              <div className="mx-auto w-12 h-12 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/20 flex items-center justify-center text-xl shadow-inner">
                <AlertTriangle size={22} className="text-amber-500" />
              </div>

              <div>
                <h3 className={`text-base font-black ${C.title}`}>当前进度尚未安全保存</h3>
                <p className="text-xs text-amber-600 dark:text-amber-400 font-bold mt-1.5 leading-relaxed">
                  {saveStatus || '检测到多标签页存档冲突或本地存储不可写。'}
                </p>
                <p className={`text-[11px] opacity-70 mt-2 leading-relaxed ${C.titleSub}`}>
                  你可以覆盖现有本地存档后返回主页，或放弃当前未保存进度直接返回主页。
                </p>
              </div>

              <div className="flex flex-col gap-2 w-full mt-1">
                <button
                  type="button"
                  onClick={handleForceSaveAndReturnHome}
                  className="w-full min-h-11 py-2.5 rounded-xl font-extrabold text-xs bg-emerald-600 hover:bg-emerald-700 text-white shadow-md active:scale-95 transition-all"
                >
                  覆盖存档并保存后返回
                </button>
                <button
                  type="button"
                  onClick={handleDiscardAndReturnHome}
                  className="w-full min-h-11 py-2.5 rounded-xl font-extrabold text-xs bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 text-rose-600 dark:text-rose-400 active:scale-95 transition-all"
                >
                  放弃未保存进度并返回主页
                </button>
                <button
                  type="button"
                  onClick={() => setReturnHomeConflictOpen(false)}
                  className="w-full min-h-11 py-2.5 rounded-xl font-bold text-xs bg-gray-500/10 hover:bg-gray-500/15 text-slate-500 dark:text-slate-300 transition-all"
                >
                  留在当前对局
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================================================================== */}
      {/* PUZZLE LOAD ERROR MODAL (题目加载失败弹窗) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {puzzleLoadError && (
          <motion.div
            data-modal="true"
            role="alertdialog"
            aria-modal="true"
            aria-label="题目加载失败"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 select-none"
          >
            <motion.div
              initial={{ scale: 0.93, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.93, y: 15 }}
              className={`${C.modalBg} rounded-3xl p-6 max-w-sm w-full shadow-2xl border flex flex-col gap-4 text-center transition-colors duration-300 border-red-500/20`}
            >
              <div className="mx-auto w-12 h-12 rounded-full bg-red-500/10 text-red-500 border border-red-500/20 flex items-center justify-center text-xl shadow-inner">
                <X size={22} className="text-red-500 animate-pulse" />
              </div>
              
              <div>
                <h3 className={`text-base font-black ${C.title}`}>题目加载失败</h3>
                <p className="text-xs text-red-500 font-bold mt-1.5 leading-relaxed">
                  {puzzleLoadError}
                </p>
                <p className="text-[11px] opacity-65 mt-2 leading-relaxed">
                  请放心，您的通关记录和连胜依然完好无损。点击下方按钮即可重新加载数独题库分片。
                </p>
              </div>

              <div className="flex gap-2.5 w-full mt-2">
                <button
                  onClick={() => setPuzzleLoadError(null)}
                  className="flex-1 py-3 rounded-xl font-bold text-xs bg-gray-500/10 hover:bg-gray-500/15 transition-all text-center text-slate-400"
                >
                  关闭
                </button>
                <button
                  onClick={() => {
                    const params = retryParams;
                    setPuzzleLoadError(null);
                    if (params) {
                      startNewGame(params.diff, params.isDaily);
                    }
                  }}
                  className="flex-1 py-3 rounded-xl font-extrabold text-xs bg-emerald-600 hover:bg-emerald-700 text-white shadow-md active:scale-95 transition-all text-center"
                >
                  点击重试
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================================================================== */}
      {/* 4.5 DAILY CHALLENGE CALENDAR MODAL (每日签到日历弹窗) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {showCalendar && (
          <motion.div
            data-modal="true"
            role="dialog"
            aria-modal="true"
            aria-label="每日挑战日历"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 select-none"
            onClick={() => setShowCalendar(false)}
          >
            <motion.div
              initial={{ scale: 0.95, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 15 }}
              className={`${C.modalBg} w-full max-w-md rounded-3xl p-6 space-y-4 border shadow-2xl transition-colors duration-300`}
              onClick={e => e.stopPropagation()}
            >
              <div className="flex justify-between items-center border-b border-dashed border-gray-500/10 pb-3">
                <div className="flex items-center gap-2">
                  <Calendar size={18} className={isDarkMode ? 'text-[#30D158]' : 'text-[#4C8577]'} />
                  <h3 className={`text-base font-black tracking-tight ${C.title}`}>{`${new Date().getFullYear()}年${new Date().getMonth() + 1}月 每日签到打卡`}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCalendar(false)}
                  aria-label="关闭每日挑战日历"
                  className="min-h-9 min-w-9 flex items-center justify-center rounded-lg hover:bg-gray-500/10 transition-colors"
                >
                  <span aria-hidden="true" className="text-sm font-bold opacity-60">✕</span>
                </button>
              </div>

              <div className="flex justify-between items-center bg-yellow-500/5 border border-yellow-500/15 p-3 rounded-2xl">
                <span className={`text-xs ${C.titleSub} font-medium`}>每日完成挑战，可点亮并摘取金色皇冠勋章</span>
                <span className="text-xs font-bold text-yellow-500 flex items-center gap-1 shrink-0">
                  🔥 连续 {stats.streak} 天
                </span>
              </div>

              {/* Calendar Grid Header */}
              <div className="grid grid-cols-7 gap-1 text-center font-bold text-[10px] opacity-65 uppercase pt-1">
                <div>一</div><div>二</div><div>三</div><div>四</div><div>五</div><div className="text-red-400">六</div><div className="text-red-400">日</div>
              </div>

              {/* Days layout */}
              <div className="grid grid-cols-7 gap-1.5">
                {calendarDays.map((dayNode, idx) => {
                  if (dayNode.placeholder) {
                    return <div key={`empty-${idx}`} className="aspect-square" />;
                  }

                  const isCompleted = dailyCompleted.includes(dayNode.dateKey);
                  const isToday = dayNode.dateKey === formatLocalDateKey();

                  return (
                    <button
                      type="button"
                      key={`day-${dayNode.day}`}
                      onClick={() => {
                        if (isToday) {
                          if (isCompleted) {
                            showToast('您已完成今日挑战！可以在主菜单挑战新难度。', 2500);
                          } else {
                            setShowCalendar(false);
                            startNewGame('medium', true); // Launch today's preset daily challenge
                          }
                        } else {
                          showToast('只有当天的挑战可以签到打卡哦～', 2000);
                        }
                      }}
                      aria-label={`${dayNode.day} 日${isToday ? '，今天' : ''}${isCompleted ? '，已完成' : ''}`}
                      className={`aspect-square flex items-center justify-center rounded-xl text-[11px] font-black cursor-pointer relative transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                        isCompleted
                          ? 'bg-[#30D158]/10 border border-[#30D158]/30 text-[#30D158]'
                          : isToday
                          ? `border-2 ${isDarkMode ? 'border-[#30D158] text-[#30D158] bg-[#30D158]/5' : 'border-[#4C8577] text-[#4C8577] bg-[#4C8577]/5'} animate-pulse`
                          : `bg-transparent hover:bg-gray-500/5 ${C.titleSub}`
                      }`}
                    >
                      {isCompleted ? (
                        <span className="text-yellow-500 text-xs">👑</span>
                      ) : (
                        <span>{dayNode.day}</span>
                      )}

                      {/* Pulsing indicator for active day challenge */}
                      {isToday && !isCompleted && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="text-[10px] text-center opacity-60 font-semibold pt-1">
                💡 点击带红点的今日第 <strong>{new Date().getDate()}</strong> 天，可打卡并赢取今日皇冠
              </div>

              <button
                onClick={() => setShowCalendar(false)}
                className={`w-full py-3 mt-1 rounded-2xl font-bold text-xs ${isDarkMode ? 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700/80' : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'} transition-all`}
              >
                返回主菜单
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================================================================== */}
      {/* 5. ABOUT MODAL & DEVELOPER EASTER EGG (关于与代码导出彩蛋) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {aboutModalOpen && (
          <motion.div
            data-modal="true"
            role="dialog"
            aria-modal="true"
            aria-label="关于与导入导出"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto select-none"
            onClick={() => setAboutModalOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.93, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.93, y: 15 }}
              className={`${C.modalBg} rounded-3xl p-6 max-w-2xl w-full shadow-2xl border flex flex-col gap-4 overflow-hidden transition-colors duration-300`}
              onClick={e => e.stopPropagation()}
            >
              <div className="flex justify-between items-center border-b border-gray-500/10 pb-3">
                <div className="flex items-center gap-2">
                  <div className="flex items-center justify-center">
                    <SudokuLogo isDarkMode={isDarkMode} className="w-9 h-9" />
                  </div>
                  <div>
                    <h4 className={`font-black text-sm ${C.title}`}>SUDOKU Classic Master</h4>
                    <p className="text-[9px] opacity-50">Version {__APP_VERSION__} (Release)</p>
                  </div>
                </div>
                <button 
                  onClick={() => setAboutModalOpen(false)}
                  className="text-xs font-bold px-2 py-1 rounded bg-gray-500/15"
                >
                  关闭
                </button>
              </div>

              {/* Tab Selector inside About Modal */}
              <div role="tablist" aria-label="关于与导入导出标签" className="flex border-b border-gray-500/10 gap-4 px-1 mt-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'game'}
                  onClick={() => setActiveTab('game')}
                  className={`pb-2.5 text-xs font-black border-b-2 transition-all relative ${
                    activeTab === 'game'
                      ? (isDarkMode ? 'border-[#30D158] text-[#30D158]' : 'border-[#4C8577] text-[#4C8577]')
                      : 'border-transparent text-gray-400 dark:text-zinc-500 hover:text-gray-500'
                  }`}
                >
                  关于游戏与设置
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'architecture'}
                  onClick={() => setActiveTab('architecture')}
                  className={`pb-2.5 text-xs font-black border-b-2 transition-all relative ${
                    activeTab === 'architecture'
                      ? (isDarkMode ? 'border-[#30D158] text-[#30D158]' : 'border-[#4C8577] text-[#4C8577]')
                      : 'border-transparent text-gray-400 dark:text-zinc-500 hover:text-gray-500'
                  }`}
                >
                  代码与双向导入/导出
                </button>
              </div>

              {/* Sub tabs content inside About screen */}
              <div className="space-y-4 overflow-y-auto max-h-[60vh] pr-1">
                {activeTab === 'game' ? (
                  <div className="space-y-3 pt-1">
                    <p className="text-xs leading-relaxed opacity-80">
                      本数独游戏在经典九宫格规则与代位笔记逻辑的基础上进行设计，集成了无极暗黑模式、沉浸式计时暂停控制、本地自动存档防丢机制，并提供每日打卡挑战等核心功能。
                    </p>

                    <div className={`p-3 rounded-xl ${C.topBarBg} border text-xs leading-relaxed`}>
                      <strong>候选数代位系统：</strong> 标注的候选数固定于对应的九宫格方位，避免视线多余搜索，帮助您更专注地进行逻辑推理。
                    </div>

                    {/* 高级调试与逻辑辅助开关 (Experimental / Advanced Debug Toggles) */}
                    <div className={`p-3.5 rounded-2xl border ${isDarkMode ? 'bg-zinc-800/40 border-zinc-700/60' : 'bg-[#E5DFD4] border-[#C8C0B4]'} text-xs space-y-3`}>
                      <div className="font-bold flex items-center gap-1.5 text-amber-500">
                        <Sliders size={14} />
                        <span>辅助功能开关</span>
                      </div>
                      <p className="text-[10px] opacity-60 leading-relaxed">
                        您可以根据个人使用习惯，在此开启或关闭以下辅助功能界面：
                      </p>
                      
                      <div className="flex flex-col gap-2.5 pt-1">
                        {/* Switch 1: 结算与动画调试面板 */}
                        {import.meta.env.DEV && (
                        <div className="flex items-center justify-between">
                          <div className="flex flex-col">
                            <span className="font-black text-xs">结算与调试面板</span>
                            <span className="text-[10px] opacity-65">提供一键过关、只留一格等快捷演示与调试辅助</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={showDebugPanel}
                            aria-label="切换结算与调试面板"
                            onClick={() => setShowDebugPanel(prev => !prev)}
                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              showDebugPanel ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-zinc-700'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                showDebugPanel ? 'translate-x-6' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>
                        )}

                        {/* Switch 2: 智能逻辑提示界面 */}
                        <div className="flex items-center justify-between">
                          <div className="flex flex-col">
                            <span className="font-black text-xs">智能逻辑提示界面</span>
                            <span className="text-[10px] opacity-65">展示详细的排除法与步骤推演说明卡片</span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={showHintPanel}
                            aria-label="切换智能逻辑提示界面"
                            onClick={() => setShowHintPanel(prev => !prev)}
                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              showHintPanel ? 'bg-emerald-500' : 'bg-gray-300 dark:bg-zinc-700'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                showHintPanel ? 'translate-x-6' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* 新手交互引导入口卡片 */}
                    <div className={`p-3.5 rounded-2xl border ${isDarkMode ? 'bg-zinc-800/40 border-zinc-700/60' : 'bg-[#E5DFD4] border-[#C8C0B4]'} text-xs space-y-2.5`}>
                      <div className="font-bold flex items-center justify-between">
                        <div className="flex items-center gap-1.5 text-emerald-500">
                          <Compass size={14} />
                          <span>新手交互引导</span>
                        </div>
                        <span className="text-[10px] opacity-50">重置体验</span>
                      </div>
                      <p className="text-[10px] opacity-60 leading-relaxed">
                        重新开启新手教学流程（包含基础填数、候选数笔记与九宫格排除法的交互演示）。
                      </p>
                      <button
                        type="button"
                        id="btn-restart-onboarding"
                        onClick={restartOnboarding}
                        className={`w-full min-h-11 rounded-xl border px-4 text-xs font-bold ${C.iconBtn} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 active:scale-95 transition-all flex items-center justify-center gap-1.5`}
                      >
                        <Compass size={14} />
                        <span>重新开始新手引导</span>
                      </button>
                    </div>

                    {/* PWA 离线应用与安装指南 (Web 浏览器环境展示；原生 Capacitor App 显示内嵌离线状态) */}
                    {isNativeApp ? (
                      <div className={`p-3.5 rounded-2xl border ${isDarkMode ? 'bg-zinc-800/40 border-zinc-700/60' : 'bg-[#E5DFD4] border-[#C8C0B4]'} text-xs space-y-2`}>
                        <div className="font-bold flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-emerald-500">
                            <Check size={14} />
                            <span>原生离线客户端</span>
                          </div>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                            本地完整内置
                          </span>
                        </div>
                        <p className="text-[10px] opacity-70 leading-relaxed">
                          全量 42,275 道题目与本地音频合成已内置于客户端安装包中，无需网络连接即可离线畅玩。
                        </p>
                      </div>
                    ) : (
                    <div className={`p-3.5 rounded-2xl border ${isDarkMode ? 'bg-zinc-800/40 border-zinc-700/60' : 'bg-[#E5DFD4] border-[#C8C0B4]'} text-xs space-y-3`}>
                      <div className="font-bold flex items-center justify-between">
                        <div className="flex items-center gap-1.5 text-sky-500">
                          <Download size={14} />
                          <span>PWA 离线应用 (三端免下载安装)</span>
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          isPwaInstalled
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : isOnline
                            ? 'bg-sky-500/15 text-sky-500'
                            : 'bg-amber-500/15 text-amber-500'
                        }`}>
                          {isPwaInstalled ? '已安装为独立 App' : isOnline ? '在线·离线缓存就绪' : '离线运行中'}
                        </span>
                      </div>

                      <p className="text-[10px] opacity-70 leading-relaxed">
                        支持在 <strong>Windows / macOS (桌面)</strong>、<strong>Android (手机/平板)</strong> 以及 <strong>iOS / iPadOS (Safari)</strong> 上作为独立应用安装。全量 42,275 道题目与空灵音效均可在完全无网络环境下离线运行。
                      </p>

                      {/* 1. Android & Desktop Chrome/Edge with native install prompt */}
                      {deferredPrompt && (
                        <button
                          type="button"
                          id="btn-install-pwa"
                          onClick={handleInstallPWA}
                          className="w-full min-h-11 rounded-xl bg-sky-600 hover:bg-sky-500 text-white px-4 text-xs font-bold shadow-md active:scale-95 transition-all flex items-center justify-center gap-2"
                        >
                          <Download size={15} />
                          <span>一键安装到本地桌面/主屏幕 (PWA)</span>
                        </button>
                      )}

                      {/* 2. When already installed */}
                      {isPwaInstalled && (
                        <div className="flex items-center gap-2 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[11px] font-medium">
                          <Check size={14} className="shrink-0" />
                          <span>当前已处于 PWA 独立窗口模式运行，无需流量即可畅玩所有关卡。</span>
                        </div>
                      )}

                      {/* 3. iOS / iPadOS Instructions */}
                      {isIOSDevice && !isPwaInstalled && (
                        <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 text-[11px] space-y-1">
                          <div className="font-bold flex items-center gap-1">
                            <span>📱 iOS / iPadOS 安装说明</span>
                          </div>
                          <p className="text-[10px] opacity-90 leading-relaxed">
                            轻点 Safari 底部工具栏的【分享】图标 ⎋，在弹出的菜单中向下轻滑选择【添加到主屏幕】，即可生成桌面图标并以全屏模式离线使用。
                          </p>
                        </div>
                      )}

                      {/* 4. Desktop / General notice when prompt is not available */}
                      {!deferredPrompt && !isPwaInstalled && !isIOSDevice && (
                        <div className="p-2.5 rounded-xl bg-zinc-500/10 border border-zinc-500/20 text-[10px] opacity-80 leading-relaxed">
                          💡 提示：您也可以点击浏览器地址栏右侧的【安装】图标（或在浏览器菜单中选择“安装数独大师”），即可获得与原生软件一致的沉浸式无边框体验。
                        </div>
                      )}
                    </div>
                    )}

                    <div className="text-center pt-2">
                      <p className="text-[10px] opacity-40">
                        © 2026 Classic Masters. Crafted for High Logic performance.
                      </p>
                    </div>
                  </div>
                ) : (
                  // Unlocked Exporter!
                  <div className="space-y-4 pt-1">
                    {/* Sub-section: Export current game */}
                    <div className={`p-3.5 rounded-2xl border ${isDarkMode ? 'bg-zinc-900/40 border-zinc-800' : 'bg-[#EAE4D9]/60 border-[#C8C0B4]'} space-y-2`}>
                      <div className="flex items-center gap-1.5 font-extrabold text-xs text-amber-500">
                        <span>当前对局数据导出</span>
                      </div>
                      {board.length > 0 ? (
                        <div className="space-y-2">
                          <p className="text-[10px] opacity-70 leading-relaxed">您可以复制当前完整的数独进度（包含笔记、撤销栈记录、用时、关卡信息等）或者是 81 位数字纯文本盘面发给好友：</p>
                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              onClick={copyCurrentGameJSON}
                              className={`px-3 py-2 rounded-xl ${C.iconBtn} active:scale-95 text-[11px] font-bold transition-all flex items-center gap-1`}
                            >
                              <Download size={12} />
                              <span>{copiedExport === 'json' ? '完整 JSON 已复制' : '复制完整进度 (JSON)'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={copyCurrentGame81Char}
                              className={`px-3 py-2 rounded-xl ${C.iconBtn} active:scale-95 text-[11px] font-bold transition-all flex items-center gap-1`}
                            >
                              <Code size={12} />
                              <span>{copiedExport === 'string' ? '81位盘面已复制' : '复制 81 位盘面字串'}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-[10px] opacity-50 italic">当前没有正在进行的游戏对局。在棋盘中放置或开始一局后，即可在此复制导出该关卡的所有代码信息。</p>
                      )}
                    </div>

                    {/* Sub-section: Import game or 81-char */}
                    <div className={`p-3.5 rounded-2xl border ${isDarkMode ? 'bg-zinc-900/40 border-zinc-800' : 'bg-[#EAE4D9]/60 border-[#C8C0B4]'} space-y-2.5`}>
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-xs text-emerald-500">导入数独代码 / 81位字符序列</span>
                      </div>
                      <div className="space-y-1.5">
                        <textarea
                          aria-label="导入数独代码或 81 位字符序列"
                          placeholder="请在此粘贴 81 位数字序列（例如：000079000000010005... 空格用 0 替代），或粘贴完整的 JSON 存档代码..."
                          value={importInput}
                          onChange={e => {
                            setImportInput(e.target.value);
                            setImportError('');
                          }}
                          className={`w-full h-20 p-2.5 rounded-xl text-[10px] font-mono leading-normal resize-none border focus:outline-hidden focus:ring-1 transition-all ${
                            isDarkMode 
                              ? 'bg-[#1C1C1E] border-zinc-700 text-zinc-100 focus:ring-[#30D158]/50' 
                              : 'bg-[#FFFDF9] border-[#C8C0B4] text-slate-800 focus:ring-[#4C8577]/50'
                          }`}
                        />
                        {importError && (
                          <p className="text-red-500 text-[10px] font-bold">{importError}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleImportCode}
                        className={`w-full py-2.5 rounded-xl font-bold text-xs text-white transition-all active:scale-98 text-center flex items-center justify-center gap-1.5 ${
                          isDarkMode ? 'bg-[#30D158] hover:bg-[#28b64a] text-zinc-900 font-black' : 'bg-[#4C8577] hover:bg-[#3f6f63]'
                        }`}
                      >
                        <Play size={12} />
                        <span>一键解析并导入此数独对局</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================================================================== */}
      {/* 6. VICTORY CELEBRATION MODAL (极其隆重有成就感的结算面板) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {isWon && showVictoryModal && (
          <motion.div
            data-modal="true"
            role="dialog"
            aria-modal="true"
            aria-label="通关结算"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={`fixed inset-0 ${C.modalOverlay} backdrop-blur-md flex items-center justify-center p-4 z-50 select-none transition-colors duration-300`}
          >
            {/* Visual animated particle background (simple pure CSS confetti lines) */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-40">
              <div className="absolute rotate-12 bg-yellow-400 w-2 h-8 top-10 left-[20%] animate-ping" style={{ animationDuration: '4s' }} />
              <div className="absolute rotate-45 bg-[#30D158] w-2.5 h-6 top-40 left-[75%] animate-ping" style={{ animationDuration: '3s' }} />
              <div className="absolute -rotate-45 bg-blue-400 w-3 h-5 top-[60%] left-[10%] animate-ping" style={{ animationDuration: '4.5s' }} />
              <div className="absolute rotate-90 bg-red-400 w-2 h-7 top-[75%] left-[80%] animate-ping" style={{ animationDuration: '3.5s' }} />
            </div>

            <motion.div
              initial={{ scale: 0.88, y: 25 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.88, y: 25 }}
              transition={{ type: 'spring', damping: 20 }}
              className={`${C.modalBg} rounded-3xl p-6 md:p-10 max-w-sm w-full text-center shadow-2xl border flex flex-col items-center gap-4 transition-colors duration-300`}
            >
              <div className="relative">
                <div className={`w-20 h-20 rounded-full ${C.modalIconBg} flex items-center justify-center text-4xl animate-bounce shadow-lg border transition-colors duration-300`}>
                  🏆
                </div>
                <div className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-yellow-500 font-extrabold text-[10px] text-white flex items-center justify-center ring-2 ring-white animate-spin">
                  👑
                </div>
              </div>

              <div>
                <span className={`text-xs ${C.padCardSelBase} font-extrabold px-3.5 py-1 rounded-full uppercase tracking-widest border ${C.padCardSelOuter} transition-colors duration-300`}>
                  荣耀解盘
                </span>
                <h3 className={`text-2xl font-black ${C.title} mt-3.5 flex items-center justify-center gap-2 transition-colors duration-300`}>
                  SUDOKU 通关！
                  <Sparkles size={20} className="text-yellow-500 animate-pulse" />
                </h3>
                <p className={`${C.titleSub} text-xs mt-1.5 leading-relaxed`}>
                  {isDailyChallenge 
                    ? '恭喜！您成功摘下了今日的皇冠勋章，日历已打卡！' 
                    : '每一格填入皆出自极严密的演绎，展现非凡脑力智慧。'}
                </p>
              </div>

              {/* Complete details panel */}
              <div className={`${C.topBarBg} p-4 rounded-2xl w-full border ${C.borderBase} flex flex-col gap-2.5 shadow-inner`}>
                <div className={`flex justify-between items-center text-xs ${C.titleSub}`}>
                  <span>关卡模式</span>
                  <span className={`font-bold ${C.title}`}>
                    {isDailyChallenge ? '📅 每日挑战' : getDifficultyLabel(difficulty)}
                  </span>
                </div>
                
                <div className={`flex justify-between items-center text-xs ${C.titleSub}`}>
                  <span>成功用时</span>
                  <span className={`font-mono font-black ${C.title} text-lg`}>
                    {formatTime(finalElapsedTime || elapsedTimeRef.current)}
                  </span>
                </div>

                <div className={`flex justify-between items-center text-xs ${C.titleSub} border-t border-dashed border-gray-500/10 pt-2`}>
                  <span>历史最高连胜</span>
                  <span className="font-extrabold text-yellow-500">🔥 {bestDailyStreak} 天</span>
                </div>
              </div>

              <div className="w-full flex flex-col gap-2.5 mt-2">
                <button
                  type="button"
                  id="btn-win-review"
                  onClick={() => {
                    setShowVictoryModal(false);
                  }}
                  className={`w-full flex items-center justify-center gap-1.5 py-3.5 px-4 rounded-xl ${
                    isDarkMode ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-950/40' : 'bg-[#4C8577] hover:bg-[#3E6D62] text-white shadow-[#4C8577]/20'
                  } active:scale-95 font-bold text-xs shadow-md transition-all`}
                >
                  <Eye size={14} />
                  <span>开始复盘 (查看完整棋盘)</span>
                </button>
                
                <div className="flex gap-2.5 w-full">
                  <button
                    type="button"
                    onClick={() => {
                      setIsWon(false);
                      setShowVictoryModal(false);
                      setCurrentScreen('home');
                    }}
                    className="flex-1 py-3 px-4 rounded-xl font-bold text-xs bg-gray-500/10 hover:bg-gray-500/15 transition-all text-center"
                  >
                    返回主页
                  </button>
                  
                  <button
                    type="button"
                    id="btn-win-restart"
                    onClick={() => {
                      void startNewGame(difficulty, false);
                    }}
                    className="flex-1 py-3 px-4 rounded-xl font-bold text-xs bg-zinc-800 text-white dark:bg-zinc-700 hover:bg-zinc-900 dark:hover:bg-zinc-600 active:scale-95 transition-all border border-zinc-700/30 text-center"
                  >
                    再来一局
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================================================================== */}
      {/* 7. RULES & SOUNDS MODAL (规则与音效设置) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {isSoundSettingsOpen && (
          <motion.div
            data-modal="true"
            role="dialog"
            aria-modal="true"
            aria-labelledby="audio-settings-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 select-none"
            onClick={() => setIsSoundSettingsOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.93, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.93, y: 15 }}
              className={`${C.modalBg} rounded-3xl p-6 max-w-sm w-full shadow-2xl border flex flex-col gap-4 transition-colors duration-300`}
              onClick={e => e.stopPropagation()}
            >
              <div className="text-center space-y-1">
                <div className={`w-12 h-12 rounded-full ${C.modalIconBg} flex items-center justify-center text-xl border mx-auto shadow-inner ${C.modalIconText}`}>
                  🔊
                </div>
                <h3 id="audio-settings-title" className={`text-base font-black tracking-tight ${C.title} mt-2`}>音效与音量设置</h3>
                <p className="text-[10px] opacity-60">自定义您的沉浸式木质数独解答环境</p>
              </div>

              {/* Volume & Audio Settings (Merged & Clean) */}
              <div className={`p-3.5 rounded-2xl border ${C.topBarBg} space-y-3.5 text-xs`}>
                {/* 1. 主音量 (Master Volume) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={handleToggleMasterMute}
                      className="flex items-center gap-1.5 font-bold hover:opacity-80 transition-opacity"
                      title={audioSettings.masterMuted ? '点击取消静音' : '点击静音'}
                    >
                      {audioSettings.masterMuted ? (
                        <VolumeX size={15} className="text-red-500" />
                      ) : (
                        <Volume2 size={15} className={isDarkMode ? 'text-[#30D158]' : 'text-[#3E5C49]'} />
                      )}
                      <span>主音量</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-bold opacity-60">
                        {audioSettings.masterMuted ? '已静音' : `${Math.round((audioSettings.masterVolume ?? 1) * 100)}%`}
                      </span>
                      <button
                        type="button"
                        onClick={handleToggleMasterMute}
                        aria-pressed={audioSettings.masterMuted}
                        aria-label={audioSettings.masterMuted ? '取消主音量静音' : '静音主音量'}
                        className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all border ${
                          audioSettings.masterMuted
                            ? 'bg-red-500/10 text-red-500 border-red-500/30'
                            : 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20'
                        }`}
                      >
                        {audioSettings.masterMuted ? '已静音' : '正常'}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={audioSettings.masterMuted ? 0 : Math.round((audioSettings.masterVolume ?? 1) * 100)}
                    onChange={e => handleUpdateMasterVolume(Number(e.target.value) / 100)}
                    className="w-full h-1.5 bg-gray-300 dark:bg-zinc-700 rounded-lg appearance-none cursor-pointer accent-emerald-500 transition-all"
                    aria-label="主音量调节"
                  />
                </div>

                {/* 2. 游戏音效 (SFX) */}
                <div className="space-y-1.5 border-t border-dashed border-gray-500/10 pt-3">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={handleToggleSFX}
                      className="flex items-center gap-1.5 font-bold hover:opacity-80 transition-opacity"
                      title={audioSettings.sfxEnabled ? '点击关闭音效' : '点击开启音效'}
                    >
                      <Sparkles size={15} className={audioSettings.sfxEnabled ? 'text-amber-500' : 'text-gray-400'} />
                      <span>游戏音效 (SFX)</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-bold opacity-60">
                        {!audioSettings.sfxEnabled ? '已关闭' : `${Math.round((audioSettings.sfxVolume ?? 0.65) * 100)}%`}
                      </span>
                      <button
                        type="button"
                        onClick={handleToggleSFX}
                        aria-pressed={audioSettings.sfxEnabled}
                        aria-label={audioSettings.sfxEnabled ? '关闭游戏音效' : '开启游戏音效'}
                        className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all border ${
                          audioSettings.sfxEnabled
                            ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                            : 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20'
                        }`}
                      >
                        {audioSettings.sfxEnabled ? '已开启' : '已关闭'}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={!audioSettings.sfxEnabled ? 0 : Math.round((audioSettings.sfxVolume ?? 0.65) * 100)}
                    onChange={e => handleUpdateSFXVolume(Number(e.target.value) / 100)}
                    className="w-full h-1.5 bg-gray-300 dark:bg-zinc-700 rounded-lg appearance-none cursor-pointer accent-emerald-500 transition-all"
                    aria-label="游戏音效音量调节"
                  />
                </div>

                {/* 3. 静谧棋盘 (BGM) */}
                <div className="space-y-2 border-t border-dashed border-gray-500/10 pt-3">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={handleToggleBGM}
                      className="flex items-center gap-1.5 font-bold hover:opacity-80 transition-opacity"
                      title={audioSettings.bgmEnabled ? '点击关闭BGM' : '点击开启BGM'}
                    >
                      <Music size={15} className={audioSettings.bgmEnabled ? 'text-blue-500 dark:text-blue-400' : 'text-gray-400'} />
                      <span>静谧棋盘 (BGM)</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-bold opacity-60">
                        {!audioSettings.bgmEnabled ? '已关闭' : `${Math.round((audioSettings.bgmVolume ?? 0.18) * 100)}%`}
                      </span>
                      <button
                        type="button"
                        onClick={handleToggleBGM}
                        aria-pressed={audioSettings.bgmEnabled}
                        aria-label={audioSettings.bgmEnabled ? '关闭背景音乐' : '开启背景音乐'}
                        className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all border ${
                          audioSettings.bgmEnabled
                            ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                            : 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20'
                        }`}
                      >
                        {audioSettings.bgmEnabled ? '已开启' : '已关闭'}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={!audioSettings.bgmEnabled ? 0 : Math.round((audioSettings.bgmVolume ?? 0.18) * 100)}
                    onChange={e => handleUpdateBGMVolume(Number(e.target.value) / 100)}
                    className="w-full h-1.5 bg-gray-300 dark:bg-zinc-700 rounded-lg appearance-none cursor-pointer accent-emerald-500 transition-all"
                    aria-label="背景音乐音量调节"
                  />

                  {/* 棋盘背景曲风选项 */}
                  <div className="pt-1 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium opacity-70">棋盘背景曲风</span>
                      <span className="text-[10px] opacity-40">自适应空位密度</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { id: 'bowls' as BgmTheme, label: '空灵颂钵', desc: '和声共振' },
                        { id: 'piano' as BgmTheme, label: '钢琴 Lo-fi', desc: '温暖轻柔' },
                        { id: 'rain' as BgmTheme, label: '静谧细语', desc: '云海仙山' },
                      ].map(theme => {
                        const isCurrent = (audioSettings.bgmTheme || 'bowls') === theme.id;
                        return (
                          <button
                            key={theme.id}
                            type="button"
                            onClick={() => handleSelectBgmTheme(theme.id)}
                            className={`py-1.5 px-2 rounded-xl text-center border transition-all ${
                              isCurrent
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 font-bold shadow-sm'
                                : 'bg-zinc-500/5 border-zinc-500/15 opacity-70 hover:opacity-100 text-zinc-600 dark:text-zinc-300'
                            }`}
                          >
                            <div className="text-[11px] leading-tight">{theme.label}</div>
                            <div className="text-[9px] opacity-60 leading-tight mt-0.5">{theme.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 4. 振动触感反馈 */}
                <div className="flex items-center justify-between text-xs border-t border-dashed border-gray-500/10 pt-3">
                  <div className="flex flex-col">
                    <span className="font-bold">振动触感反馈</span>
                    <span className="text-[9px] opacity-50">落子轻震、冲突警示与完成中震</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={audioSettings.hapticsEnabled !== false}
                    aria-label="切换振动触感反馈"
                    onClick={handleToggleHaptics}
                    className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all border ${
                      audioSettings.hapticsEnabled !== false
                        ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                        : 'bg-zinc-500/10 text-zinc-500 border-zinc-500/20'
                    }`}
                  >
                    {audioSettings.hapticsEnabled !== false ? '已开启' : '已关闭'}
                  </button>
                </div>
              </div>

              {/* Close Button */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setIsSoundSettingsOpen(false)}
                  className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs ${
                    isDarkMode ? 'bg-[#30D158] text-[#1C1C1E]' : 'bg-[#4C8577] text-white'
                  } text-center shadow active:scale-95 transition-all`}
                >
                  我知道了，返回
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ==================================================================== */}
      {/* 8. CONTEXTUAL LIGHT-WEIGHT TIPS (非阻塞智能上下文轻提示) */}
      {/* ==================================================================== */}
      <AnimatePresence>
        {activeTip && (
          <motion.div
            initial={{ opacity: 0, y: 40, scale: 0.96 }}
            animate={{ 
              opacity: 1, 
              y: 0, 
              scale: 1,
              rotate: [0, -1, 1, -1, 0]
            }}
            exit={{ opacity: 0, y: 30, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 220, damping: 20 }}
            className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-40 max-w-sm w-[92%] p-4 rounded-2xl border-2 shadow-xl ${
              isDarkMode 
                ? 'bg-[#1C1C1E]/95 backdrop-blur-md border-[#30D158]/30 shadow-black/40' 
                : 'bg-[#FDFBF7]/95 backdrop-blur-md border-[#4C8577]/30 shadow-zinc-800/10'
            }`}
          >
            <div className="flex gap-3">
              <div className="flex-1 space-y-1 text-left">
                <h5 className={`text-xs font-black tracking-tight ${isDarkMode ? 'text-[#30D158]' : 'text-[#3E5C49]'}`}>
                  {activeTip.title}
                </h5>
                <p className={`text-[11px] leading-relaxed font-medium ${isDarkMode ? 'text-zinc-300' : 'text-[#48423B]'}`}>
                  {activeTip.message}
                </p>
              </div>
              
              <button
                onClick={() => handleCloseTip()}
                className={`p-1.5 rounded-lg text-[10px] font-black h-fit shrink-0 transition-all ${
                  isDarkMode 
                    ? 'bg-zinc-800 text-zinc-400 hover:text-white' 
                    : 'bg-zinc-100 text-zinc-500 hover:text-zinc-800'
                }`}
                title="关闭提示"
              >
                我知道了
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 临时的发牌动画物理层 */}
      <div id="animation-layer" className="fixed inset-0 pointer-events-none overflow-hidden z-[9999]">
        {tempCards.map(card => (
          <motion.div
            key={card.id}
            initial={{
              position: 'fixed',
              left: card.startX,
              top: card.startY,
              width: card.startWidth,
              height: card.startHeight,
              opacity: 1,
              scale: 1,
            }}
            animate={{
              left: card.targetX,
              top: card.targetY,
              width: card.targetWidth,
              height: card.targetHeight,
              scale: [1, 1.25, 1], // Simulated parabolic Z-axis movement
            }}
            transition={{
              delay: card.delay / 1000,
              duration: card.duration ?? 0.65,
              ease: [0.16, 1, 0.3, 1],
            }}
            onAnimationComplete={() => {
              handleCardLanding(card);
            }}
            className="select-none pointer-events-none"
          >
            <div className={`w-full h-full rounded-[6px] border flex items-center justify-center ${
              isDarkMode 
                ? 'bg-[#2C2C2E] border-[#3A3A3C] text-[#6BBF99] shadow-[0_4px_10px_rgba(0,0,0,0.5)]' 
                : 'bg-[#E5DFD4] border-[#C8C0B4] text-[#3E5C49] shadow-[0_4px_12px_rgba(72,66,59,0.12)]'
            }`}>
              <span
                style={{
                  fontFamily: "system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif",
                  fontSize: "clamp(1.2rem, 5.5vw, 2.5rem)"
                }}
                className="font-black leading-none"
              >
                {card.val}
              </span>
            </div>
          </motion.div>
        ))}
      </div>
      </div>
    </MotionConfig>
  );
}
