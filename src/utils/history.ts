import { ConfidenceLevel, HistoryItem, PlayerProfile } from '../types';
import { getHistoryMasteryKey, isHistoryCorrect } from '../learning-engine';
import { historySkillIds } from '../learning-engine/skillGraph';
import { loadPlayerProfile } from '../domain/playerProfile';
import { RELIABILITY_STORAGE_KEY } from '../observability/reliability';
import { HistoryDatabase, openHistoryDatabase } from './historyStore';
import { isQuotaError, reportStorageFailure } from './storageHealth';

export const HISTORY_KEY = 'poker_training_history_v6';
const HISTORY_WRITE_LOCK = `${HISTORY_KEY}:exclusive-write`;
const LEGACY_HISTORY_KEYS = [
  'poker_training_history_v5',
  'poker_training_history_v4',
  'poker_training_history_v3',
  'poker_training_history_v2',
];

type HistoryLockManager = {
  request<T>(name: string, options: { mode: 'exclusive' }, callback: () => T | Promise<T>): Promise<T>;
};

const normalize = (item: HistoryItem, index: number): HistoryItem => {
  const timestamp = Number.isFinite(item.timestamp) ? item.timestamp : Date.now();
  const score = Number.isFinite(item.score) ? item.score : 0;
  const correct = item.correct ?? score >= 8;
  const normalized: HistoryItem = {
    ...item,
    schemaVersion: 6,
    attemptId: item.attemptId || `legacy-${timestamp}-${index}`,
    trainingType: item.trainingType || 'scenario',
    category: Array.isArray(item.category) ? item.category : [],
    score,
    timestamp,
    correct,
    nextReviewAt: item.nextReviewAt ?? (!correct ? Date.now() : undefined),
  };
  normalized.masteryKey = getHistoryMasteryKey(normalized);
  normalized.skillIds = historySkillIds(normalized);
  return normalized;
};

/**
 * Callbacks passed to locks.request are always async functions. A failed write then
 * surfaces as a rejection; some Web Locks implementations (Node 24) never release a lock
 * whose callback throws synchronously.
 */
function historyLocks(): HistoryLockManager | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { locks?: HistoryLockManager }).locks;
}

/**
 * The only place history reaches the browser store. A failed write leaves the previous
 * history intact, is reported to the learner through storageHealth, and is rethrown so
 * callers can roll back what they showed.
 */
function writeHistoryRaw(items: HistoryItem[]): void {
  const serialized = JSON.stringify(items.map(normalize));
  try {
    localStorage.setItem(HISTORY_KEY, serialized);
  } catch (error) {
    if (isQuotaError(error)) {
      // Diagnostics are replaceable; a learner's decision is not. Give up the log first,
      // then pre-migration copies, which the current key already supersedes.
      try {
        localStorage.removeItem(RELIABILITY_STORAGE_KEY);
        if (localStorage.getItem(HISTORY_KEY) !== null)
          LEGACY_HISTORY_KEYS.forEach(key => localStorage.removeItem(key));
        localStorage.setItem(HISTORY_KEY, serialized);
        return;
      } catch {
        /* Still full: report the original failure below. */
      }
    }
    reportStorageFailure(error);
    throw error;
  }
}

/**
 * History lives in IndexedDB once initHistoryStore() has adopted it. Until then, and in
 * browsers where IndexedDB cannot be opened, the localStorage implementation below is
 * used unchanged. Anything written to localStorage is adopted on the next start.
 */
let database: HistoryDatabase | null = null;

export type HistoryBackend = 'indexeddb' | 'localstorage';

export function historyBackend(): HistoryBackend {
  return database ? 'indexeddb' : 'localstorage';
}

export function loadHistory(): HistoryItem[] {
  return database ? database.snapshot() : loadLocalHistory();
}

