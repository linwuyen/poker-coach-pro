import { canonicalHoleCombo, postflopContextKey } from './context';
import { stablePostflopNodeHash, validatePostflopTruthNode } from './importer';
import { PostflopTruthContext, PostflopTruthNode, PostflopTruthPackV3, PostflopTruthQuery } from './types';

export interface TruthPackManifest {
  key: string;
  packId: string;
  version: string;
  importedAt: string;
  sourceReference: string;
  nodeCount: number;
  skippedCount: number;
  contentBytes: number;
}
export interface TruthStoreDiagnostics {
  backend: 'indexeddb' | 'memory';
  nodes: number;
  contexts: number;
  packs: number;
  approximateBytes: number;
}
export interface PostflopTruthStore {
  readonly backend: 'indexeddb' | 'memory';
  putPack(pack: PostflopTruthPackV3): Promise<{ imported: number; skipped: number }>;
  putNodes(
    nodes: PostflopTruthNode[],
    manifest?: Omit<TruthPackManifest, 'nodeCount' | 'skippedCount' | 'contentBytes'>,
  ): Promise<{ imported: number; skipped: number }>;
  putManifest(manifest: TruthPackManifest): Promise<void>;
  findExact(query: PostflopTruthQuery): Promise<PostflopTruthNode | undefined>;
  getNode(key: string): Promise<PostflopTruthNode | undefined>;
  listNodes(limit?: number): Promise<PostflopTruthNode[]>;
  listManifests(): Promise<TruthPackManifest[]>;
  iterateNodes(): AsyncGenerator<PostflopTruthNode>;
  diagnostics(): Promise<TruthStoreDiagnostics>;
  clear(): Promise<void>;
}
interface StoredNode {
  key: string;
  contextKey: string;
  node: PostflopTruthNode;
  bytes: number;
}
const nodeKey = (node: PostflopTruthNode) => `${node.id}@${node.version}`;
function queryContextKey(query: PostflopTruthQuery) {
  const required: Array<keyof PostflopTruthContext> = [
    'format',
    'tableSize',
    'street',
    'heroPosition',
    'villainPosition',
    'playersInHand',
    'effectiveStackBB',
    'potBB',
    'spr',
    'toCallBB',
    'board',
    'preflopLine',
    'streetLine',
  ];
  if (required.some(key => query[key] === undefined)) return;
  try {
    return postflopContextKey(query as PostflopTruthContext);
  } catch {
    return;
  }
}
function exactComboExists(node: PostflopTruthNode, query: PostflopTruthQuery) {
  if (!query.heroCards) return false;
  try {
    return Boolean(node.strategyByCombo[canonicalHoleCombo(query.heroCards)]);
  } catch {
    return false;
  }
}
const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

class MemoryTruthStore implements PostflopTruthStore {
  readonly backend = 'memory' as const;
  private nodes = new Map<string, StoredNode>();
  private contexts = new Map<string, Set<string>>();
  private manifests = new Map<string, TruthPackManifest>();
  async putPack(pack: PostflopTruthPackV3) {
    if (
      !pack ||
      pack.schemaVersion !== 3 ||
      !pack.packId ||
      !pack.version ||
      !pack.sourceReference ||
      !Array.isArray(pack.nodes)
    )
      throw new Error('Invalid postflop truth pack v3.');
    return this.putNodes(pack.nodes, {
      key: `${pack.packId}@${pack.version}`,
      packId: pack.packId,
      version: pack.version,
      importedAt: new Date().toISOString(),
      sourceReference: pack.sourceReference,
    });
  }
  async putNodes(
    nodes: PostflopTruthNode[],
    manifest?: Omit<TruthPackManifest, 'nodeCount' | 'skippedCount' | 'contentBytes'>,
  ) {
    let imported = 0,
      skipped = 0,
      contentBytes = 0;
    for (const candidate of nodes) {
      const node = validatePostflopTruthNode(candidate),
        key = nodeKey(node),
        existing = this.nodes.get(key);
      if (existing) {
        if ((existing.node.contentHash || stablePostflopNodeHash(existing.node)) !== node.contentHash)
          throw new Error(`${key} is immutable; publish a new version.`);
        skipped++;
        continue;
      }
      const contextKey = postflopContextKey(node.context),
        bytes = bytesOf(node);
      this.nodes.set(key, { key, contextKey, node, bytes });
      const set = this.contexts.get(contextKey) || new Set<string>();
      set.add(key);
      this.contexts.set(contextKey, set);
      imported++;
      contentBytes += bytes;
    }
    if (manifest) await this.putManifest({ ...manifest, nodeCount: imported, skippedCount: skipped, contentBytes });
    return { imported, skipped };
  }
  async putManifest(manifest: TruthPackManifest) {
    this.manifests.set(manifest.key, { ...manifest });
  }
  async findExact(query: PostflopTruthQuery) {
    const contextKey = queryContextKey(query);
    if (!contextKey) return;
    const matches = [...(this.contexts.get(contextKey) || [])]
      .map(key => this.nodes.get(key)?.node)
      .filter((node): node is PostflopTruthNode =>
        Boolean(node && node.source.trustTier === 'verified-solver' && exactComboExists(node, query)),
      );
    return matches.length === 1 ? matches[0] : undefined;
  }
  async getNode(key: string) {
    return this.nodes.get(key)?.node;
  }
  async listNodes(limit = Number.MAX_SAFE_INTEGER) {
    return [...this.nodes.values()].slice(0, limit).map(v => v.node);
  }
  async listManifests() {
    return [...this.manifests.values()].sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  }
  async *iterateNodes() {
    for (const record of this.nodes.values()) yield record.node;
  }
  async diagnostics() {
    return {
      backend: this.backend,
      nodes: this.nodes.size,
      contexts: this.contexts.size,
      packs: this.manifests.size,
      approximateBytes: [...this.nodes.values()].reduce((s, v) => s + v.bytes, 0),
    };
  }
  async clear() {
    this.nodes.clear();
    this.contexts.clear();
    this.manifests.clear();
  }
}

