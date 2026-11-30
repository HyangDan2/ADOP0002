/**
 * WO-05 — persistence.
 *
 * Models live in IndexedDB when the browser has it, and fall back to
 * `localStorage` (then to an in-memory map for the strictest private modes) so
 * the sheet always has somewhere to save. Only whole documents are stored: the
 * schema version travels with each record, and every read goes through
 * `validateModel` before it reaches the UI.
 *
 * No network call happens here. A model never leaves the browser unless the user
 * exports it or explicitly sends a prompt from the AI panel.
 */

import type { CostModel, ModelSnapshot, ModelSummary } from '../engine/cost/types';
import { SAMPLE_FACTORIES } from '../engine/cost/samples';
import { nowIso } from '../engine/cost/model';
import { validateModel } from './modelSchema';

export type StoreName = 'models' | 'snapshots' | 'meta';
export type DriverKind = 'indexeddb' | 'localstorage' | 'memory';

export const SNAPSHOT_LIMIT = 12;
const DB_NAME = 'adop0002';
const DB_VERSION = 1;
const LS_PREFIX = 'adop0002.v1.';

interface StoreDriver {
  readonly kind: DriverKind;
  read<T>(store: StoreName, key: string): Promise<T | undefined>;
  readAll<T>(store: StoreName): Promise<T[]>;
  write(store: StoreName, key: string, value: unknown): Promise<void>;
  remove(store: StoreName, key: string): Promise<void>;
  clear(store: StoreName): Promise<void>;
}

/* ------------------------------ IndexedDB ------------------------------ */

class IndexedDbDriver implements StoreDriver {
  readonly kind = 'indexeddb' as const;
  private readonly db: IDBDatabase;

  constructor(db: IDBDatabase) {
    this.db = db;
  }

  private run<T>(store: StoreName, mode: IDBTransactionMode, action: (objectStore: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      let request: IDBRequest<T>;
      const transaction = this.db.transaction(store, mode);
      try {
        request = action(transaction.objectStore(store));
      } catch (error) {
        reject(error);
        return;
      }
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  async read<T>(store: StoreName, key: string): Promise<T | undefined> {
    const result = await this.run<T | undefined>(store, 'readonly', (objectStore) => objectStore.get(key));
    return result ?? undefined;
  }

  async readAll<T>(store: StoreName): Promise<T[]> {
    const result = await this.run<T[]>(store, 'readonly', (objectStore) => objectStore.getAll());
    return Array.isArray(result) ? result : [];
  }

  async write(store: StoreName, key: string, value: unknown): Promise<void> {
    await this.run(store, 'readwrite', (objectStore) => objectStore.put(value, key));
  }

  async remove(store: StoreName, key: string): Promise<void> {
    await this.run(store, 'readwrite', (objectStore) => objectStore.delete(key));
  }

  async clear(store: StoreName): Promise<void> {
    await this.run(store, 'readwrite', (objectStore) => objectStore.clear());
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB がありません'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of ['models', 'snapshots', 'meta'] as StoreName[]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB を開けません'));
    request.onblocked = () => reject(new Error('IndexedDB がブロックされています'));
    // A private-mode browser can leave `open` pending forever; fall back quickly.
    window.setTimeout(() => reject(new Error('IndexedDB の応答がありません')), 2000);
  });
}

/* ----------------------------- localStorage ---------------------------- */

class LocalStorageDriver implements StoreDriver {
  readonly kind = 'localstorage' as const;
  private readonly storage: Storage;

  constructor(storage: Storage) {
    this.storage = storage;
  }

  private load(store: StoreName): Record<string, unknown> {
    const raw = this.storage.getItem(`${LS_PREFIX}${store}`);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  private save(store: StoreName, data: Record<string, unknown>): void {
    this.storage.setItem(`${LS_PREFIX}${store}`, JSON.stringify(data));
  }

  async read<T>(store: StoreName, key: string): Promise<T | undefined> {
    return this.load(store)[key] as T | undefined;
  }

  async readAll<T>(store: StoreName): Promise<T[]> {
    return Object.values(this.load(store)) as T[];
  }

  async write(store: StoreName, key: string, value: unknown): Promise<void> {
    const data = this.load(store);
    data[key] = value;
    this.save(store, data);
  }

  async remove(store: StoreName, key: string): Promise<void> {
    const data = this.load(store);
    delete data[key];
    this.save(store, data);
  }

  async clear(store: StoreName): Promise<void> {
    this.storage.removeItem(`${LS_PREFIX}${store}`);
  }
}

/* -------------------------------- memory ------------------------------- */

class MemoryDriver implements StoreDriver {
  readonly kind = 'memory' as const;
  private readonly data = new Map<StoreName, Map<string, unknown>>();

  private bucket(store: StoreName): Map<string, unknown> {
    const existing = this.data.get(store);
    if (existing) return existing;
    const next = new Map<string, unknown>();
    this.data.set(store, next);
    return next;
  }

  async read<T>(store: StoreName, key: string): Promise<T | undefined> {
    return this.bucket(store).get(key) as T | undefined;
  }

  async readAll<T>(store: StoreName): Promise<T[]> {
    return [...this.bucket(store).values()] as T[];
  }

  async write(store: StoreName, key: string, value: unknown): Promise<void> {
    this.bucket(store).set(key, value);
  }

  async remove(store: StoreName, key: string): Promise<void> {
    this.bucket(store).delete(key);
  }

