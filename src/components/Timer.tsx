import React, { useState, useEffect, useRef } from 'react';

export interface TimerProps {
  initialSeconds: number;
  isRunning: boolean;
  isPaused: boolean;
  onTick?: (seconds: number) => void;
  className?: string;
  pillBgClass?: string;
  pillTextClass?: string;
  pillDotClass?: string;
  formatTime: (seconds: number) => string;
}

export const Timer: React.FC<TimerProps> = React.memo(({
  initialSeconds,
  isRunning,
  isPaused,
  onTick,
  className = '',
  pillBgClass = '',
  pillTextClass = '',
  pillDotClass = '',
  formatTime,
}) => {
  const [seconds, setSeconds] = useState<number>(initialSeconds);
  const secondsRef = useRef<number>(initialSeconds);
  const accumulatedMsRef = useRef<number>(initialSeconds * 1000);

  // Synchronize when initialSeconds changes (e.g. new game, loading saved game)
  useEffect(() => {
    secondsRef.current = initialSeconds;
    accumulatedMsRef.current = initialSeconds * 1000;
    setSeconds(initialSeconds);
    onTick?.(initialSeconds);
  }, [initialSeconds, onTick]);

  // High-precision live interval ticker preserving sub-second remainder across pauses
  useEffect(() => {
    if (!isRunning || isPaused) return;

    const baseline = performance.now();
    const startMs = accumulatedMsRef.current;

    const interval = setInterval(() => {
      const now = performance.now();
      const totalMs = startMs + (now - baseline);
      accumulatedMsRef.current = totalMs;
      const nextSeconds = Math.floor(totalMs / 1000);

      if (nextSeconds !== secondsRef.current) {
        secondsRef.current = nextSeconds;
        setSeconds(nextSeconds);
        onTick?.(nextSeconds);
      }
    }, 250);

    return () => {
      accumulatedMsRef.current = startMs + (performance.now() - baseline);
      clearInterval(interval);
    };
  }, [initialSeconds, isRunning, isPaused, onTick]);

  return (
    <div
      data-testid="game-timer"
      role="timer"
      className={`flex items-center gap-1 sm:gap-2 ${pillBgClass} px-2 sm:px-3.5 py-1 sm:py-1.5 rounded-full border transition-all shadow-sm ${className}`}
    >
      <span className="sr-only">游戏用时 </span>
      <div className="flex flex-col items-center select-none">
        <span className={`font-mono tabular-nums whitespace-nowrap text-[10px] sm:text-xs lg:text-[10.5px] xl:text-[11.5px] font-bold ${pillTextClass} flex items-center gap-1 lg:gap-0.5 xl:gap-1`}>
          <span
            className={`w-1.5 h-1.5 shrink-0 rounded-full ${isPaused ? 'bg-amber-500 animate-pulse' : pillDotClass} transition-colors duration-300`}
            aria-hidden="true"
          />
          {formatTime(seconds)}
        </span>
      </div>
    </div>
  );
});

Timer.displayName = 'Timer';
