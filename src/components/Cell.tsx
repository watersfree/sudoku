import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Cell as CellType } from '../sudokuCore';

export interface CellThemeStyles {
  givenText: string;
  conflictText: string;
  placedText: string;
  noteText: string;
}

export interface CellProps {
  idx: number;
  cell: CellType;
  isSelected: boolean;
  highlightClass: string;
  innerClass: string;
  isSameAsSelectedVal: boolean;
  themeStyles: CellThemeStyles;
  tabIndex: number;
  onClick: (idx: number) => void;
  onDoubleClick?: (idx: number) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, idx: number) => void;
  // Dynamic motion & feedback flags
  isShaking?: boolean;
  isConflictSource?: boolean;
  isSweepPulse?: boolean;
  sweepDelay?: number;
  isOnboardingTarget?: boolean;
  isHintTarget?: boolean;
  isHintDimmed?: boolean;
  showStrokeOfGenius?: boolean;
  victoryStyle?: 'genius' | 'kintsugi' | 'chain';
  manhattanDist?: number;
  isPeer?: boolean;
  targetRow?: number;
  targetCol?: number;
  isLanded?: boolean;
  isVanished?: boolean;
  isRewindingVanish?: boolean;
}

const CellBase: React.FC<CellProps> = ({
  idx,
  cell,
  isSelected,
  highlightClass,
  innerClass,
  isSameAsSelectedVal,
  themeStyles,
  tabIndex,
  onClick,
  onDoubleClick,
  onKeyDown,
  isShaking = false,
  isConflictSource = false,
  isSweepPulse = false,
  sweepDelay = 0,
  isOnboardingTarget = false,
  isHintTarget = false,
  isHintDimmed = false,
  showStrokeOfGenius = false,
  victoryStyle = 'genius',
  manhattanDist = 0,
  isPeer = false,
  targetRow = 0,
  targetCol = 0,
  isLanded = false,
  isVanished = false,
  isRewindingVanish = false,
}) => {
  return (
    <motion.button
      type="button"
      role="gridcell"
      data-cell-index={idx}
      id={`cell-${cell.row}-${cell.col}`}
      tabIndex={tabIndex}
      onKeyDown={event => onKeyDown(event, idx)}
      aria-selected={isSelected}
      aria-label={`第 ${cell.row + 1} 行第 ${cell.col + 1} 列，${
        cell.val !== 0
          ? `数字 ${cell.val}${cell.isGiven ? '，题目给定' : '，可编辑'}`
          : cell.notes.length > 0
            ? `空格，候选数 ${cell.notes.join('、')}`
            : '空格，可编辑'
      }${cell.hasConflict ? '，存在冲突' : ''}`}
      onClick={() => onClick(idx)}
      onDoubleClick={() => onDoubleClick?.(idx)}
      animate={isShaking ? { x: [0, -6, 6, -4, 4, -2, 2, 0] } : { x: 0 }}
      transition={{ duration: 0.24, ease: "easeInOut" }}
      className={`relative aspect-square flex items-center justify-center cursor-pointer appearance-none border-0 transition-[background-color,border-color,opacity] ${isSelected ? 'duration-75' : 'duration-150'} p-[2.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:z-20 ${highlightClass} ${isHintDimmed ? 'opacity-35' : 'opacity-100'}`}
    >
      {/* 💡 Spotlight breathing highlight: breathes twice and settles */}
      {isHintTarget && (
        <motion.div
          className="absolute inset-0 pointer-events-none rounded-[8px] border-2 border-sky-400 shadow-[0_0_16px_rgba(56,189,248,0.7)] z-25"
          initial={{ scale: 0.96, opacity: 0 }}
          animate={{
            scale: [0.96, 1.08, 0.98, 1.08, 1.0],
            opacity: [0, 1, 0.7, 1, 0.95],
          }}
          transition={{
            duration: 1.4,
            times: [0, 0.25, 0.5, 0.75, 1],
            ease: "easeInOut",
          }}
        />
      )}
      {/* 🎓 Onboarding Cell Highlight (pure transform & opacity for smooth 60fps) */}
      {isOnboardingTarget && (
        <div className="absolute inset-0 pointer-events-none z-30">
          <div className="absolute inset-0 border-[3px] border-emerald-500 rounded-[10px]" />
          <motion.div
            className="absolute inset-0 border-[2px] border-emerald-400 rounded-[10px]"
            animate={{
              scale: [1, 1.25],
              opacity: [0.75, 0]
            }}
            transition={{
              duration: 1.4,
              repeat: Infinity,
              ease: "easeOut"
            }}
          />
        </div>
      )}

      {/* 💥 Conflict Source Flash (shows who conflicts with whom) */}
      {isConflictSource && (
        <motion.div
          className="absolute inset-0 border-2 border-rose-500 rounded-[6px] pointer-events-none z-20"
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: [0, 0.9, 0.4, 0.8, 0], scale: [0.95, 1.05, 1, 1.03, 1] }}
          transition={{ duration: 0.6, ease: "easeOut" }}
        />
      )}

      {/* 🌟 Unit completion sweep wave (Manhattan distance staggered 30ms pulse) */}
      {isSweepPulse && (
        <motion.div
          className="absolute inset-0 bg-amber-400/35 border border-amber-300 rounded-[6px] pointer-events-none z-15"
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: [0, 0.85, 0], scale: [0.92, 1.05, 1] }}
          transition={{ duration: 0.38, delay: sweepDelay, ease: "easeOut" }}
        />
      )}

      {/* Wave 2: Backdrop logic lighting matching selected style */}
      {showStrokeOfGenius && (
        victoryStyle === 'genius' ? (
          <motion.div
            className="absolute inset-0 pointer-events-none rounded-[6px] z-10"
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{
              opacity: [0, 0.65, 0.65, 0],
              scale: [0.92, 1, 1, 0.92]
            }}
            transition={{
              duration: 0.9,
              delay: 0.35 + manhattanDist * 0.08,
              ease: [0.16, 1, 0.3, 1]
            }}
            style={{
              background: 'rgba(217, 119, 6, 0.35)',
              boxShadow: 'inset 0 0 10px rgba(251, 191, 36, 0.7), 0 0 8px rgba(245, 158, 11, 0.35)'
            }}
          />
        ) : victoryStyle === 'kintsugi' ? (
          <motion.div
            className="absolute inset-0 pointer-events-none rounded-[6px] z-10 overflow-hidden"
            initial={{ opacity: 0 }}
            animate={{
              opacity: [0, 0.85, 0.85, 0]
            }}
            transition={{
              duration: 1.1,
              delay: 0.35 + manhattanDist * 0.08,
              ease: "easeOut"
            }}
          >
            {/* 1. 边缘暗金/琥珀 */}
            <motion.div 
              className="absolute inset-0 bg-gradient-to-br from-amber-900/60 via-amber-700/40 to-amber-950/60"
              initial={{ scale: 0.1 }}
              animate={{ scale: 1 }}
              transition={{ duration: 0.9, delay: 0.35 + manhattanDist * 0.08, ease: "easeOut" }}
            />
            {/* 2. 中层暖金 */}
            <motion.div 
              className="absolute inset-[3px] bg-gradient-to-br from-amber-400/50 via-amber-500/30 to-amber-600/10 rounded-[4px] shadow-[inset_0_0_8px_rgba(251,191,36,0.6)]"
              initial={{ scale: 0.1 }}
              animate={{ scale: 1 }}
              transition={{ duration: 0.7, delay: 0.42 + manhattanDist * 0.08, ease: "easeOut" }}
            />
            {/* 3. 核心白金 */}
            <motion.div 
              className="absolute inset-[8px] bg-white/70 rounded-[3px] shadow-[0_0_10px_#fff]"
              initial={{ scale: 0.1 }}
              animate={{ scale: 1 }}
              transition={{ duration: 0.5, delay: 0.5 + manhattanDist * 0.08, ease: "easeOut" }}
            />
          </motion.div>
        ) : victoryStyle === 'chain' ? (() => {
          const delay = isPeer
            ? 0.05 + Math.max(Math.abs(cell.row - targetRow), Math.abs(cell.col - targetCol)) * 0.05
            : 0.35 + Math.min(Math.abs(cell.row - targetRow), Math.abs(cell.col - targetCol)) * 0.12;

          const bgColor = isPeer ? 'rgba(245, 158, 11, 0.45)' : 'rgba(217, 119, 6, 0.2)';
          const shadowColor = isPeer ? 'rgba(251, 191, 36, 0.8)' : 'rgba(217, 119, 6, 0.45)';

          return (
            <motion.div
              className="absolute inset-0 pointer-events-none rounded-[6px] z-10"
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{
                opacity: isPeer ? [0, 0.85, 0.6, 0] : [0, 0.6, 0.3, 0],
                scale: isPeer ? [0.85, 1.04, 1, 0.96] : [0.85, 1, 0.96, 0.92]
              }}
              transition={{
                duration: isPeer ? 0.75 : 0.95,
                delay: delay,
                ease: "easeInOut"
              }}
              style={{
                background: bgColor,
                boxShadow: `inset 0 0 12px ${shadowColor}, 0 0 6px ${shadowColor}`
              }}
            />
          );
        })() : null
      )}

      {/* Card landing splash rings */}
      {isLanded && victoryStyle === 'chain' && (
        <motion.div
          className="absolute inset-0 border-2 border-amber-400 rounded-[6px] pointer-events-none z-15"
          initial={{ scale: 0.7, opacity: 1 }}
          animate={{ scale: 1.45, opacity: 0 }}
          transition={{ duration: 0.42, ease: "easeOut" }}
        />
      )}
      {isLanded && victoryStyle === 'kintsugi' && (
        <motion.div
          className="absolute inset-0 rounded-[6px] pointer-events-none z-15"
          initial={{ scale: 0.5, opacity: 0.8, backgroundColor: 'rgba(251, 191, 36, 0.5)' }}
          animate={{ scale: 1.3, opacity: 0, backgroundColor: 'rgba(217, 119, 6, 0)' }}
          transition={{ duration: 0.55, ease: "easeOut" }}
        />
      )}

      {/* Inner display structure */}
      <div className={`relative w-full h-full rounded-[6px] border flex items-center justify-center transition-[background-color,border-color,transform,opacity] ${isSelected ? 'duration-75' : 'duration-150'} ${
        isVanished ? 'scale-0 opacity-0' : isRewindingVanish ? 'scale-75 opacity-0' : isLanded ? 'animate-cell-bounce' : 'scale-100 opacity-100'
      } ${innerClass}`}>
        {/* Non-color conflict shape indicator for color-vision accessibility */}
        {cell.val !== 0 && cell.hasConflict && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-0.5 top-0.5 z-20 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-rose-600 text-[9px] font-black leading-none text-white shadow-xs"
          >
            !
          </span>
        )}

        {/* Custom marks for hints and answer assistance during replay */}
        {cell.isHintPlayed && (
          <div className="absolute inset-0 border-2 border-emerald-500/80 rounded-[6px] pointer-events-none z-20 animate-pulse shadow-[0_0_8px_rgba(16,185,129,0.4)]">
            <div className="absolute top-0 right-0 w-2.5 h-2.5 bg-emerald-500 rounded-bl-[4px]" />
          </div>
        )}
        {cell.isAnswerAssistancePlayed && (
          <div className="absolute inset-0 border-2 border-fuchsia-500/80 rounded-[6px] pointer-events-none z-20 animate-pulse shadow-[0_0_8px_rgba(217,70,239,0.4)]">
            <div className="absolute top-0 right-0 w-2.5 h-2.5 bg-fuchsia-500 rounded-bl-[4px]" />
          </div>
        )}

        {/* Number entry with Spring landing / Erase scaling / Notes fade */}
        <AnimatePresence mode="wait">
          {cell.val !== 0 ? (() => {
            const isErrorInput = !cell.isGiven && cell.hasConflict;
            return (
              <motion.span
                key={`val-${cell.val}`}
                initial={{ scale: 0.85, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.8, opacity: 0 }}
                transition={{ type: "spring", stiffness: 600, damping: 30 }}
                style={{
                  fontFamily: "system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif",
                  fontSize: "clamp(1.1rem, 5.2cqi, 2.6rem)",
                  ...(isErrorInput ? {
                    filter: 'drop-shadow(0 0 2px rgba(255, 105, 97, 0.4))',
                  } : {}),
                }}
                className={`font-black leading-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 select-none ${
                  cell.isGoldenResidue
                    ? 'text-amber-500 font-extrabold z-10 drop-shadow-[0_0_5px_rgba(245,158,11,0.5)] dark:text-amber-400'
                    : cell.isAnswerAssistancePlayed
                    ? 'text-fuchsia-500/60 dark:text-fuchsia-400/50 line-through decoration-fuchsia-500/30'
                    : cell.isGiven
                    ? themeStyles.givenText
                    : isErrorInput
                    ? `${themeStyles.conflictText}`
                    : themeStyles.placedText
                } ${
                  cell.val !== 0 && !cell.isGoldenResidue && isSameAsSelectedVal
                    ? isErrorInput
                      ? 'scale-[1.08] font-black z-10'
                      : 'text-[#3E5C49] dark:text-[#30D158] scale-[1.08] font-black z-10 drop-shadow-[0_0_5px_rgba(62,92,73,0.35)] dark:drop-shadow-[0_0_6px_rgba(48,209,88,0.4)]'
                    : ''
                }`}
              >
                {cell.val}
              </motion.span>
            );
          })() : cell.notes.length > 0 ? (
            <motion.div
              key="notes"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="grid grid-cols-3 grid-rows-3 w-full h-full p-[3px] gap-[1px] select-none"
            >
              {Array.from({ length: 9 }, (_, k) => k + 1).map(val => (
                <div
                  key={val}
                  style={{
                    fontFamily: "system-ui, -apple-system, 'Segoe UI', 'Microsoft YaHei', sans-serif",
                    fontSize: "clamp(0.58rem, 1.85cqi, 0.98rem)"
                  }}
                  className={`flex items-center justify-center leading-none font-black ${cell.notes.includes(val) ? themeStyles.noteText : 'text-transparent'} transition-colors duration-150`}
                >
                  {val}
                </div>
              ))}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </motion.button>
  );
};

