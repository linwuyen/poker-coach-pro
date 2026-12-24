import { GTO_RANKS, isComboInGtoRange } from '../../utils/gto';

export type GridTableSize = '6max' | '9max';

export const GRID_POSITIONS: Record<GridTableSize, string[]> = {
  '6max': ['UTG', 'HJ', 'CO', 'BTN', 'SB'],
  '9max': ['UTG', 'UTG1', 'UTG2', 'MP', 'HJ', 'CO', 'BTN', 'SB'],
};

/** 13×13 starting-hand labels: pairs on the diagonal, suited above, offsuit below. */
export function gridLabel(row: number, column: number): string {
  const high = GTO_RANKS[Math.min(row, column)];
  const low = GTO_RANKS[Math.max(row, column)];
  if (row === column) return `${high}${low}`;
  return row < column ? `${high}${low}s` : `${high}${low}o`;
}

export function allGridLabels(): string[] {
  const labels: string[] = [];
  for (let row = 0; row < 13; row += 1)
    for (let column = 0; column < 13; column += 1) labels.push(gridLabel(row, column));
  return labels;
}

export function comboCount(label: string): number {
  return label.length === 2 ? 6 : label.endsWith('s') ? 4 : 12;
}

export function targetRange(position: string, tableSize: GridTableSize): Set<string> {
  return new Set(allGridLabels().filter(label => isComboInGtoRange(label, position, tableSize)));
}

export interface RangeGridGrade {
  /** Combo-weighted share of the 1326 combos classified the same as the chart. */
  comboAccuracy: number;
  missing: string[];
  extra: string[];
  targetCombos: number;
  selectedCombos: number;
  score10: number;
  passed: boolean;
}

export const RANGE_GRID_PASS = 0.95;

export function gradeRangeGrid(selected: Iterable<string>, position: string, tableSize: GridTableSize): RangeGridGrade {
  const picked = new Set(selected);
  const target = targetRange(position, tableSize);
  const labels = allGridLabels();
  const missing = labels.filter(label => target.has(label) && !picked.has(label));
  const extra = labels.filter(label => !target.has(label) && picked.has(label));
  const wrongCombos = [...missing, ...extra].reduce((sum, label) => sum + comboCount(label), 0);
  const comboAccuracy = 1 - wrongCombos / 1326;
  const targetCombos = [...target].reduce((sum, label) => sum + comboCount(label), 0);
  const selectedCombos = labels.filter(label => picked.has(label)).reduce((sum, label) => sum + comboCount(label), 0);
  return {
    comboAccuracy,
    missing,
    extra,
    targetCombos,
    selectedCombos,
    score10: Math.max(0, Math.min(10, Math.round(comboAccuracy * 10))),
    passed: comboAccuracy >= RANGE_GRID_PASS,
  };
}

export function rangeGridScenarioId(position: string, tableSize: GridTableSize): string {
  return `range-grid:${tableSize}:${position.toUpperCase()}`;
}