function loadLocalHistory(): HistoryItem[] {
  try {
    const current = localStorage.getItem(HISTORY_KEY);
    if (current) return (JSON.parse(current) as HistoryItem[]).map(normalize);
    for (const key of LEGACY_HISTORY_KEYS) {
      const legacy = localStorage.getItem(key);
      if (!legacy) continue;
      const migrated = (JSON.parse(legacy) as HistoryItem[]).map(normalize);
      try {
        writeHistoryRaw(migrated);
      } catch {
        /* Keep showing the legacy records; migration is retried on the next load. */
      }
      return migrated;
    }
    return [];
  } catch {
    return [];
  }
}

export function upsertHistoryItem(items: HistoryItem[], item: HistoryItem): HistoryItem[] {
  const index = item.attemptId ? items.findIndex(existing => existing.attemptId === item.attemptId) : -1;
  return index >= 0 ? items.map((existing, itemIndex) => (itemIndex === index ? item : existing)) : [...items, item];
}

export function mergeHistorySnapshots(latest: HistoryItem[], incoming: HistoryItem[]): HistoryItem[] {
  return incoming.reduce((merged, entry) => upsertHistoryItem(merged, entry), [...latest]);
}

/**
 * Legacy synchronous callers provide a snapshot rather than a mutator. When Web Locks
 * exists, serialize that write on the same lock as Hidden Exam and merge it into the
 * then-current history so a stale snapshot cannot delete attempts committed by another
 * tab. Replacement semantics belong to updateHistoryCoordinated(() => replacement).
 */
export function saveHistory(items: HistoryItem[]): void {
  if (database) {
    void updateHistoryCoordinated(latest => mergeHistorySnapshots(latest, items)).catch(() => {
      /* Already reported to the learner by the store. */
    });
    return;
  }
  const locks = historyLocks();
  if (!locks?.request) {
    try {
      writeHistoryRaw(items);
    } catch {
      /* Already reported to the learner by writeHistoryRaw. */
    }
    return;
  }
  void locks
    .request(HISTORY_WRITE_LOCK, { mode: 'exclusive' }, async () => {
      writeHistoryRaw(mergeHistorySnapshots(loadLocalHistory(), items));
    })
    .catch(() => {
      /* Already reported to the learner by writeHistoryRaw. */
    });
}

function mutateHistory(mutator: (latest: HistoryItem[]) => HistoryItem[]): HistoryItem[] | Promise<HistoryItem[]> {
  if (database) return database.mutate(mutator);
  const latest = loadLocalHistory();
  const next = mutator(latest);
  writeHistoryRaw(next);
  return next;
}

/**
 * Serialize a full history read-modify-write across same-origin tabs.
 * Hidden evaluation commits must use this primitive so exposure revalidation and
 * persistence observe one exclusive snapshot. If Web Locks is unavailable, callers
 * fail closed rather than silently weakening evaluation isolation.
 */
export async function updateHistoryExclusive(
  mutator: (latest: HistoryItem[]) => HistoryItem[],
): Promise<HistoryItem[]> {
  const locks = historyLocks();
  if (!locks?.request) throw new Error('Exclusive history locking is unavailable in this browser.');
  return locks.request(HISTORY_WRITE_LOCK, { mode: 'exclusive' }, async () => mutateHistory(mutator));
}

/**
 * Ordinary training/admin history writes coordinate on the same cross-tab lock when
 * available, so they cannot overwrite an in-flight Hidden Exam transaction. Legacy
 * browsers may fall back to the synchronous local write; Hidden Exam itself never
 * uses this fallback and therefore remains fail-closed without Web Locks.
 */
export async function updateHistoryCoordinated(
  mutator: (latest: HistoryItem[]) => HistoryItem[],
): Promise<HistoryItem[]> {
  const locks = historyLocks();
  if (!locks?.request) return mutateHistory(mutator);
  return locks.request(HISTORY_WRITE_LOCK, { mode: 'exclusive' }, async () => mutateHistory(mutator));
}