function areCellPropsEqual(prev: CellProps, next: CellProps): boolean {
  if (prev.idx !== next.idx) return false;
  if (prev.onClick !== next.onClick) return false;
  if (prev.onDoubleClick !== next.onDoubleClick) return false;
  if (prev.onKeyDown !== next.onKeyDown) return false;
  if (prev.isSelected !== next.isSelected) return false;
  if (prev.highlightClass !== next.highlightClass) return false;
  if (prev.innerClass !== next.innerClass) return false;
  if (prev.isSameAsSelectedVal !== next.isSameAsSelectedVal) return false;
  if (prev.tabIndex !== next.tabIndex) return false;
  if (prev.isShaking !== next.isShaking) return false;
  if (prev.isConflictSource !== next.isConflictSource) return false;
  if (prev.isSweepPulse !== next.isSweepPulse) return false;
  if (prev.sweepDelay !== next.sweepDelay) return false;
  if (prev.isOnboardingTarget !== next.isOnboardingTarget) return false;
  if (prev.isHintTarget !== next.isHintTarget) return false;
  if (prev.isHintDimmed !== next.isHintDimmed) return false;
  if (prev.showStrokeOfGenius !== next.showStrokeOfGenius) return false;
  if (prev.victoryStyle !== next.victoryStyle) return false;
  if (prev.isPeer !== next.isPeer) return false;
  if (prev.isLanded !== next.isLanded) return false;
  if (prev.isVanished !== next.isVanished) return false;
  if (prev.isRewindingVanish !== next.isRewindingVanish) return false;
  if (
    prev.targetRow !== next.targetRow ||
    prev.targetCol !== next.targetCol ||
    prev.manhattanDist !== next.manhattanDist
  ) {
    return false;
  }

  // Compare theme styles
  if (
    prev.themeStyles.givenText !== next.themeStyles.givenText ||
    prev.themeStyles.conflictText !== next.themeStyles.conflictText ||
    prev.themeStyles.placedText !== next.themeStyles.placedText ||
    prev.themeStyles.noteText !== next.themeStyles.noteText
  ) {
    return false;
  }

  // Compare cell content
  const pc = prev.cell;
  const nc = next.cell;
  if (
    pc.val !== nc.val ||
    pc.isGiven !== nc.isGiven ||
    pc.hasConflict !== nc.hasConflict ||
    pc.isGoldenResidue !== nc.isGoldenResidue ||
    pc.isHintPlayed !== nc.isHintPlayed ||
    pc.isAnswerAssistancePlayed !== nc.isAnswerAssistancePlayed
  ) {
    return false;
  }
  if (pc.notes.length !== nc.notes.length) return false;
  for (let i = 0; i < pc.notes.length; i++) {
    if (pc.notes[i] !== nc.notes[i]) return false;
  }

  return true;
}

export const CellComponent = React.memo(CellBase, areCellPropsEqual);
CellComponent.displayName = 'CellComponent';