  async clear(store: StoreName): Promise<void> {
    this.bucket(store).clear();
  }
}

/* -------------------------------- store -------------------------------- */

let driverPromise: Promise<StoreDriver> | null = null;

export async function resolveDriver(): Promise<StoreDriver> {
  if (driverPromise) return driverPromise;
  driverPromise = (async () => {
    try {
      return new IndexedDbDriver(await openDatabase());
    } catch {
      try {
        if (typeof localStorage !== 'undefined') return new LocalStorageDriver(localStorage);
      } catch {
        /* storage blocked */
      }
      return new MemoryDriver();
    }
  })();
  return driverPromise;
}

/** Test hook: forget the resolved driver. */
export function resetDriverForTests(): void {
  driverPromise = null;
}

function clone<T>(value: T): T {
  return typeof structuredClone === 'function' ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);
}

function summarize(model: CostModel): ModelSummary {
  return {
    id: model.id,
    name: model.name,
    updatedAt: model.updatedAt,
    createdAt: model.createdAt,
    itemCount: model.items.length,
    currency: model.currency,
    scenarioCount: model.scenarios.length,
  };
}

export function describeDriver(kind: DriverKind): string {
  switch (kind) {
    case 'indexeddb':
      return 'IndexedDB';
    case 'localstorage':
      return 'localStorage（IndexedDB が使えないため）';
    default:
      return 'メモリのみ（このタブを閉じると消えます）';
  }
}

export const modelStore = {
  async driverKind(): Promise<DriverKind> {
    return (await resolveDriver()).kind;
  },

  async listModels(): Promise<ModelSummary[]> {
    const driver = await resolveDriver();
    const records = await driver.readAll<unknown>('models');
    const models: ModelSummary[] = [];
    for (const record of records) {
      const parsed = validateModel(record);
      if (parsed.ok && parsed.model) models.push(summarize(parsed.model));
    }
    return models.sort((a, b) =>
      a.updatedAt === b.updatedAt ? a.name.localeCompare(b.name, 'ja') : a.updatedAt < b.updatedAt ? 1 : -1,
    );
  },

  async loadModel(id: string): Promise<CostModel | undefined> {
    const driver = await resolveDriver();
    const record = await driver.read<unknown>('models', id);
    if (!record) return undefined;
    const parsed = validateModel(record);
    return parsed.ok ? parsed.model : undefined;
  },

  async saveModel(model: CostModel): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('models', model.id, clone(model));
  },

  async deleteModel(id: string): Promise<void> {
    const driver = await resolveDriver();
    await driver.remove('models', id);
    const snapshots = await driver.readAll<ModelSnapshot>('snapshots');
    for (const snapshot of snapshots) {
      if (snapshot.modelId === id) await driver.remove('snapshots', snapshot.id);
    }
    if ((await driver.read<string>('meta', 'activeModelId')) === id) {
      await driver.remove('meta', 'activeModelId');
    }
  },

  async getActiveModelId(): Promise<string | null> {
    const driver = await resolveDriver();
    return (await driver.read<string>('meta', 'activeModelId')) ?? null;
  },

  async setActiveModelId(id: string): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', 'activeModelId', id);
  },

  async listSnapshots(modelId: string): Promise<ModelSnapshot[]> {
    const driver = await resolveDriver();
    const records = await driver.readAll<ModelSnapshot>('snapshots');
    return records
      .filter((snapshot) => snapshot && snapshot.modelId === modelId)
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  },

  async addSnapshot(snapshot: ModelSnapshot): Promise<ModelSnapshot[]> {
    const driver = await resolveDriver();
    await driver.write('snapshots', snapshot.id, clone(snapshot));
    const all = (await driver.readAll<ModelSnapshot>('snapshots'))
      .filter((entry) => entry && entry.modelId === snapshot.modelId)
      .sort((a, b) => (a.at < b.at ? 1 : -1));
    for (const stale of all.slice(SNAPSHOT_LIMIT)) {
      await driver.remove('snapshots', stale.id);
    }
    return all.slice(0, SNAPSHOT_LIMIT);
  },

  async deleteSnapshot(id: string): Promise<void> {
    const driver = await resolveDriver();
    await driver.remove('snapshots', id);
  },

  /** Seed the two sample models on a first visit; returns the active model id. */
  async ensureSeed(): Promise<string> {
    const driver = await resolveDriver();
    const existing = await modelStore.listModels();
    if (existing.length > 0) {
      const active = await modelStore.getActiveModelId();
      if (active && existing.some((model) => model.id === active)) return active;
      await modelStore.setActiveModelId(existing[0].id);
      return existing[0].id;
    }
    const stamp = nowIso();
    let first = '';
    for (const [index, factory] of SAMPLE_FACTORIES.entries()) {
      const model = factory.create();
      // Distinct timestamps keep the catalog order in the switcher (newest first).
      const updatedAt = new Date(Date.parse(stamp) - index * 1000).toISOString();
      const record: CostModel = { ...model, createdAt: model.createdAt || stamp, updatedAt };
      await driver.write('models', record.id, record);
      if (!first) first = record.id;
    }
    if (first) await modelStore.setActiveModelId(first);
    return first;
  },

  async clearAll(): Promise<void> {
    const driver = await resolveDriver();
    await driver.clear('models');
    await driver.clear('snapshots');
    await driver.clear('meta');
  },
};