export async function persistHistoryItem(item: HistoryItem): Promise<HistoryItem[]> {
  return updateHistoryCoordinated(latest => upsertHistoryItem(latest, item));
}

/** Append a drill's records atomically without replaying its stale history snapshot. */
export async function persistHistoryItems(items: HistoryItem[]): Promise<HistoryItem[]> {
  return updateHistoryCoordinated(latest => mergeHistorySnapshots(latest, items));
}

/** Clear every stored attempt on the same lock as training and Hidden Exam writes. */
export async function clearHistoryCoordinated(): Promise<HistoryItem[]> {
  const clear = async (): Promise<HistoryItem[]> => {
    if (database) await database.mutate(() => [], { strict: true });
    clearLocalHistory();
    return [];
  };
  const locks = historyLocks();
  if (!locks?.request) return clear();
  return locks.request(HISTORY_WRITE_LOCK, { mode: 'exclusive' }, clear);
}

function clearLocalHistory(): void {
  localStorage.removeItem(HISTORY_KEY);
  LEGACY_HISTORY_KEYS.forEach(key => localStorage.removeItem(key));
}

/**
 * The newest history copy still in localStorage, with the keys it makes redundant.
 * Returns null when there is nothing to adopt or the newest copy cannot be read; an
 * unreadable copy is left exactly where it is.
 */
