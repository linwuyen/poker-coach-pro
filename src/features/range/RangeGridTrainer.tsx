import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Grid3x3, RotateCcw, XCircle } from 'lucide-react';
import { HistoryItem } from '../../types';
import { currentDueReviews, makeMasteryKey } from '../../learning-engine';
import { createAttemptId, getReviewSchedule } from '../../utils/history';
import { GTO_RANKS } from '../../utils/gto';
import {
  gradeRangeGrid,
  GRID_POSITIONS,
  gridLabel,
  GridTableSize,
  RangeGridGrade,
  RANGE_GRID_PASS,
  rangeGridScenarioId,
  targetRange,
} from './rangeGrid';

/**
 * Paint a whole opening range on the 13×13 grid and compare it with the chart in one go:
 * one question covers all 1326 combos instead of one hand at a time.
 */
export function RangeGridTrainer({
  history,
  onRecord,
  onExit,
  defaultTableSize = '6max',
}: {
  history: HistoryItem[];
  onRecord: (item: HistoryItem) => void;
  onExit: () => void;
  defaultTableSize?: GridTableSize;
}) {
  const [tableSize, setTableSize] = useState<GridTableSize>(defaultTableSize);
  const duePositions = useMemo(
    () =>
      new Set(
        currentDueReviews(history)
          .filter(item => item.trainingType === 'gto' && item.scenarioId.startsWith(`range-grid:${tableSize}:`))
          .map(item => item.scenarioId.split(':')[2]),
      ),
    [history, tableSize],
  );
  const [position, setPosition] = useState<string>(
    () => GRID_POSITIONS[defaultTableSize].find(pos => duePositions.has(pos)) || 'BTN',
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [grade, setGrade] = useState<RangeGridGrade>();
  const painting = useRef<{ active: boolean; add: boolean }>({ active: false, add: true });
  const startedAt = useRef(Date.now());
  const target = useMemo(() => targetRange(position, tableSize), [position, tableSize]);

  const reset = (nextPosition = position, nextSize = tableSize) => {
    setPosition(nextPosition);
    setTableSize(nextSize);
    setSelected(new Set());
    setGrade(undefined);
    startedAt.current = Date.now();
  };

  const toggle = (label: string, add?: boolean) => {
    if (grade) return;
    setSelected(previous => {
      const next = new Set(previous);
      const shouldAdd = add ?? !next.has(label);
      if (shouldAdd) next.add(label);
      else next.delete(label);
      return next;
    });
  };

  const submit = () => {
    const result = gradeRangeGrid(selected, position, tableSize);
    setGrade(result);
    const now = Date.now();
    const scenarioId = rangeGridScenarioId(position, tableSize);
    const previous = [...history]
      .filter(item => item.scenarioId === scenarioId)
      .sort((a, b) => b.timestamp - a.timestamp)[0];
    const score = result.passed ? 10 : Math.min(7, result.score10);
    const durationMs = now - startedAt.current;
    onRecord({
      schemaVersion: 6,
      attemptId: createAttemptId(),
      trainingType: 'gto',
      scenarioId,
      decisionFamilyId: scenarioId,
      stepId: 'grid',
      masteryKey: makeMasteryKey(scenarioId, 'grid'),
      skillIds: ['preflop.rfi'],
      conceptId: 'preflop.rfi',
      category: ['Preflop', 'RFI', '開池範圍'],
      score,
      correct: result.passed,
      judgment: result.passed ? '正確' : '錯誤',
      timestamp: now,
      street: 'Preflop',
      position,
      durationMs,
      gameFormat: 'Cash',
      truthTier: 'expert-baseline',
      questionLabel: `範圍格 · ${tableSize} ${position} 開池`,
      notes: `combo accuracy ${(result.comboAccuracy * 100).toFixed(1)}%; missing ${result.missing.length}, extra ${result.extra.length}`,
      isReview: Boolean(previous),
      isUnseen: !previous,
      ...getReviewSchedule(score, previous, undefined, now),
    });
  };

  const cellClass = (label: string) => {
    const picked = selected.has(label);
    if (!grade) return picked ? 'bg-emerald-500/80 text-emerald-950' : 'bg-slate-900 text-slate-400 hover:bg-slate-800';
    const inTarget = target.has(label);
    if (picked && inTarget) return 'bg-emerald-500/80 text-emerald-950';
    if (!picked && inTarget) return 'bg-amber-400/80 text-amber-950 ring-1 ring-amber-200';
    if (picked && !inTarget) return 'bg-red-500/70 text-red-50 ring-1 ring-red-200';
    return 'bg-slate-900 text-slate-600';
  };

  return (
    <div
      data-testid="range-grid-trainer"
      className="mx-auto max-w-4xl space-y-5 text-slate-100"
      onMouseUp={() => {
        painting.current.active = false;
      }}
      onMouseLeave={() => {
        painting.current.active = false;
      }}
    >
      <header className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
        <button
          type="button"
          onClick={onExit}
          className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-slate-400 hover:bg-slate-800"
        >
          <ArrowLeft className="h-4 w-4" />
          離開
        </button>
        <div className="flex items-center gap-2 font-semibold">
          <Grid3x3 className="h-4 w-4 text-emerald-400" />
          範圍格練習 · 塗出整個開池範圍
        </div>
      </header>

      <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/45 p-4">
        <div className="flex flex-wrap gap-2">
          {(['6max', '9max'] as const).map(size => (
            <button
              key={size}
              type="button"
              aria-pressed={tableSize === size}
              onClick={() => reset(GRID_POSITIONS[size].includes(position) ? position : 'BTN', size)}
              className={`rounded-lg border px-3 py-1.5 text-xs ${tableSize === size ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200' : 'border-slate-700 text-slate-400'}`}
            >
              {size}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {GRID_POSITIONS[tableSize].map(pos => (
            <button
              key={pos}
              data-testid="range-grid-position"
              type="button"
              aria-pressed={position === pos}
              onClick={() => reset(pos)}
              className={`rounded-lg border px-3 py-1.5 text-xs ${position === pos ? 'border-emerald-500 bg-emerald-500/15 text-emerald-200' : 'border-slate-700 text-slate-300'}`}
            >
              {pos}
              {duePositions.has(pos) ? ' · 到期' : ''}
            </button>
          ))}
        </div>
        <p className="text-sm text-slate-300">
          前面全部棄牌，你在 <b>{position}</b>（{tableSize}、約 100BB 現金桌）。點選或拖曳，把你會開池的牌全部塗起來。
        </p>
        <p className="text-[11px] leading-5 text-slate-500">
          對照的是本專案的作者教學開池表：每格只有開／不開，沒有混合頻率，也不是 solver
          解。目標是先把基準範圍記到不用想，再到翻後練習裡處理細節。
        </p>
      </section>

      <div
        className="grid select-none gap-[2px] rounded-xl border border-slate-800 bg-slate-950 p-1"
        style={{ gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' }}
      >
        {GTO_RANKS.map((_, row) =>
          GTO_RANKS.map((__, column) => {
            const label = gridLabel(row, column);
            return (
              <button
                key={label}
                data-testid="range-grid-cell"
                data-label={label}
                type="button"
                aria-pressed={selected.has(label)}
                onMouseDown={() => {
                  const add = !selected.has(label);
                  painting.current = { active: true, add };
                  toggle(label, add);
                }}
                onMouseEnter={() => {
                  if (painting.current.active) toggle(label, painting.current.add);
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggle(label);
                  }
                }}
                className={`aspect-square rounded-[3px] text-[9px] font-semibold sm:text-[11px] ${cellClass(label)}`}
              >
                {label}
              </button>
            );
          }),
        )}
      </div>

      {!grade ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            data-testid="range-grid-submit"
            type="button"
            onClick={submit}
            className="rounded-xl bg-emerald-500 px-5 py-3 font-semibold text-emerald-950"
          >
            對答案
          </button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="flex items-center gap-2 rounded-xl border border-slate-700 px-4 py-3 text-sm text-slate-300"
          >
            <RotateCcw className="h-4 w-4" />
            清空
          </button>
          <span className="text-xs text-slate-500">已選 {selected.size} 格</span>
        </div>
      ) : (
        <section
          data-testid="range-grid-result"
          className={`space-y-3 rounded-2xl border p-5 ${grade.passed ? 'border-emerald-500/25 bg-emerald-500/6' : 'border-amber-500/25 bg-amber-500/6'}`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {grade.passed ? (
              <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            ) : (
              <XCircle className="h-5 w-5 text-amber-400" />
            )}
            組合正確率 {(grade.comboAccuracy * 100).toFixed(1)}%
            {grade.passed ? ' · 通過' : ` · 未達 ${Math.round(RANGE_GRID_PASS * 100)}%，很快會再出現`}
          </div>
          <p className="text-xs text-slate-400">
            基準開池 {grade.targetCombos} 組（{((grade.targetCombos / 1326) * 100).toFixed(1)}%），你塗了{' '}
            {grade.selectedCombos} 組。黃色＝漏開，紅色＝多開。
          </p>
          {grade.missing.length > 0 && (
            <p className="text-sm">
              <span className="text-amber-300">漏開：</span>
              {grade.missing.join('、')}
            </p>
          )}
          {grade.extra.length > 0 && (
            <p className="text-sm">
              <span className="text-red-300">多開：</span>
              {grade.extra.join('、')}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="rounded-xl bg-emerald-500 px-5 py-3 font-semibold text-emerald-950"
            >
              再塗一次
            </button>
            {GRID_POSITIONS[tableSize]
              .filter(pos => pos !== position)
              .slice(0, 2)
              .map(pos => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => reset(pos)}
                  className="rounded-xl border border-slate-700 px-4 py-3 text-sm text-slate-300"
                >
                  換 {pos}
                </button>
              ))}
          </div>
        </section>
      )}
    </div>
  );
}
