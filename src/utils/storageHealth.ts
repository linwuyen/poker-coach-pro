/**
 * Every write to browser storage can fail: the origin has a quota, shared with every
 * other page on the same host, and storage can be disabled. This module lets write
 * sites report a failure once, in one place, so the learner is told instead of silently
 * losing a decision.
 */

export type StorageFailureReason = 'quota' | 'unavailable';

export interface StorageFailure {
  reason: StorageFailureReason;
  at: number;
}

type StorageFailureListener = (failure: StorageFailure) => void;

const listeners = new Set<StorageFailureListener>();

export function subscribeStorageFailure(listener: StorageFailureListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function reportStorageFailure(error: unknown): StorageFailure {
  const failure: StorageFailure = { reason: isQuotaError(error) ? 'quota' : 'unavailable', at: Date.now() };
  listeners.forEach(listener => {
    try {
      listener(failure);
    } catch {
      /* A broken listener must not turn a reported failure into a second one. */
    }
  });
  return failure;
}

/** Chromium/Safari use QuotaExceededError (code 22); Firefox uses NS_ERROR_DOM_QUOTA_REACHED (code 1014). */
export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, code } = error as { name?: unknown; code?: unknown };
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014;
}

/** One recorded decision is about 1,030 characters; rounded up so the warning errs early. */
export const APPROX_CHARS_PER_DECISION = 1100;
export const LOW_HEADROOM_DECISIONS = 300;
export const STORAGE_PROBE_KEY = 'poker_storage_probe';
/** Browser text storage is UTF-16: two bytes per character. */
const LOW_HEADROOM_BYTES = APPROX_CHARS_PER_DECISION * LOW_HEADROOM_DECISIONS * 2;

export interface StorageStatus {
  /** Bytes this origin uses, including other apps on the same host. Undefined when the browser will not say. */
  usedBytes?: number;
  /** True when fewer than LOW_HEADROOM_DECISIONS more decisions are certain to fit. */
  lowHeadroom: boolean;
}

type ProbeStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
type StorageEstimator = () => Promise<{ usage?: number; quota?: number }>;

function browserStorage(): ProbeStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function browserEstimator(): StorageEstimator | undefined {
  const manager = typeof navigator === 'undefined' ? undefined : navigator.storage;
  return manager?.estimate ? () => manager.estimate() : undefined;
}

/**
 * localStorage quotas differ between browsers and are not exposed, so headroom is
 * measured rather than assumed: try to reserve the space the next decisions need, then
 * release it at once.
 */
export function readLocalStorageStatus(storage: ProbeStorage | undefined = browserStorage()): StorageStatus {
  if (!storage) return { usedBytes: 0, lowHeadroom: false };
  let usedChars = 0;
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key === null || key === STORAGE_PROBE_KEY) continue;
      usedChars += key.length + (storage.getItem(key)?.length ?? 0);
    }
  } catch {
    return { usedBytes: usedChars * 2, lowHeadroom: false };
  }
  let lowHeadroom = false;
  try {
    storage.setItem(STORAGE_PROBE_KEY, 'x'.repeat(APPROX_CHARS_PER_DECISION * LOW_HEADROOM_DECISIONS));
  } catch (error) {
    lowHeadroom = isQuotaError(error);
  } finally {
    try {
      storage.removeItem(STORAGE_PROBE_KEY);
    } catch {
      /* Nothing was reserved if the store is unavailable. */
    }
  }
  return { usedBytes: usedChars * 2, lowHeadroom };
}

/** IndexedDB shares the origin quota the browser reports through the Storage API. */
export async function readOriginStorageStatus(
  estimate: StorageEstimator | undefined = browserEstimator(),
): Promise<StorageStatus> {
  if (!estimate) return { lowHeadroom: false };
  try {
    const { usage, quota } = await estimate();
    return {
      usedBytes: usage,
      lowHeadroom: typeof usage === 'number' && typeof quota === 'number' && quota - usage < LOW_HEADROOM_BYTES,
    };
  } catch {
    return { lowHeadroom: false };
  }
}

/** Headroom for wherever training history is actually kept. */
export function readStorageStatus(backend: 'indexeddb' | 'localstorage'): Promise<StorageStatus> {
  return backend === 'indexeddb' ? readOriginStorageStatus() : Promise.resolve(readLocalStorageStatus());
}

export function formatStorageSize(bytes: number | undefined): string {
  if (bytes === undefined) return '無法取得';
  const megabytes = bytes / (1024 * 1024);
  return megabytes < 0.1 ? '不到 0.1 MB' : `${megabytes.toFixed(1)} MB`;
}
