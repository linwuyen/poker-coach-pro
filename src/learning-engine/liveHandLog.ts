import { HistoryItem, Street } from '../types';
import type { LiveHandTarget } from './efficientLearning';

/**
 * A 30-second note about a real hand the player was unsure about. It is not hand-history
 * import and is never graded: it only tells the planner which concept to drill next.
 */
export interface LiveHandEntry {
  id: string;
  createdAt: number;
  format: 'cash' | 'tournament';
  position: string;
  stackBB?: number;
  street: Street;
  conceptId: string;
  heroAction?: string;
  note?: string;
}

export const LIVE_HAND_KEY = 'poker_live_hand_log_v1';
export const LIVE_HAND_DRILLS = 6;
export const LIVE_HAND_WINDOW_DAYS = 14;

export interface LiveConceptOption {
  conceptId: string;
  label: string;
  streets: Street[];
  formats: Array<'cash' | 'tournament'>;
}

/** Plain-language question types a player can pick right after a session. */
export const LIVE_CONCEPT_OPTIONS: LiveConceptOption[] = [
  { conceptId: 'preflop.rfi', label: '要不要開池', streets: ['Preflop'], formats: ['cash', 'tournament'] },
  { conceptId: 'preflop.bb-defense', label: '大盲要不要防守', streets: ['Preflop'], formats: ['cash', 'tournament'] },
  {
    conceptId: 'preflop.3bet',
    label: '面對開池：3-bet / 跟 / 棄',
    streets: ['Preflop'],
    formats: ['cash', 'tournament'],
  },
  { conceptId: 'preflop.4bet', label: '面對 3-bet 怎麼辦', streets: ['Preflop'], formats: ['cash', 'tournament'] },
  { conceptId: 'tournament.push-fold', label: '短碼推或棄', streets: ['Preflop'], formats: ['tournament'] },
  {
    conceptId: 'tournament.icm',
    label: '泡沫 / 獎金壓力下要不要跟',
    streets: ['Preflop', 'Flop', 'Turn', 'River'],
    formats: ['tournament'],
  },
  {
    conceptId: 'math.pot-odds',
    label: '面對下注：價格夠不夠跟',
    streets: ['Flop', 'Turn', 'River'],
    formats: ['cash', 'tournament'],
  },
  {
    conceptId: 'postflop.value',
    label: '這手牌該不該下注拿價值',
    streets: ['Flop', 'Turn', 'River'],
    formats: ['cash', 'tournament'],
  },
  {
    conceptId: 'postflop.bluff',
    label: '要不要詐唬',
    streets: ['Flop', 'Turn', 'River'],
    formats: ['cash', 'tournament'],
  },
  { conceptId: 'postflop.bluff-catch', label: '河牌要不要抓詐唬', streets: ['River'], formats: ['cash', 'tournament'] },
  {
    conceptId: 'postflop.board-texture',
    label: '翻牌要不要持續下注',
    streets: ['Flop'],
    formats: ['cash', 'tournament'],
  },
  {
    conceptId: 'math.spr',
    label: '頂對 / 超對要不要全下（SPR）',
    streets: ['Flop', 'Turn', 'River'],
    formats: ['cash', 'tournament'],
  },
  {
    conceptId: 'postflop.multiway',
    label: '多人底池怎麼打',
    streets: ['Flop', 'Turn', 'River'],
    formats: ['cash', 'tournament'],
  },
];

export function defaultLiveConcept(street: Street, format: 'cash' | 'tournament'): string {
  return (
    LIVE_CONCEPT_OPTIONS.find(option => option.streets.includes(street) && option.formats.includes(format))
      ?.conceptId || 'math.pot-odds'
  );
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function isEntry(value: unknown): value is LiveHandEntry {
  const entry = value as LiveHandEntry;
  return Boolean(
    entry &&
    typeof entry.id === 'string' &&
    typeof entry.createdAt === 'number' &&
    typeof entry.conceptId === 'string' &&
    typeof entry.street === 'string',
  );
}

export function loadLiveHands(storage: StorageLike | undefined = globalThis.localStorage): LiveHandEntry[] {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(LIVE_HAND_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch {
    return [];
  }
}

export function saveLiveHand(
  entry: LiveHandEntry,
  storage: StorageLike | undefined = globalThis.localStorage,
): LiveHandEntry[] {
  const next = [...loadLiveHands(storage).filter(item => item.id !== entry.id), entry].slice(-100);
  storage?.setItem(LIVE_HAND_KEY, JSON.stringify(next));
  return next;
}

export function removeLiveHand(
  id: string,
  storage: StorageLike | undefined = globalThis.localStorage,
): LiveHandEntry[] {
  const next = loadLiveHands(storage).filter(item => item.id !== id);
  storage?.setItem(LIVE_HAND_KEY, JSON.stringify(next));
  return next;
}

export interface LiveHandProgress {
  entry: LiveHandEntry;
  drilled: number;
  remaining: number;
  correct: number;
}

/** Drills attributed to an entry: hands the planner served for it, after it was logged. */
export function liveHandProgress(
  entries: LiveHandEntry[],
  history: HistoryItem[],
  now = Date.now(),
): LiveHandProgress[] {
  const since = now - LIVE_HAND_WINDOW_DAYS * 86400000;
  return entries
    .filter(entry => entry.createdAt >= since)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(entry => {
      const drills = history.filter(item => item.liveHandId === entry.id && item.timestamp >= entry.createdAt);
      const unique = new Map(drills.map(item => [item.attemptId || `${item.scenarioId}:${item.timestamp}`, item]));
      const drilled = unique.size;
      return {
        entry,
        drilled,
        remaining: Math.max(0, LIVE_HAND_DRILLS - drilled),
        correct: [...unique.values()].filter(item => item.correct ?? item.score >= 8).length,
      };
    });
}

export function liveHandTargets(
  entries: LiveHandEntry[],
  history: HistoryItem[],
  format: 'cash' | 'tournament',
  now = Date.now(),
): LiveHandTarget[] {
  return liveHandProgress(
    entries.filter(entry => entry.format === format),
    history,
    now,
  )
    .filter(progress => progress.remaining > 0)
    .map(progress => ({
      liveHandId: progress.entry.id,
      conceptId: progress.entry.conceptId,
      remaining: progress.remaining,
    }));
}
