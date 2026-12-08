import { getBoxIndex } from '../sudokuCore';

export interface LogicalStep {
  technique: string;
  description: string;
  focusCells: number[]; // indices of focal cells
  highlightCells: number[]; // supporting cells
  eliminations?: { cellIndex: number; val: number }[];
  finalCell?: number;
  finalVal?: number;
}

export function isBoardValid(grid: number[]): boolean {
  for (let idx = 0; idx < 81; idx++) {
    const val = grid[idx];
    if (val === 0) continue;
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const b = getBoxIndex(r, c);
    for (let i = 0; i < 81; i++) {
      if (i !== idx && grid[i] === val) {
        const or = Math.floor(i / 9);
        const oc = i % 9;
        const ob = getBoxIndex(or, oc);
        if (or === r || oc === c || ob === b) {
          return false;
        }
      }
    }
  }
  return true;
}

/**
 * Robust Rule-Based Sudoku Solver with Logical Step Logging
 * 
 * This solver operates on candidate sets (1-9) for each cell and iteratively 
 * applies human-like Sudoku solving techniques, logging each deduction.
 */
export function solveWithLogicalSteps(initialGrid: number[], solutionGrid?: number[]): {
  solved: boolean;
  status: 'solved' | 'stuck' | 'invalid';
  steps: LogicalStep[];
  solution: number[];
} {
  const grid = [...initialGrid];
  const steps: LogicalStep[] = [];
  
  // 1. Check if the initial grid has basic rule violations
  if (!isBoardValid(grid)) {
    return {
      solved: false,
      status: 'invalid',
      steps: [],
      solution: []
    };
  }

  // 2. Reuse the already verified application solution when available.
  const providedSolution = Array.isArray(solutionGrid) &&
    solutionGrid.length === 81 &&
    solutionGrid.every((value, index) =>
      Number.isInteger(value) &&
      value >= 1 &&
      value <= 9 &&
      (grid[index] === 0 || grid[index] === value)
    ) &&
    isBoardValid(solutionGrid)
    ? [...solutionGrid]
    : null;
  const finalSolution = providedSolution ?? [...grid];
  if (!providedSolution && !solveSudokuBacktrack(finalSolution)) {
    return {
      solved: false,
      status: 'invalid',
      steps: [],
      solution: []
    };
  }
  
  // Initialize candidates (notes) for empty cells
  const candidates: Set<number>[] = Array.from({ length: 81 }, (_, idx) => {
    if (grid[idx] !== 0) return new Set<number>();
    const allowed = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const b = getBoxIndex(r, c);
    
    for (let i = 0; i < 81; i++) {
      if (grid[i] === 0) continue;
      const or = Math.floor(i / 9);
      const oc = i % 9;
      const ob = getBoxIndex(or, oc);
      if (or === r || oc === c || ob === b) {
        allowed.delete(grid[i]);
      }
    }
    return allowed;
  });

  // Helper: check if full board is solved
  const isSolved = () => grid.every(val => val !== 0);

  // House helpers: returns indices of row, column, or box
  const getRowIndices = (r: number) => Array.from({ length: 9 }, (_, c) => r * 9 + c);
  const getColIndices = (c: number) => Array.from({ length: 9 }, (_, r) => r * 9 + c);
  const getBoxIndices = (b: number) => {
    const startRow = Math.floor(b / 3) * 3;
    const startCol = (b % 3) * 3;
    const indices: number[] = [];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        indices.push((startRow + r) * 9 + (startCol + c));
      }
    }
    return indices;
  };

  const getHouseName = (type: 'row' | 'col' | 'box', num: number) => {
    if (type === 'row') return `第 ${num + 1} 行`;
    if (type === 'col') return `第 ${num + 1} 列`;
    return `第 ${num + 1} 九宫格`;
  };

  while (!isSolved()) {
    let progress = false;

    // 1. Naked Single (唯一余数)
    for (let i = 0; i < 81; i++) {
      if (grid[i] !== 0) continue;
      if (candidates[i].size === 1) {
        const val = Array.from(candidates[i])[0];
        grid[i] = val;
        candidates[i].clear();
        
        // Remove from peers
        const r = Math.floor(i / 9);
        const c = i % 9;
        const b = getBoxIndex(r, c);
        const peers = new Set<number>();
        getRowIndices(r).forEach(idx => peers.add(idx));
        getColIndices(c).forEach(idx => peers.add(idx));
        getBoxIndices(b).forEach(idx => peers.add(idx));
        peers.delete(i);
        
        const elims: { cellIndex: number; val: number }[] = [];
        peers.forEach(p => {
          if (candidates[p].has(val)) {
            candidates[p].delete(val);
            elims.push({ cellIndex: p, val });
          }
        });

        steps.push({
          technique: 'Naked Single',
          description: `唯一余数：第 ${r + 1} 行第 ${c + 1} 列的空格仅有唯一的可能数字【${val}】。通过扫描其同行、同列和同宫格，其他8个数字已被占满，故填入【${val}】。`,
          focusCells: [i],
          highlightCells: Array.from(peers).filter(p => initialGrid[p] !== 0 || grid[p] !== 0),
          eliminations: elims,
          finalCell: i,
          finalVal: val
        });
        progress = true;
        break;
      }
    }
    if (progress) continue;

    // 2. Hidden Single (隐蔽唯一数)
    // Check Rows, Cols, Boxes
    const houseTypes: ('row' | 'col' | 'box')[] = ['row', 'col', 'box'];
    for (const hType of houseTypes) {
      if (progress) break;
      for (let hIdx = 0; hIdx < 9; hIdx++) {
        if (progress) break;
        const indices = hType === 'row' ? getRowIndices(hIdx) : hType === 'col' ? getColIndices(hIdx) : getBoxIndices(hIdx);
        
        // Count frequencies of each candidate in this house
        const frequencies = Array(10).fill(0).map(() => [] as number[]);
        indices.forEach(idx => {
          if (grid[idx] === 0) {
            candidates[idx].forEach(val => {
              frequencies[val].push(idx);
            });
          }
        });

        for (let num = 1; num <= 9; num++) {
          if (frequencies[num].length === 1) {
            const idx = frequencies[num][0];
            const r = Math.floor(idx / 9);
            const c = idx % 9;
            const b = getBoxIndex(r, c);
            
            grid[idx] = num;
            candidates[idx].clear();
            
            // Eliminate from peers in other houses
            const peers = new Set<number>();
            getRowIndices(r).forEach(p => peers.add(p));
            getColIndices(c).forEach(p => peers.add(p));
            getBoxIndices(b).forEach(p => peers.add(p));
            peers.delete(idx);
            
            const elims: { cellIndex: number; val: number }[] = [];
            peers.forEach(p => {
              if (candidates[p].has(num)) {
                candidates[p].delete(num);
                elims.push({ cellIndex: p, val: num });
              }
            });

            steps.push({
              technique: 'Hidden Single',
              description: `隐蔽唯一数：在${getHouseName(hType, hIdx)}中，数字【${num}】只能填在第 ${r + 1} 行第 ${c + 1} 列，其他空格都已被排斥该数字。`,
              focusCells: [idx],
              highlightCells: indices.filter(x => x !== idx && (grid[x] !== 0 || initialGrid[x] !== 0)),
              eliminations: elims,
              finalCell: idx,
              finalVal: num
            });
            progress = true;
            break;
          }
        }
      }
    }
    if (progress) continue;

    // 3. Locked Candidates (基础区块排除 - Pointing)
    for (let b = 0; b < 9; b++) {
      if (progress) break;
      const boxIndices = getBoxIndices(b);
      for (let num = 1; num <= 9; num++) {
        const cellsWithNum = boxIndices.filter(idx => grid[idx] === 0 && candidates[idx].has(num));
        if (cellsWithNum.length >= 2 && cellsWithNum.length <= 3) {
          const rows = new Set(cellsWithNum.map(idx => Math.floor(idx / 9)));
          const cols = new Set(cellsWithNum.map(idx => idx % 9));
          
          if (rows.size === 1) {
            const r = Array.from(rows)[0];
            const rowIndices = getRowIndices(r);
            const elims: { cellIndex: number; val: number }[] = [];
            
            rowIndices.forEach(idx => {
              if (getBoxIndex(r, idx % 9) !== b && candidates[idx].has(num)) {
                candidates[idx].delete(num);
                elims.push({ cellIndex: idx, val: num });
              }
            });
            
            if (elims.length > 0) {
              steps.push({
                technique: 'Locked Candidates',
                description: `基础区块排除 (Pointing)：在第 ${b + 1} 九宫格中，数字【${num}】的所有可能候选位置都局限在第 ${r + 1} 行。因此，第 ${r + 1} 行中该九宫格以外的其他空格必定不能填入【${num}】。`,
                focusCells: cellsWithNum,
                highlightCells: boxIndices.filter(idx => grid[idx] !== 0),
                eliminations: elims
              });
              progress = true;
              break;
            }
          } else if (cols.size === 1) {
            const c = Array.from(cols)[0];
            const colIndices = getColIndices(c);
            const elims: { cellIndex: number; val: number }[] = [];
            
            colIndices.forEach(idx => {
              if (getBoxIndex(Math.floor(idx / 9), c) !== b && candidates[idx].has(num)) {
                candidates[idx].delete(num);
                elims.push({ cellIndex: idx, val: num });
              }
            });
            
            if (elims.length > 0) {
              steps.push({
                technique: 'Locked Candidates',
                description: `基础区块排除 (Pointing)：在第 ${b + 1} 九宫格中，数字【${num}】的所有可能候选位置都局限在第 ${c + 1} 列。因此，第 ${c + 1} 列中该九宫格以外的其他空格必定不能填入【${num}】。`,
                focusCells: cellsWithNum,
                highlightCells: boxIndices.filter(idx => grid[idx] !== 0),
                eliminations: elims
              });
              progress = true;
              break;
            }
          }
        }
      }
    }
    if (progress) continue;

    // 4. Naked Pairs (显性数对)
    for (const hType of houseTypes) {
      if (progress) break;
      for (let hIdx = 0; hIdx < 9; hIdx++) {
        if (progress) break;
        const indices = hType === 'row' ? getRowIndices(hIdx) : hType === 'col' ? getColIndices(hIdx) : getBoxIndices(hIdx);
        const pairs = indices.filter(idx => grid[idx] === 0 && candidates[idx].size === 2);
        
        for (let i = 0; i < pairs.length; i++) {
          for (let j = i + 1; j < pairs.length; j++) {
            const c1 = pairs[i];
            const c2 = pairs[j];
            const s1 = candidates[c1];
            const s2 = candidates[c2];
            
            const arr1 = Array.from(s1);
            if (s2.has(arr1[0]) && s2.has(arr1[1])) {
              // Found a Naked Pair!
              const elims: { cellIndex: number; val: number }[] = [];
              indices.forEach(idx => {
                if (idx !== c1 && idx !== c2 && grid[idx] === 0) {
                  arr1.forEach(val => {
                    if (candidates[idx].has(val)) {
                      candidates[idx].delete(val);
                      elims.push({ cellIndex: idx, val });
                    }
                  });
                }
              });
              
              if (elims.length > 0) {
                steps.push({
                  technique: 'Naked Pair',
                  description: `显性数对：在${getHouseName(hType, hIdx)}中，第 ${Math.floor(c1 / 9) + 1} 行第 ${(c1 % 9) + 1} 列和第 ${Math.floor(c2 / 9) + 1} 行第 ${(c2 % 9) + 1} 列两空格的候选数均为【${arr1[0]}, ${arr1[1]}】。这表明它们必占这两个数，因此可以将该单元格的其他空格中的【${arr1[0]}, ${arr1[1]}】安全排除。`,
                  focusCells: [c1, c2],
                  highlightCells: indices.filter(idx => idx !== c1 && idx !== c2 && grid[idx] !== 0),
                  eliminations: elims
                });
                progress = true;
                break;
              }
            }
          }
          if (progress) break;
        }
      }
    }
    if (progress) continue;

    // 5. X-Wing
    for (let num = 1; num <= 9; num++) {
      if (progress) break;
      // Row-based X-Wing
      const rowMatches: { r: number; cols: number[] }[] = [];
      for (let r = 0; r < 9; r++) {
        const matchingCols = getRowIndices(r).filter(idx => grid[idx] === 0 && candidates[idx].has(num)).map(idx => idx % 9);
        if (matchingCols.length === 2) {
          rowMatches.push({ r, cols: matchingCols });
        }
      }
      
      for (let i = 0; i < rowMatches.length; i++) {
        for (let j = i + 1; j < rowMatches.length; j++) {
          const r1 = rowMatches[i].r;
          const r2 = rowMatches[j].r;
          const cols1 = rowMatches[i].cols;
          const cols2 = rowMatches[j].cols;
          
          if (cols1[0] === cols2[0] && cols1[1] === cols2[1]) {
            const c1 = cols1[0];
            const c2 = cols1[1];
            
            // We have an X-Wing! Let's eliminate 'num' from columns c1 and c2 in other rows
            const elims: { cellIndex: number; val: number }[] = [];
            for (let r = 0; r < 9; r++) {
              if (r !== r1 && r !== r2) {
                const idx1 = r * 9 + c1;
                const idx2 = r * 9 + c2;
                if (grid[idx1] === 0 && candidates[idx1].has(num)) {
                  candidates[idx1].delete(num);
                  elims.push({ cellIndex: idx1, val: num });
                }
                if (grid[idx2] === 0 && candidates[idx2].has(num)) {
                  candidates[idx2].delete(num);
                  elims.push({ cellIndex: idx2, val: num });
                }
              }
            }
            
            if (elims.length > 0) {
              steps.push({
                technique: 'X-Wing',
                description: `高阶技法 X-Wing：数字【${num}】在第 ${r1 + 1} 行和第 ${r2 + 1} 行中仅能填在第 ${c1 + 1} 列和第 ${c2 + 1} 列。这四个顶点形成了一个锁定矩形。我们可以由此排除这两列在其他行中的所有候选数【${num}】。`,
                focusCells: [r1 * 9 + c1, r1 * 9 + c2, r2 * 9 + c1, r2 * 9 + c2],
                highlightCells: [],
                eliminations: elims
              });
              progress = true;
              break;
            }
          }
        }
        if (progress) break;
      }
      if (progress) break;

      // Column-based X-Wing
      const colMatches: { c: number; rows: number[] }[] = [];
      for (let c = 0; c < 9; c++) {
        const matchingRows = getColIndices(c)
          .filter(idx => grid[idx] === 0 && candidates[idx].has(num))
          .map(idx => Math.floor(idx / 9));
        if (matchingRows.length === 2) {
          colMatches.push({ c, rows: matchingRows });
        }
      }

      for (let i = 0; i < colMatches.length; i++) {
        for (let j = i + 1; j < colMatches.length; j++) {
          const c1 = colMatches[i].c;
          const c2 = colMatches[j].c;
          const rows1 = colMatches[i].rows;
          const rows2 = colMatches[j].rows;

          if (rows1[0] === rows2[0] && rows1[1] === rows2[1]) {
            const r1 = rows1[0];
            const r2 = rows1[1];
            const elims: { cellIndex: number; val: number }[] = [];
            for (let c = 0; c < 9; c++) {
              if (c !== c1 && c !== c2) {
                const idx1 = r1 * 9 + c;
                const idx2 = r2 * 9 + c;
                if (grid[idx1] === 0 && candidates[idx1].has(num)) {
                  candidates[idx1].delete(num);
                  elims.push({ cellIndex: idx1, val: num });
                }
                if (grid[idx2] === 0 && candidates[idx2].has(num)) {
                  candidates[idx2].delete(num);
                  elims.push({ cellIndex: idx2, val: num });
                }
              }
            }

            if (elims.length > 0) {
              steps.push({
                technique: 'X-Wing',
                description: `高阶技法 X-Wing：数字【${num}】在第 ${c1 + 1} 列和第 ${c2 + 1} 列中仅能填在第 ${r1 + 1} 行和第 ${r2 + 1} 行。这四个顶点形成了一个锁定矩形。我们可以由此排除这两行在其他列中的所有候选数【${num}】。`,
                focusCells: [r1 * 9 + c1, r1 * 9 + c2, r2 * 9 + c1, r2 * 9 + c2],
                highlightCells: [],
                eliminations: elims
              });
              progress = true;
              break;
            }
          }
        }
        if (progress) break;
      }
    }
    if (progress) continue;

    if (!progress) {
      break; // Stuck, no human-like steps possible
    }
  }

  const solved = isSolved();
  return {
    solved,
    status: solved ? 'solved' : 'stuck',
    steps,
    solution: finalSolution
  };
}