const DB_NAME = 'poker-coach-truth-v3',
  DB_VERSION = 2,
  NODE_STORE = 'nodes',
  PACK_STORE = 'packs',
  CONTEXT_STORE = 'contexts',
  CONTEXT_INDEX = 'contextKey';
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      let nodeStore: IDBObjectStore;
      if (!db.objectStoreNames.contains(NODE_STORE)) nodeStore = db.createObjectStore(NODE_STORE, { keyPath: 'key' });
      else nodeStore = request.transaction!.objectStore(NODE_STORE);
      if (!nodeStore.indexNames.contains(CONTEXT_INDEX))
        nodeStore.createIndex(CONTEXT_INDEX, 'contextKey', { unique: false });
      if (!db.objectStoreNames.contains(PACK_STORE)) db.createObjectStore(PACK_STORE, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(CONTEXT_STORE)) db.createObjectStore(CONTEXT_STORE, { keyPath: 'contextKey' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB open failed.'));
  });
}
function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

class IndexedDbTruthStore implements PostflopTruthStore {
  readonly backend = 'indexeddb' as const;
  async putPack(pack: PostflopTruthPackV3) {
    if (
      !pack ||
      pack.schemaVersion !== 3 ||
      !pack.packId ||
      !pack.version ||
      !pack.sourceReference ||
      !Array.isArray(pack.nodes)
    )
      throw new Error('Invalid postflop truth pack v3.');
    return this.putNodes(pack.nodes, {
      key: `${pack.packId}@${pack.version}`,
      packId: pack.packId,
      version: pack.version,
      importedAt: new Date().toISOString(),
      sourceReference: pack.sourceReference,
    });
  }
  async putNodes(
    nodes: PostflopTruthNode[],
    manifest?: Omit<TruthPackManifest, 'nodeCount' | 'skippedCount' | 'contentBytes'>,
  ) {
    const db = await openDb();
    let imported = 0,
      skipped = 0,
      contentBytes = 0;
    try {
      for (const candidate of nodes) {
        const node = validatePostflopTruthNode(candidate),
          key = nodeKey(node);
        const existing = await requestValue(
          db.transaction(NODE_STORE, 'readonly').objectStore(NODE_STORE).get(key) as IDBRequest<StoredNode | undefined>,
        );
        if (existing) {
          if ((existing.node.contentHash || stablePostflopNodeHash(existing.node)) !== node.contentHash)
            throw new Error(`${key} is immutable; publish a new version.`);
          skipped++;
          continue;
        }
        const record: StoredNode = { key, contextKey: postflopContextKey(node.context), node, bytes: bytesOf(node) };
        const tx = db.transaction([NODE_STORE, CONTEXT_STORE], 'readwrite');
        tx.objectStore(NODE_STORE).add(record);
        tx.objectStore(CONTEXT_STORE).put({ contextKey: record.contextKey });
        await transactionDone(tx);
        imported++;
        contentBytes += record.bytes;
      }
      if (manifest) await this.putManifest({ ...manifest, nodeCount: imported, skippedCount: skipped, contentBytes });
      return { imported, skipped };
    } finally {
      db.close();
    }
  }
  async putManifest(manifest: TruthPackManifest) {
    const db = await openDb();
    try {
      const tx = db.transaction(PACK_STORE, 'readwrite');
      tx.objectStore(PACK_STORE).put({ ...manifest });
      await transactionDone(tx);
    } finally {
      db.close();
    }
  }
  async findExact(query: PostflopTruthQuery) {
    const contextKey = queryContextKey(query);
    if (!contextKey) return;
    const db = await openDb();
    try {
      const records = await requestValue(
        db
          .transaction(NODE_STORE, 'readonly')
          .objectStore(NODE_STORE)
          .index(CONTEXT_INDEX)
          .getAll(contextKey) as IDBRequest<StoredNode[]>,
      );
      const matches = records
        .map(r => r.node)
        .filter(node => node.source.trustTier === 'verified-solver' && exactComboExists(node, query));
      return matches.length === 1 ? matches[0] : undefined;
    } finally {
      db.close();
    }
  }
  async getNode(key: string) {
    const db = await openDb();
    try {
      return (
        await requestValue(
          db.transaction(NODE_STORE, 'readonly').objectStore(NODE_STORE).get(key) as IDBRequest<StoredNode | undefined>,
        )
      )?.node;
    } finally {
      db.close();
    }
  }
  async listNodes(limit = 1000) {
    const db = await openDb();
    try {
      return (
        await requestValue(
          db.transaction(NODE_STORE, 'readonly').objectStore(NODE_STORE).getAll(undefined, limit) as IDBRequest<
            StoredNode[]
          >,
        )
      ).map(v => v.node);
    } finally {
      db.close();
    }
  }
  async listManifests() {
    const db = await openDb();
    try {
      return (
        await requestValue(
          db.transaction(PACK_STORE, 'readonly').objectStore(PACK_STORE).getAll() as IDBRequest<TruthPackManifest[]>,
        )
      ).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
    } finally {
      db.close();
    }
  }
  async *iterateNodes() {
    const db = await openDb();
    try {
      let lower: IDBValidKey | undefined;
      while (true) {
        const tx = db.transaction(NODE_STORE, 'readonly'),
          store = tx.objectStore(NODE_STORE),
          range = lower === undefined ? undefined : IDBKeyRange.lowerBound(lower, true);
        const batch = await requestValue(store.getAll(range, 500) as IDBRequest<StoredNode[]>);
        if (!batch.length) break;
        for (const record of batch) {
          yield record.node;
          lower = record.key;
        }
        if (batch.length < 500) break;
      }
    } finally {
      db.close();
    }
  }
  async diagnostics() {
    const db = await openDb();
    try {
      const tx = db.transaction([NODE_STORE, PACK_STORE, CONTEXT_STORE], 'readonly');
      const nodes = await requestValue(tx.objectStore(NODE_STORE).count()),
        contexts = await requestValue(tx.objectStore(CONTEXT_STORE).count()),
        manifests = await requestValue(tx.objectStore(PACK_STORE).getAll() as IDBRequest<TruthPackManifest[]>);
      return {
        backend: this.backend,
        nodes,
        contexts,
        packs: manifests.length,
        approximateBytes: manifests.reduce((sum, m) => sum + (m.contentBytes || 0), 0),
      };
    } finally {
      db.close();
    }
  }
  async clear() {
    const db = await openDb();
    try {
      const tx = db.transaction([NODE_STORE, PACK_STORE, CONTEXT_STORE], 'readwrite');
      tx.objectStore(NODE_STORE).clear();
      tx.objectStore(PACK_STORE).clear();
      tx.objectStore(CONTEXT_STORE).clear();
      await transactionDone(tx);
    } finally {
      db.close();
    }
  }
}
let singleton: PostflopTruthStore | undefined;
export function createPostflopTruthStore(forceMemory = false): PostflopTruthStore {
  return forceMemory || typeof indexedDB === 'undefined' ? new MemoryTruthStore() : new IndexedDbTruthStore();
}
export function getPostflopTruthStore() {
  if (!singleton) singleton = createPostflopTruthStore();
  return singleton;
}
export async function importPostflopTruthNdjson(
  lines: AsyncIterable<string>,
  store: PostflopTruthStore,
  meta: { packId: string; version: string; sourceReference: string },
) {
  let imported = 0,
    skipped = 0,
    contentBytes = 0;
  for await (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    contentBytes += new TextEncoder().encode(line).byteLength;
    const result = await store.putNodes([JSON.parse(line) as PostflopTruthNode]);
    imported += result.imported;
    skipped += result.skipped;
  }
  await store.putManifest({
    key: `${meta.packId}@${meta.version}`,
    packId: meta.packId,
    version: meta.version,
    importedAt: new Date().toISOString(),
    sourceReference: meta.sourceReference,
    nodeCount: imported,
    skippedCount: skipped,
    contentBytes,
  });
  return { imported, skipped };
}
export async function* textFileLines(file: Blob): AsyncGenerator<string> {
  const stream = file.stream().pipeThrough(new TextDecoderStream()),
    reader = stream.getReader();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const parts = pending.split(/\r?\n/);
      pending = parts.pop() || '';
      for (const line of parts) yield line;
    }
    if (pending) yield pending;
  } finally {
    reader.releaseLock();
  }
}
