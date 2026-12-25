import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import {
  clearHistoryCoordinated,
  closeHistoryStore,
  HISTORY_KEY,
  historyBackend,
  initHistoryStore,
  loadHistory,
  persistHistoryItem,
  saveHistory,
  updateHistoryCoordinated,
} from '../src/utils/history';
import { openHistoryDatabase } from '../src/utils/historyStore';
import { StorageFailure, subscribeStorageFailure } from '../src/utils/storageHealth';
import { HistoryItem } from '../src/types';

const LEGACY_KEY = 'poker_training_history_v5';

class MemoryStorage {
  map = new Map<string, string>();
  /** When set, every write fails the way a full browser store does. */
  full = false;
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    if (this.full) throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
    this.map.set(key, value);
  }
}

function attempt(id: string, extra: Partial<HistoryItem> = {}): HistoryItem {
  return {
    attemptId: id,
    scenarioId: `scenario-${id}`,
    stepId: '1',
    category: ['翻前'],
    score: 10,
    judgment: '正確',
    timestamp: 1_800_000_000_000,
    ...extra,
  };
}

const ids = (items: HistoryItem[]) => items.map(item => item.attemptId);
const plainNormalize = (item: HistoryItem) => ({ ...item });

interface Env {
  storage: MemoryStorage;
  factory: IDBFactory;
  failures: StorageFailure[];
  /** Close this "tab" and start the app again on the same browser data. */
  restart(): Promise<void>;
}

async function withBrowser(run: (env: Env) => Promise<void>, seed?: (storage: MemoryStorage) => void) {
  const original = globalThis.localStorage;
  const storage = new MemoryStorage();
  const factory = new IDBFactory();
  const failures: StorageFailure[] = [];
  const unsubscribe = subscribeStorageFailure(failure => failures.push(failure));
  globalThis.localStorage = storage as unknown as Storage;
  try {
    seed?.(storage);
    await run({
      storage,
      factory,
      failures,
      async restart() {
        closeHistoryStore();
        await initHistoryStore(factory);
      },
    });
  } finally {
    closeHistoryStore();
    unsubscribe();
    globalThis.localStorage = original;
  }
}

test('existing localStorage history moves to IndexedDB in order and frees its space', async () => {
  const stored = ['a', 'b', 'c'].map(id => attempt(id));
  await withBrowser(
    async ({ storage, factory, restart }) => {
      assert.equal(historyBackend(), 'localstorage');
      assert.equal(await initHistoryStore(factory), 'indexeddb');
      assert.deepEqual(ids(loadHistory()), ['a', 'b', 'c']);
      assert.ok(loadHistory().every(item => item.schemaVersion === 6));
      assert.equal(storage.getItem(HISTORY_KEY), null);
      assert.equal(storage.getItem(LEGACY_KEY), null);
      await restart();
      assert.deepEqual(ids(loadHistory()), ['a', 'b', 'c']);
    },
    storage => {
      storage.setItem(HISTORY_KEY, JSON.stringify(stored));
      storage.setItem(LEGACY_KEY, JSON.stringify([attempt('superseded')]));
    },
  );
});

test('history that predates the v6 key is adopted from the newest legacy copy', async () => {
  await withBrowser(
    async ({ storage, factory }) => {
      await initHistoryStore(factory);
      assert.deepEqual(ids(loadHistory()), ['legacy-1', 'legacy-2']);
      assert.equal(storage.getItem(LEGACY_KEY), null);
    },
    storage => storage.setItem(LEGACY_KEY, JSON.stringify([attempt('legacy-1'), attempt('legacy-2')])),
  );
});

test('a localStorage copy that cannot be read is left untouched', async () => {
  await withBrowser(
    async ({ storage, factory }) => {
      assert.equal(await initHistoryStore(factory), 'indexeddb');
      assert.deepEqual(loadHistory(), []);
      assert.equal(storage.getItem(HISTORY_KEY), '{"not":"an array"');
      assert.equal(storage.getItem(LEGACY_KEY), JSON.stringify([attempt('older')]));
    },
    storage => {
      storage.setItem(HISTORY_KEY, '{"not":"an array"');
      storage.setItem(LEGACY_KEY, JSON.stringify([attempt('older')]));
    },
  );
});

