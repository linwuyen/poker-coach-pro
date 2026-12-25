import assert from 'node:assert/strict';
import test from 'node:test';
import { appendReliabilityEvent, RELIABILITY_STORAGE_KEY } from '../src/observability/reliability';
import {
  clearHistoryCoordinated,
  HISTORY_KEY,
  loadHistory,
  parseTrainingBackup,
  persistHistoryItem,
  saveHistory,
} from '../src/utils/history';
import {
  APPROX_CHARS_PER_DECISION,
  isQuotaError,
  LOW_HEADROOM_DECISIONS,
  readLocalStorageStatus,
  readOriginStorageStatus,
  STORAGE_PROBE_KEY,
  StorageFailure,
  subscribeStorageFailure,
} from '../src/utils/storageHealth';
import { HistoryItem } from '../src/types';

/** A browser-like store that rejects writes beyond a fixed number of characters. */
class QuotaStorage {
  private map = new Map<string, string>();
  constructor(public capacity: number) {}
  get length() {
    return this.map.size;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    let used = key.length + value.length;
    for (const [existingKey, existingValue] of this.map)
      if (existingKey !== key) used += existingKey.length + existingValue.length;
    if (used > this.capacity)
      throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
    this.map.set(key, value);
  }
  usedChars() {
    let used = 0;
    for (const [key, value] of this.map) used += key.length + value.length;
    return used;
  }
}

const LEGACY_KEY = 'poker_training_history_v5';

function attempt(id: string): HistoryItem {
  return {
    attemptId: id,
    scenarioId: `scenario-${id}`,
    stepId: '1',
    category: ['翻前'],
    score: 10,
    judgment: '正確',
    timestamp: 1_800_000_000_000,
  };
}

async function withStorage(storage: QuotaStorage, run: (failures: StorageFailure[]) => void | Promise<void>) {
  const original = globalThis.localStorage;
  const failures: StorageFailure[] = [];
  const unsubscribe = subscribeStorageFailure(failure => failures.push(failure));
  globalThis.localStorage = storage as unknown as Storage;
  try {
    await run(failures);
  } finally {
    unsubscribe();
    globalThis.localStorage = original;
  }
}

/** Fill the store so that exactly `free` more characters fit. */
function fill(storage: QuotaStorage, free: number) {
  storage.setItem('filler', 'x'.repeat(storage.capacity - storage.usedChars() - 'filler'.length - free));
}

test('a full store stops diagnostics instead of throwing into the training screen', () => {
  const storage = new QuotaStorage(40);
  assert.doesNotThrow(() =>
    appendReliabilityEvent(storage, {
      schemaVersion: 1,
      timestamp: 1_800_000_000_000,
      operation: 'generator-pool',
      outcome: 'success',
    }),
  );
  assert.equal(storage.getItem(RELIABILITY_STORAGE_KEY), null);
});

test('a decision that does not fit gives up the diagnostics log before failing', async () => {
  const storage = new QuotaStorage(20_000);
  await withStorage(storage, async failures => {
    await persistHistoryItem(attempt('first'));
    storage.setItem(RELIABILITY_STORAGE_KEY, 'd'.repeat(5_000));
    fill(storage, 0);
    const committed = await persistHistoryItem(attempt('second'));
    assert.deepEqual(
      committed.map(item => item.attemptId),
      ['first', 'second'],
    );
    assert.equal(storage.getItem(RELIABILITY_STORAGE_KEY), null);
    assert.deepEqual(failures, []);
  });
});

test('when nothing can be freed the write is rejected, reported, and the stored history stays intact', async () => {
  const storage = new QuotaStorage(20_000);
  await withStorage(storage, async failures => {
    await persistHistoryItem(attempt('first'));
    const before = storage.getItem(HISTORY_KEY);
    fill(storage, 0);
    await assert.rejects(persistHistoryItem(attempt('second')), isQuotaError);
    assert.equal(storage.getItem(HISTORY_KEY), before);
    assert.deepEqual(
      loadHistory().map(item => item.attemptId),
      ['first'],
    );
    assert.equal(failures.length, 1);
    assert.equal(failures[0].reason, 'quota');
  });
});

test('fire-and-forget saves report a full store without throwing at their callers', async () => {
  const storage = new QuotaStorage(20_000);
  await withStorage(storage, async failures => {
    await persistHistoryItem(attempt('first'));
    fill(storage, 0);
    assert.doesNotThrow(() => saveHistory([attempt('first'), attempt('second')]));
    // With Web Locks the write is queued; give it a turn before checking.
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(failures.length, 1);
    assert.deepEqual(
      loadHistory().map(item => item.attemptId),
      ['first'],
    );
  });
});

