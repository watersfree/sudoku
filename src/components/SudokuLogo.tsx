import React from 'react';

interface SudokuLogoProps {
  isDarkMode: boolean;
  className?: string;
}

export const SudokuLogo: React.FC<SudokuLogoProps> = ({ isDarkMode, className = 'w-8 h-8' }) => {
  // Define premium colors matching the app's theme
  const colors = isDarkMode
    ? {
        boardBg: '#2C2C2E',
        boardBorder: '#3A3A3C',
        cellBg: '#1C1C1E',
        cellBorder: '#2D2D2F',
        numColor: '#E5E5EA',
        centerBg: '#222224',
        centerNumColor: '#E5C158', // Beautiful gold accent for central 5
        centerCircle: '#E5C158',
      }
    : {
        boardBg: '#E5DFD4',
        boardBorder: '#C8C0B4',
        cellBg: '#FFFDF9',
        cellBorder: '#EADFC9',
        numColor: '#48423B',
        centerBg: '#F3EDE0',
        centerNumColor: '#B5893D', // Elegant warm gold/brown for central 5
        centerCircle: '#B5893D',
      };

  return (
    <svg
      viewBox="0 0 100 100"
      className={`${className} select-none`}
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* 1. Main outer card wrapper */}
      <rect
        x="2"
        y="2"
        width="96"
        height="96"
        rx="18"
        ry="18"
        fill={colors.boardBg}
        stroke={colors.boardBorder}
        strokeWidth="2.5"
      />

      {/* 2. 3x3 Grid Cells */}
      {/* Row 1 */}
      <rect x="6" y="6" width="26" height="26" rx="5" ry="5" fill={colors.cellBg} stroke={colors.cellBorder} strokeWidth="1" />
      <rect x="37" y="6" width="26" height="26" rx="5" ry="5" fill={colors.cellBg} stroke={colors.cellBorder} strokeWidth="1" />
      <rect x="68" y="6" width="26" height="26" rx="5" ry="5" fill={colors.cellBg} stroke={colors.cellBorder} strokeWidth="1" />

      {/* Row 2 */}
      <rect x="6" y="37" width="26" height="26" rx="5" ry="5" fill={colors.cellBg} stroke={colors.cellBorder} strokeWidth="1" />
      <rect x="37" y="37" width="26" height="26" rx="5" ry="5" fill={colors.centerBg} stroke={colors.cellBorder} strokeWidth="1" />
      <rect x="68" y="37" width="26" height="26" rx="5" ry="5" fill={colors.cellBg} stroke={colors.cellBorder} strokeWidth="1" />

      {/* Row 3 */}
      <rect x="6" y="68" width="26" height="26" rx="5" ry="5" fill={colors.cellBg} stroke={colors.cellBorder} strokeWidth="1" />
      <rect x="37" y="68" width="26" height="26" rx="5" ry="5" fill={colors.cellBg} stroke={colors.cellBorder} strokeWidth="1" />
      <rect x="68" y="68" width="26" height="26" rx="5" ry="5" fill={colors.cellBg} stroke={colors.cellBorder} strokeWidth="1" />

      {/* 3. Grid Numbers (Arranged in classic Magic Square order) */}
      <g
        fontFamily="'Inter', -apple-system, sans-serif"
        fontSize="14"
        fontWeight="800"
        textAnchor="middle"
        dominantBaseline="central"
      >
        {/* Row 1 */}
        <text x="19" y="19" fill={colors.numColor}>4</text>
        <text x="50" y="19" fill={colors.numColor}>9</text>
        <text x="81" y="19" fill={colors.numColor}>2</text>

        {/* Row 2 */}
        <text x="19" y="50" fill={colors.numColor}>3</text>
        <text x="50" y="50" fill={colors.centerNumColor}>5</text>
        <text x="81" y="50" fill={colors.numColor}>7</text>

        {/* Row 3 */}
        <text x="19" y="81" fill={colors.numColor}>8</text>
        <text x="50" y="81" fill={colors.numColor}>1</text>
        <text x="81" y="81" fill={colors.numColor}>6</text>
      </g>

      {/* 4. Golden Ring around the center number 5 */}
      <circle
        cx="50"
        cy="50"
        r="10.5"
        fill="none"
        stroke={colors.centerCircle}
        strokeWidth="1.2"
        opacity="0.85"
      />
    </svg>
  );
};