test('records written to localStorage after the move are merged on the next start', async () => {
  await withBrowser(async ({ storage, restart, factory }) => {
    await initHistoryStore(factory);
    await persistHistoryItem(attempt('a'));
    await persistHistoryItem(attempt('b'));
    // A tab still running the previous version writes its whole snapshot to localStorage.
    storage.setItem(HISTORY_KEY, JSON.stringify([attempt('b', { judgment: '舊分頁更新' }), attempt('c')]));
    await restart();
    assert.deepEqual(ids(loadHistory()), ['a', 'b', 'c']);
    assert.equal(loadHistory()[1].judgment, '舊分頁更新');
    assert.equal(storage.getItem(HISTORY_KEY), null);
  });
});

test('without a usable IndexedDB the app keeps working on localStorage', async () => {
  await withBrowser(
    async ({ storage }) => {
      const broken = {
        open() {
          throw new Error('IndexedDB is disabled');
        },
      } as unknown as IDBFactory;
      const warn = console.warn;
      console.warn = () => {};
      try {
        assert.equal(await initHistoryStore(broken), 'localstorage');
        assert.equal(await initHistoryStore(undefined), 'localstorage');
      } finally {
        console.warn = warn;
      }
      assert.deepEqual(ids(loadHistory()), ['kept']);
      await persistHistoryItem(attempt('next'));
      assert.deepEqual(ids(JSON.parse(storage.getItem(HISTORY_KEY)!)), ['kept', 'next']);
    },
    storage => storage.setItem(HISTORY_KEY, JSON.stringify([attempt('kept')])),
  );
});

test('decisions keep saving after localStorage is full', async () => {
  await withBrowser(async ({ storage, factory, failures, restart }) => {
    await initHistoryStore(factory);
    storage.full = true;
    for (let index = 0; index < 25; index += 1) await persistHistoryItem(attempt(`hand-${index}`));
    assert.equal(loadHistory().length, 25);
    assert.deepEqual(failures, []);
    await restart();
    assert.equal(loadHistory().length, 25);
  });
});

test('an updated attempt keeps its place and survives a restart', async () => {
  await withBrowser(async ({ factory, restart }) => {
    await initHistoryStore(factory);
    await persistHistoryItem(attempt('a'));
    await persistHistoryItem(attempt('b'));
    const committed = await persistHistoryItem(attempt('a', { trainingDwellMs: 4200 }));
    assert.deepEqual(ids(committed), ['a', 'b']);
    assert.equal(committed[0].trainingDwellMs, 4200);
    await restart();
    assert.deepEqual(ids(loadHistory()), ['a', 'b']);
    assert.equal(loadHistory()[0].trainingDwellMs, 4200);
  });
});

test('one decision writes one record, not the whole history', async () => {
  await withBrowser(async ({ factory }) => {
    await initHistoryStore(factory);
    await updateHistoryCoordinated(() => Array.from({ length: 200 }, (_, index) => attempt(`seed-${index}`)));
    const { add, put } = IDBObjectStore.prototype;
    const written: string[] = [];
    IDBObjectStore.prototype.add = function (...args: Parameters<typeof add>) {
      written.push(`add:${this.name}`);
      return add.apply(this, args);
    };
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      written.push(`put:${this.name}`);
      return put.apply(this, args);
    };
    try {
      await persistHistoryItem(attempt('new'));
      await persistHistoryItem(attempt('seed-7', { trainingDwellMs: 900 }));
    } finally {
      IDBObjectStore.prototype.add = add;
      IDBObjectStore.prototype.put = put;
    }
    assert.deepEqual(written, ['add:attempts', 'put:meta', 'put:attempts', 'put:meta']);
    assert.equal(loadHistory().length, 201);
  });
});

