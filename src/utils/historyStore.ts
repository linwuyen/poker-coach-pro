import { HistoryItem } from '../types';

/**
 * IndexedDB persistence for training history.
 *
 * localStorage holds roughly 5,000 decisions for the whole origin and rewrites every
 * record on every answer. Here each attempt is its own record, so a decision writes one
 * record and the ceiling is the browser's much larger origin quota.
 *
 * Callers keep a synchronous read: the committed history is mirrored in memory and only
 * replaced after a transaction completes, so `snapshot()` never shows an uncommitted or
 * failed write. Every read-modify-write runs inside one readwrite transaction, which
 * IndexedDB serializes across tabs.
 */

export const HISTORY_DB_NAME = 'poker-coach-history';
const HISTORY_DB_VERSION = 1;
/** Attempts keyed by an auto-incrementing number, so key order is history order. */
const ATTEMPTS_STORE = 'attempts';
const META_STORE = 'meta';
/** Bumped by every committed change; lets a tab detect that another tab wrote. */
const VERSION_KEY = 'version';

type Normalize = (item: HistoryItem, index: number) => HistoryItem;
type Mutator = (latest: HistoryItem[]) => HistoryItem[];

interface Snapshot {
  items: HistoryItem[];
  keys: IDBValidKey[];
  version: number;
}

export interface HistoryMutateOptions {
  /** Ask the browser to flush to disk before reporting success. Used for migration, restore and clear. */
  strict?: boolean;
}

export interface HistoryDatabase {
  /** Committed history as fresh objects the caller may keep or change. */
  snapshot(): HistoryItem[];
  /** Atomic read-modify-write. Rejects with the mutator's own error, or with a storage error. */
  mutate(mutator: Mutator, options?: HistoryMutateOptions): Promise<HistoryItem[]>;
  /** Re-read from disk if another tab has written since the last read. */
  refresh(): Promise<void>;
  close(): void;
}

export interface HistoryDatabaseOptions {
  normalize: Normalize;
  /** Called for failures of the store itself (quota, closed database), never for mutator errors. */
  onStorageFailure?: (error: unknown) => void;
}

const copy = (items: HistoryItem[]): HistoryItem[] => items.map(item => ({ ...item }));

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(HISTORY_DB_NAME, HISTORY_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ATTEMPTS_STORE)) db.createObjectStore(ATTEMPTS_STORE, { autoIncrement: true });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open the history database.'));
    request.onblocked = () => reject(new Error('The history database is blocked by another tab.'));
  });
}