const ALL_DIGITS_MASK = 0x1ff;
const MAX_BACKTRACK_NODES = 500_000;

function countBits(mask: number): number {
  let count = 0;
  let value = mask;
  while (value !== 0) {
    value &= value - 1;
    count++;
  }
  return count;
}

/**
 * Bitmask + MRV Backtracking Solver with bounded search budget.
 */
function solveSudokuBacktrack(grid: number[], maxNodes: number = MAX_BACKTRACK_NODES): boolean {
  if (grid.length !== 81) return false;
  const rowMasks = Array<number>(9).fill(0);
  const colMasks = Array<number>(9).fill(0);
  const boxMasks = Array<number>(9).fill(0);
  const emptyCells: number[] = [];

  for (let idx = 0; idx < 81; idx++) {
    const val = grid[idx];
    if (!Number.isInteger(val) || val < 0 || val > 9) return false;
    if (val === 0) {
      emptyCells.push(idx);
      continue;
    }
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const b = getBoxIndex(r, c);
    const bit = 1 << (val - 1);
    if ((rowMasks[r] & bit) || (colMasks[c] & bit) || (boxMasks[b] & bit)) {
      return false;
    }
    rowMasks[r] |= bit;
    colMasks[c] |= bit;
    boxMasks[b] |= bit;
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
      const b = getBoxIndex(r, c);
      const candidates = ALL_DIGITS_MASK & ~(rowMasks[r] | colMasks[c] | boxMasks[b]);
      const cCount = countBits(candidates);
      if (cCount < bestCount) {
        bestPos = pos;
        bestCount = cCount;
        if (cCount <= 1) break;
      }
    }

    if (bestCount === 0) return false;

    [emptyCells[depth], emptyCells[bestPos]] = [emptyCells[bestPos], emptyCells[depth]];
    const idx = emptyCells[depth];
    const r = Math.floor(idx / 9);
    const c = idx % 9;
    const b = getBoxIndex(r, c);
    let candidates = ALL_DIGITS_MASK & ~(rowMasks[r] | colMasks[c] | boxMasks[b]);

    while (candidates !== 0) {
      const bit = candidates & -candidates;
      candidates ^= bit;
      grid[idx] = 32 - Math.clz32(bit);
      rowMasks[r] |= bit;
      colMasks[c] |= bit;
      boxMasks[b] |= bit;

      if (search(depth + 1)) return true;

      grid[idx] = 0;
      rowMasks[r] ^= bit;
      colMasks[c] ^= bit;
      boxMasks[b] ^= bit;
    }

    [emptyCells[depth], emptyCells[bestPos]] = [emptyCells[bestPos], emptyCells[depth]];
    return false;
  };

  return search(0);
}