function readLocalHistoryForAdoption(): { items: HistoryItem[]; keys: string[] } | null {
  const candidates = [HISTORY_KEY, ...LEGACY_HISTORY_KEYS];
  try {
    for (const [index, key] of candidates.entries()) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      return { items: (parsed as HistoryItem[]).map(normalize), keys: candidates.slice(index) };
    }
  } catch {
    return null;
  }
  return null;
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, onLate: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      reject(new Error('Opening the history database timed out.'));
    }, milliseconds);
    promise.then(
      value => {
        clearTimeout(timer);
        if (timedOut) onLate(value);
        else resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

let initializing: Promise<HistoryBackend> | null = null;

/**
 * Open the IndexedDB history and move any localStorage history into it. Call once before
 * the first render. Never rejects: if IndexedDB is missing or cannot be opened, the app
 * keeps using localStorage and tries again on the next start.
 *
 * The localStorage copy is removed only after the transaction that stores it has been
 * flushed to disk. It is merged rather than assumed to be older, so records written by a
 * tab still running a previous version of the app are picked up on a later start.
 */
export function initHistoryStore(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<HistoryBackend> {
  if (database) return Promise.resolve('indexeddb');
  if (!factory) return Promise.resolve('localstorage');
  initializing ??= (async (): Promise<HistoryBackend> => {
    let opened: HistoryDatabase | undefined;
    try {
      opened = await withTimeout(
        openHistoryDatabase(factory, { normalize, onStorageFailure: reportStorageFailure }),
        5000,
        late => late.close(),
      );
      const store = opened;
      const adopt = async () => {
        const local = readLocalHistoryForAdoption();
        if (!local) return;
        if (local.items.length)
          await store.mutate(latest => mergeHistorySnapshots(latest, local.items), { strict: true });
        local.keys.forEach(key => localStorage.removeItem(key));
      };
      const locks = historyLocks();
      if (locks?.request) await locks.request(HISTORY_WRITE_LOCK, { mode: 'exclusive' }, adopt);
      else await adopt();
      database = store;
      return 'indexeddb';
    } catch (error) {
      opened?.close();
      console.warn('Training history stays in localStorage for this visit.', error);
      return 'localstorage';
    } finally {
      initializing = null;
    }
  })();
  return initializing;
}

/** Close the IndexedDB history and return to the localStorage implementation. */
export function closeHistoryStore(): void {
  database?.close();
  database = null;
}
export function createAttemptId(): string {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function getReviewSchedule(
  score: number,
  confidenceOrPrevious?: ConfidenceLevel | HistoryItem,
  maybePrevious?: HistoryItem,
  now = Date.now(),
): Pick<HistoryItem, 'nextReviewAt' | 'reviewIntervalDays'> {
  const confidence = typeof confidenceOrPrevious === 'number' ? confidenceOrPrevious : undefined;
  const previous = typeof confidenceOrPrevious === 'object' ? confidenceOrPrevious : maybePrevious;
  if (score < 8) {
    const delayMs = previous && !isHistoryCorrect(previous) ? 60 * 60 * 1000 : 10 * 60 * 1000;
    return { nextReviewAt: now + delayMs, reviewIntervalDays: delayMs / 86400000 };
  }
  if (confidence && confidence <= 2) return { nextReviewAt: now + 86400000, reviewIntervalDays: 1 };
  // Rehearsal before the scheduled retrieval is due provides no new evidence
  // of retention. Keep its deadline instead of postponing it on every replay.
  if (
    previous &&
    isHistoryCorrect(previous) &&
    typeof previous.nextReviewAt === 'number' &&
    previous.nextReviewAt > now
  ) {
    return { nextReviewAt: previous.nextReviewAt, reviewIntervalDays: previous.reviewIntervalDays };
  }
  const previousDays = previous?.reviewIntervalDays || 0;
  const baseDays =
    previousDays < 1 ? 1 : previousDays < 3 ? 3 : previousDays < 7 ? 7 : Math.min(60, Math.round(previousDays * 1.8));
  const multiplier = confidence === 4 ? 1.35 : 1;
  const days = Math.max(1, Math.min(60, Math.round(baseDays * multiplier)));
  return { nextReviewAt: now + days * 86400000, reviewIntervalDays: days };
}

export interface TrainingBackup {
  version: 6;
  exportedAt: string;
  history: HistoryItem[];
  starredIds: string[];
  playerProfile?: PlayerProfile;
}
export function makeTrainingBackup(
  history: HistoryItem[],
  starredIds: string[],
  playerProfile?: PlayerProfile,
): TrainingBackup {
  return {
    version: 6,
    exportedAt: new Date().toISOString(),
    history: history.map(normalize),
    starredIds,
    playerProfile,
  };
}
export function exportTrainingData(history: HistoryItem[], starredIds: string[], playerProfile?: PlayerProfile): void {
  const blob = new Blob([JSON.stringify(makeTrainingBackup(history, starredIds, playerProfile), null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `poker-coach-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
/** Export whatever is stored right now. Used by recovery screens that hold no React state. */
export function exportStoredTrainingData(): void {
  let starredIds: string[] = [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem('poker_starred_ids') || '[]');
    if (Array.isArray(parsed)) starredIds = parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    /* Starred ids are optional in a backup. */
  }
  exportTrainingData(loadHistory(), starredIds, loadPlayerProfile());
}
/** Validate and normalize a backup file's text without touching browser storage. */
export function parseTrainingBackup(text: string): TrainingBackup {
  const parsed = JSON.parse(text) as {
    exportedAt?: unknown;
    history?: HistoryItem[];
    starredIds?: unknown[];
    playerProfile?: PlayerProfile;
  } | null;
  if (!parsed || !Array.isArray(parsed.history)) throw new Error('Invalid Poker Coach backup file.');
  return {
    version: 6,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    history: parsed.history.map(normalize),
    starredIds: Array.isArray(parsed.starredIds)
      ? parsed.starredIds.filter((id: unknown): id is string => typeof id === 'string')
      : [],
    playerProfile: parsed.playerProfile,
  };
}
export async function importTrainingData(
  file: File,
): Promise<{ history: HistoryItem[]; starredIds: string[]; playerProfile?: PlayerProfile }> {
  const { history, starredIds, playerProfile } = parseTrainingBackup(await file.text());
  await updateHistoryCoordinated(() => history);
  localStorage.setItem('poker_starred_ids', JSON.stringify(starredIds));
  return { history, starredIds, playerProfile };
}