export async function openHistoryDatabase(
  factory: IDBFactory,
  { normalize, onStorageFailure }: HistoryDatabaseOptions,
): Promise<HistoryDatabase> {
  const db = await openDatabase(factory);
  let cache: Snapshot = { items: [], keys: [], version: -1 };
  let closed = false;

  /** Read everything inside an existing transaction, then hand over the snapshot. */
  function readAll(tx: IDBTransaction, version: number, done: (snapshot: Snapshot) => void): void {
    const store = tx.objectStore(ATTEMPTS_STORE);
    const values = store.getAll();
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      // Derived fields (mastery key, skill ids) follow the current code, as they did
      // when localStorage history was re-normalized on every load.
      done({ items: (values.result as HistoryItem[]).map(normalize), keys: keys.result, version });
    };
  }

  function storedVersion(tx: IDBTransaction, done: (version: number) => void): void {
    const request = tx.objectStore(META_STORE).get(VERSION_KEY);
    request.onsuccess = () => done(typeof request.result === 'number' ? request.result : 0);
  }

  function refresh(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (closed) return resolve();
      let tx: IDBTransaction;
      try {
        tx = db.transaction([ATTEMPTS_STORE, META_STORE], 'readonly');
      } catch (error) {
        return reject(error);
      }
      let next: Snapshot | undefined;
      storedVersion(tx, version => {
        if (version === cache.version) return;
        readAll(tx, version, snapshot => {
          next = snapshot;
        });
      });
      tx.oncomplete = () => {
        if (next) cache = next;
        resolve();
      };
      tx.onabort = () => reject(tx.error ?? new Error('Reading the history database failed.'));
    });
  }

  // Other tabs announce their commits; this tab also re-checks when it becomes visible,
  // which covers browsers without BroadcastChannel.
  const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(HISTORY_DB_NAME);
  (channel as { unref?: () => void } | undefined)?.unref?.();
  const refreshQuietly = () => {
    void refresh().catch(() => {
      /* The next write re-reads inside its own transaction. */
    });
  };
  if (channel) channel.onmessage = refreshQuietly;
  const onVisible = () => {
    if (document.visibilityState === 'visible') refreshQuietly();
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);

  function close(): void {
    if (closed) return;
    closed = true;
    channel?.close();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    db.close();
  }
  // A newer version of the app wants to upgrade the schema: step aside rather than block it.
  db.onversionchange = close;

  function mutate(mutator: Mutator, options: HistoryMutateOptions = {}): Promise<HistoryItem[]> {
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = db.transaction(
          [ATTEMPTS_STORE, META_STORE],
          'readwrite',
          options.strict ? { durability: 'strict' } : undefined,
        );
      } catch (error) {
        onStorageFailure?.(error);
        return reject(error);
      }
      const attempts = tx.objectStore(ATTEMPTS_STORE);
      let committed: Snapshot | undefined;
      let mutatorError: { error: unknown } | undefined;
      let storageError: { error: unknown } | undefined;

      const apply = (latest: Snapshot) => {
        let next: HistoryItem[];
        try {
          // A copy of the array, the same record objects: unchanged records are recognised
          // by identity below and are not written again.
          next = mutator([...latest.items]);
        } catch (error) {
          mutatorError = { error };
          tx.abort();
          return;
        }
        if (next.length === latest.items.length && next.every((item, index) => item === latest.items[index])) {
          committed = latest;
          return;
        }
        const items: HistoryItem[] = new Array(next.length);
        const keys: IDBValidKey[] = new Array(next.length);
        const add = (item: HistoryItem, index: number) => {
          const normalized = normalize(item, index);
          items[index] = normalized;
          const request = attempts.add(normalized);
          request.onsuccess = () => {
            keys[index] = request.result;
          };
        };
        try {
          if (next.length < latest.items.length) {
            // Records were removed (clear, or a restore of a shorter backup): rewrite in order.
            attempts.clear();
            next.forEach(add);
          } else {
            next.forEach((item, index) => {
              if (index >= latest.items.length) return add(item, index);
              keys[index] = latest.keys[index];
              if (item === latest.items[index]) {
                items[index] = item;
                return;
              }
              items[index] = normalize(item, index);
              attempts.put(items[index], latest.keys[index]);
            });
          }
          const version = latest.version + 1;
          tx.objectStore(META_STORE).put(version, VERSION_KEY);
          committed = { items, keys, version };
        } catch (error) {
          // A record the store refuses outright (for example one it cannot clone).
          storageError = { error };
          tx.abort();
        }
      };

      storedVersion(tx, version => {
        if (version === cache.version) apply(cache);
        else readAll(tx, version, apply);
      });

      tx.oncomplete = () => {
        if (!committed) return reject(new Error('The history transaction finished without a result.'));
        const changed = committed.version !== cache.version;
        cache = committed;
        if (changed) channel?.postMessage(committed.version);
        resolve(copy(committed.items));
      };
      tx.onabort = () => {
        if (mutatorError) return reject(mutatorError.error);
        const error = storageError?.error ?? tx.error ?? new Error('The history transaction was aborted.');
        onStorageFailure?.(error);
        reject(error);
      };
    });
  }

  await refresh();
  return { snapshot: () => copy(cache.items), mutate, refresh, close };
}