test('pre-migration copies are freed only once the current history supersedes them', async () => {
  const legacyIds = Array.from({ length: 8 }, (_, index) => `legacy-${index}`);
  const legacy = JSON.stringify(legacyIds.map(attempt));

  // Migration itself fails for lack of space: the legacy copy is the only copy and must survive.
  const migrating = new QuotaStorage(LEGACY_KEY.length + legacy.length + 'filler'.length + 10);
  await withStorage(migrating, () => {
    migrating.setItem(LEGACY_KEY, legacy);
    fill(migrating, 0);
    assert.deepEqual(
      loadHistory().map(item => item.attemptId),
      legacyIds,
    );
    assert.equal(migrating.getItem(LEGACY_KEY), legacy);
    assert.equal(migrating.getItem(HISTORY_KEY), null);
  });

  // After migration the legacy copy is redundant and is reclaimed to fit a new decision.
  const migrated = new QuotaStorage(20_000);
  await withStorage(migrated, async failures => {
    migrated.setItem(LEGACY_KEY, legacy);
    assert.equal(loadHistory().length, legacyIds.length);
    assert.notEqual(migrated.getItem(HISTORY_KEY), null);
    fill(migrated, 0);
    const committed = await persistHistoryItem(attempt('new'));
    assert.deepEqual(
      committed.map(item => item.attemptId),
      [...legacyIds, 'new'],
    );
    assert.equal(migrated.getItem(LEGACY_KEY), null);
    assert.deepEqual(failures, []);
  });
});

test('clearing history frees the space of current and legacy copies', async () => {
  const storage = new QuotaStorage(20_000);
  await withStorage(storage, async () => {
    storage.setItem(LEGACY_KEY, JSON.stringify([attempt('legacy')]));
    await persistHistoryItem(attempt('first'));
    assert.deepEqual(await clearHistoryCoordinated(), []);
    assert.equal(storage.getItem(HISTORY_KEY), null);
    assert.equal(storage.getItem(LEGACY_KEY), null);
    assert.deepEqual(loadHistory(), []);
  });
});

test('localStorage headroom is measured against the real quota and leaves no probe behind', () => {
  const needed = APPROX_CHARS_PER_DECISION * LOW_HEADROOM_DECISIONS + STORAGE_PROBE_KEY.length;

  const roomy = new QuotaStorage(needed + 1_000);
  roomy.setItem('other', 'x'.repeat(995));
  assert.deepEqual(readLocalStorageStatus(roomy), { usedBytes: 2_000, lowHeadroom: false });
  assert.equal(roomy.getItem(STORAGE_PROBE_KEY), null);

  const tight = new QuotaStorage(needed + 1_000);
  tight.setItem('other', 'x'.repeat(996));
  assert.deepEqual(readLocalStorageStatus(tight), { usedBytes: 2_002, lowHeadroom: true });
  assert.equal(tight.getItem(STORAGE_PROBE_KEY), null);

  assert.deepEqual(readLocalStorageStatus(undefined), { usedBytes: 0, lowHeadroom: false });
});

test('origin headroom follows the browser estimate and never guesses without one', async () => {
  const needed = APPROX_CHARS_PER_DECISION * LOW_HEADROOM_DECISIONS * 2;
  assert.deepEqual(await readOriginStorageStatus(async () => ({ usage: 1_000, quota: 1_000 + needed })), {
    usedBytes: 1_000,
    lowHeadroom: false,
  });
  assert.deepEqual(await readOriginStorageStatus(async () => ({ usage: 1_001, quota: 1_000 + needed })), {
    usedBytes: 1_001,
    lowHeadroom: true,
  });
  assert.deepEqual(await readOriginStorageStatus(async () => ({})), { usedBytes: undefined, lowHeadroom: false });
  assert.deepEqual(await readOriginStorageStatus(undefined), { lowHeadroom: false });
  assert.deepEqual(
    await readOriginStorageStatus(async () => {
      throw new Error('blocked');
    }),
    { lowHeadroom: false },
  );
});

test('backup files are validated before anything is written', () => {
  assert.throws(() => parseTrainingBackup('{"history":"nope"}'), /Invalid Poker Coach backup/);
  assert.throws(() => parseTrainingBackup('not json'), SyntaxError);
  const backup = parseTrainingBackup(JSON.stringify({ history: [attempt('a')], starredIds: ['s1', 7] }));
  assert.equal(backup.version, 6);
  assert.equal(backup.history[0].schemaVersion, 6);
  assert.deepEqual(backup.starredIds, ['s1']);
});