test('a shorter replacement and a clear remove records for good', async () => {
  await withBrowser(async ({ storage, factory, restart }) => {
    await initHistoryStore(factory);
    await updateHistoryCoordinated(() => ['a', 'b', 'c'].map(id => attempt(id)));
    assert.deepEqual(ids(await updateHistoryCoordinated(() => [attempt('restored')])), ['restored']);
    await restart();
    assert.deepEqual(ids(loadHistory()), ['restored']);
    // An old tab may have left a copy behind; clearing must not let it come back.
    storage.setItem(LEGACY_KEY, JSON.stringify([attempt('stale')]));
    assert.deepEqual(await clearHistoryCoordinated(), []);
    await restart();
    assert.deepEqual(loadHistory(), []);
  });
});

test('fire-and-forget saves merge into IndexedDB', async () => {
  await withBrowser(async ({ factory }) => {
    await initHistoryStore(factory);
    await persistHistoryItem(attempt('a'));
    saveHistory([attempt('a'), attempt('b')]);
    await updateHistoryCoordinated(latest => latest);
    assert.deepEqual(ids(loadHistory()), ['a', 'b']);
  });
});

test('callers cannot corrupt committed history through the objects they are given', async () => {
  await withBrowser(async ({ factory }) => {
    await initHistoryStore(factory);
    const committed = await persistHistoryItem(attempt('a'));
    committed[0].judgment = 'changed by caller';
    loadHistory()[0].judgment = 'changed by reader';
    assert.equal(loadHistory()[0].judgment, '正確');
  });
});

test('a failing mutator stores nothing and is not reported as a storage failure', async () => {
  await withBrowser(async ({ factory, failures, restart }) => {
    await initHistoryStore(factory);
    await persistHistoryItem(attempt('a'));
    await assert.rejects(
      updateHistoryCoordinated(() => {
        throw new Error('exposure revalidation failed');
      }),
      /exposure revalidation failed/,
    );
    assert.deepEqual(failures, []);
    await restart();
    assert.deepEqual(ids(loadHistory()), ['a']);
  });
});

test('a write the store rejects is reported and leaves committed history intact', async () => {
  await withBrowser(async ({ factory, failures, restart }) => {
    await initHistoryStore(factory);
    await persistHistoryItem(attempt('a'));
    const { add } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.add = function () {
      throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
    };
    try {
      await assert.rejects(persistHistoryItem(attempt('b')), { name: 'QuotaExceededError' });
    } finally {
      IDBObjectStore.prototype.add = add;
    }
    assert.equal(failures.length, 1);
    assert.equal(failures[0].reason, 'quota');
    assert.deepEqual(ids(loadHistory()), ['a']);
    await restart();
    assert.deepEqual(ids(loadHistory()), ['a']);
    assert.deepEqual(ids(await persistHistoryItem(attempt('b'))), ['a', 'b']);
  });
});

test('two tabs never overwrite each other and catch up on refresh', async () => {
  const factory = new IDBFactory();
  const first = await openHistoryDatabase(factory, { normalize: plainNormalize });
  const second = await openHistoryDatabase(factory, { normalize: plainNormalize });
  try {
    await first.mutate(latest => [...latest, attempt('from-first')]);
    // The second tab has not heard about the first tab's write, yet must not lose it.
    const merged = await second.mutate(latest => [...latest, attempt('from-second')]);
    assert.deepEqual(ids(merged), ['from-first', 'from-second']);
    await Promise.all([
      first.mutate(latest => [...latest, attempt('race-1')]),
      second.mutate(latest => [...latest, attempt('race-2')]),
    ]);
    await first.refresh();
    await second.refresh();
    assert.deepEqual(ids(first.snapshot()), ids(second.snapshot()));
    assert.deepEqual(ids(first.snapshot()).sort(), ['from-first', 'from-second', 'race-1', 'race-2']);
  } finally {
    first.close();
    second.close();
  }
});
