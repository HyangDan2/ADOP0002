/**
 * Persistence for the ML platform.
 *
 * The same three-tier strategy as the cost sheet (IndexedDB → localStorage →
 * memory), in a separate database so a project document never collides with a
 * legacy cost model. A project stores its schema, its measured rows and its
 * seeds. Run summaries and the evolution log are stored beside it; fitted models
 * are *not* persisted — they are cheap to retrain and a stale serialized tree
 * would be a trap.
 */

import { validateProject, projectSummary, newId, nowIso } from '../engine/ml/schema';
import type { HistoryPoint } from '../engine/ml/history';
import type { ModelRegistry, TrainingRecord } from '../engine/ml/registry';
import type { DatasetRevision, SchemaRevision } from '../engine/ml/revisions';
import type {
  EvolutionEntry,
  MlProject,
  ProjectSummary,
  RunSummary,
  Snapshot,
} from '../engine/ml/types';

export type DriverKind = 'indexeddb' | 'localstorage' | 'memory';
type StoreName = 'projects' | 'snapshots' | 'meta';

const DB_NAME = 'adop0002.ml';
const DB_VERSION = 1;
const PREFIX = 'adop0002.ml.v1.';
export const SNAPSHOT_LIMIT = 8;

interface Driver {
  readonly kind: DriverKind;
  read<T>(store: StoreName, key: string): Promise<T | undefined>;
  readAll<T>(store: StoreName): Promise<T[]>;
  write(store: StoreName, key: string, value: unknown): Promise<void>;
  remove(store: StoreName, key: string): Promise<void>;
  clear(store: StoreName): Promise<void>;
}

class IdbDriver implements Driver {
  readonly kind = 'indexeddb' as const;
  constructor(private readonly db: IDBDatabase) {}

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
    return (await this.run<T | undefined>(store, 'readonly', (objectStore) => objectStore.get(key))) ?? undefined;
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
      for (const name of ['projects', 'snapshots', 'meta'] as StoreName[]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB を開けません'));
    request.onblocked = () => reject(new Error('IndexedDB がブロックされています'));
    window.setTimeout(() => reject(new Error('IndexedDB の応答がありません')), 2000);
  });
}

class LsDriver implements Driver {
  readonly kind = 'localstorage' as const;
  constructor(private readonly storage: Storage) {}

  private load(store: StoreName): Record<string, unknown> {
    const raw = this.storage.getItem(`${PREFIX}${store}`);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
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
    this.storage.setItem(`${PREFIX}${store}`, JSON.stringify(data));
  }

  async remove(store: StoreName, key: string): Promise<void> {
    const data = this.load(store);
    delete data[key];
    this.storage.setItem(`${PREFIX}${store}`, JSON.stringify(data));
  }

  async clear(store: StoreName): Promise<void> {
    this.storage.removeItem(`${PREFIX}${store}`);
  }
}

class MemDriver implements Driver {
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

let driverPromise: Promise<Driver> | null = null;

export async function resolveDriver(): Promise<Driver> {
  if (driverPromise) return driverPromise;
  driverPromise = (async () => {
    try {
      return new IdbDriver(await openDatabase());
    } catch {
      try {
        if (typeof localStorage !== 'undefined') return new LsDriver(localStorage);
      } catch {
        /* storage blocked */
      }
      return new MemDriver();
    }
  })();
  return driverPromise;
}

/** Test hook: forget the resolved driver. */
export function resetDriverForTests(): void {
  driverPromise = null;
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

function clone<T>(value: T): T {
  return typeof structuredClone === 'function' ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);
}

function runKey(projectId: string): string {
  return `run:${projectId}`;
}

function evolutionKey(projectId: string): string {
  return `evolution:${projectId}`;
}

function historyKey(projectId: string): string {
  return `history:${projectId}`;
}

function registryKey(projectId: string): string {
  return `registry:${projectId}`;
}

function runsKey(projectId: string): string {
  return `runs:${projectId}`;
}

function schemaRevisionsKey(projectId: string): string {
  return `schema-revisions:${projectId}`;
}

function datasetRevisionsKey(projectId: string): string {
  return `dataset-revisions:${projectId}`;
}

function retrainPolicyKey(projectId: string): string {
  return `retrain-policy:${projectId}`;
}

function trainingConfigKey(projectId: string): string {
  return `training-config:${projectId}`;
}

export interface StoredTrainingConfig {
  algorithms: string[];
  folds: number;
  holdout: number;
}

export const mlStore = {
  async driverKind(): Promise<DriverKind> {
    return (await resolveDriver()).kind;
  },

  async listProjects(): Promise<ProjectSummary[]> {
    const driver = await resolveDriver();
    const records = await driver.readAll<unknown>('projects');
    const summaries: ProjectSummary[] = [];
    for (const record of records) {
      const parsed = validateProject(record);
      if (parsed.ok && parsed.project) summaries.push(projectSummary(parsed.project));
    }
    return summaries.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  },

  async loadProject(id: string): Promise<MlProject | undefined> {
    const driver = await resolveDriver();
    const record = await driver.read<unknown>('projects', id);
    if (!record) return undefined;
    const parsed = validateProject(record);
    return parsed.ok ? parsed.project : undefined;
  },

  async saveProject(project: MlProject): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('projects', project.id, clone(project));
  },

  async deleteProject(id: string): Promise<void> {
    const driver = await resolveDriver();
    await driver.remove('projects', id);
    await driver.remove('meta', runKey(id));
    await driver.remove('meta', evolutionKey(id));
    await driver.remove('meta', historyKey(id));
    await driver.remove('meta', registryKey(id));
    await driver.remove('meta', runsKey(id));
    await driver.remove('meta', schemaRevisionsKey(id));
    await driver.remove('meta', datasetRevisionsKey(id));
    await driver.remove('meta', retrainPolicyKey(id));
    await driver.remove('meta', trainingConfigKey(id));
    const snapshots = await driver.readAll<Snapshot>('snapshots');
    for (const snapshot of snapshots) {
      if (snapshot && snapshot.projectId === id) await driver.remove('snapshots', snapshot.id);
    }
    if ((await driver.read<string>('meta', 'activeProjectId')) === id) {
      await driver.remove('meta', 'activeProjectId');
    }
  },

  async getActiveProjectId(): Promise<string | null> {
    const driver = await resolveDriver();
    return (await driver.read<string>('meta', 'activeProjectId')) ?? null;
  },

  async setActiveProjectId(id: string): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', 'activeProjectId', id);
  },

  async saveRunSummary(projectId: string, summary: RunSummary): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', runKey(projectId), clone(summary));
  },

  async loadRunSummary(projectId: string): Promise<RunSummary | undefined> {
    const driver = await resolveDriver();
    return driver.read<RunSummary>('meta', runKey(projectId));
  },

  async clearHistory(projectId: string): Promise<void> {
    const driver = await resolveDriver();
    await driver.remove('meta', runKey(projectId));
    await driver.remove('meta', evolutionKey(projectId));
    await driver.remove('meta', historyKey(projectId));
  },

  /** WO-02: model versions, champion trail and the training history list. */
  async loadRegistry(projectId: string): Promise<ModelRegistry> {
    const driver = await resolveDriver();
    const stored = await driver.read<ModelRegistry>('meta', registryKey(projectId));
    if (!stored || !Array.isArray(stored.versions)) {
      return { versions: [], championVersionId: null, trail: [] };
    }
    return {
      versions: stored.versions,
      championVersionId: stored.championVersionId ?? null,
      trail: Array.isArray(stored.trail) ? stored.trail : [],
    };
  },

  async saveRegistry(projectId: string, registry: ModelRegistry): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', registryKey(projectId), clone(registry));
  },

  async loadTrainingRecords(projectId: string): Promise<TrainingRecord[]> {
    const driver = await resolveDriver();
    const stored = await driver.read<TrainingRecord[]>('meta', runsKey(projectId));
    return Array.isArray(stored) ? stored : [];
  },

  async saveTrainingRecords(projectId: string, records: TrainingRecord[]): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', runsKey(projectId), clone(records));
  },

  async loadSchemaRevisions(projectId: string): Promise<SchemaRevision[]> {
    const driver = await resolveDriver();
    const stored = await driver.read<SchemaRevision[]>('meta', schemaRevisionsKey(projectId));
    return Array.isArray(stored) ? stored : [];
  },

  async saveSchemaRevisions(projectId: string, revisions: SchemaRevision[]): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', schemaRevisionsKey(projectId), clone(revisions));
  },

  async loadDatasetRevisions(projectId: string): Promise<DatasetRevision[]> {
    const driver = await resolveDriver();
    const stored = await driver.read<DatasetRevision[]>('meta', datasetRevisionsKey(projectId));
    return Array.isArray(stored) ? stored : [];
  },

  async saveDatasetRevisions(projectId: string, revisions: DatasetRevision[]): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', datasetRevisionsKey(projectId), clone(revisions));
  },

  async loadRetrainPolicy(projectId: string): Promise<'auto' | 'manual'> {
    const driver = await resolveDriver();
    const stored = await driver.read<string>('meta', retrainPolicyKey(projectId));
    return stored === 'manual' ? 'manual' : 'auto';
  },

  async saveRetrainPolicy(projectId: string, policy: 'auto' | 'manual'): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', retrainPolicyKey(projectId), policy);
  },

  async loadTrainingConfig(projectId: string): Promise<StoredTrainingConfig | undefined> {
    const driver = await resolveDriver();
    const stored = await driver.read<StoredTrainingConfig>('meta', trainingConfigKey(projectId));
    if (!stored || !Array.isArray(stored.algorithms)) return undefined;
    return stored;
  },

  async saveTrainingConfig(projectId: string, config: StoredTrainingConfig): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', trainingConfigKey(projectId), clone(config));
  },

  async getSnapshot(id: string): Promise<Snapshot | undefined> {
    const driver = await resolveDriver();
    return driver.read<Snapshot>('snapshots', id);
  },

  async renameSnapshot(id: string, label: string): Promise<void> {
    const driver = await resolveDriver();
    const snapshot = await driver.read<Snapshot>('snapshots', id);
    if (!snapshot) return;
    await driver.write('snapshots', id, { ...snapshot, label });
  },

  /** Phase 2: per-round, per-algorithm scores for the evolution chart. */
  async saveHistory(projectId: string, points: HistoryPoint[]): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', historyKey(projectId), clone(points));
  },

  async loadHistory(projectId: string): Promise<HistoryPoint[]> {
    const driver = await resolveDriver();
    const points = await driver.read<HistoryPoint[]>('meta', historyKey(projectId));
    return Array.isArray(points) ? points : [];
  },

  async saveEvolution(projectId: string, entries: EvolutionEntry[]): Promise<void> {
    const driver = await resolveDriver();
    await driver.write('meta', evolutionKey(projectId), clone(entries));
  },

  async loadEvolution(projectId: string): Promise<EvolutionEntry[]> {
    const driver = await resolveDriver();
    const entries = await driver.read<EvolutionEntry[]>('meta', evolutionKey(projectId));
    return Array.isArray(entries) ? entries : [];
  },

  async listSnapshots(projectId: string): Promise<Snapshot[]> {
    const driver = await resolveDriver();
    const all = await driver.readAll<Snapshot>('snapshots');
    return all
      .filter((snapshot) => snapshot && snapshot.projectId === projectId)
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  },

  async addSnapshot(snapshot: Snapshot): Promise<Snapshot[]> {
    const driver = await resolveDriver();
    await driver.write('snapshots', snapshot.id, clone(snapshot));
    const all = await mlStore.listSnapshots(snapshot.projectId);
    for (const stale of all.slice(SNAPSHOT_LIMIT)) {
      await driver.remove('snapshots', stale.id);
    }
    return all.slice(0, SNAPSHOT_LIMIT);
  },

  async deleteSnapshot(id: string): Promise<void> {
    const driver = await resolveDriver();
    await driver.remove('snapshots', id);
  },

  /** First visit: install the ML verification project (schema only, no rows). */
  async ensureSeed(seedProject: () => MlProject): Promise<string> {
    const existing = await mlStore.listProjects();
    if (existing.length > 0) {
      const active = await mlStore.getActiveProjectId();
      if (active && existing.some((project) => project.id === active)) return active;
      await mlStore.setActiveProjectId(existing[0].id);
      return existing[0].id;
    }
    const project = seedProject();
    const driver = await resolveDriver();
    await driver.write('projects', project.id, project);
    await mlStore.setActiveProjectId(project.id);
    return project.id;
  },

  async clearAll(): Promise<void> {
    const driver = await resolveDriver();
    await driver.clear('projects');
    await driver.clear('snapshots');
    await driver.clear('meta');
  },

  /** Delete every derived document for a project (models, runs, revisions). */
  async deleteProjectArtifacts(projectId: string): Promise<void> {
    const driver = await resolveDriver();
    await driver.remove('meta', registryKey(projectId));
    await driver.remove('meta', runsKey(projectId));
    await driver.remove('meta', schemaRevisionsKey(projectId));
    await driver.remove('meta', datasetRevisionsKey(projectId));
    await driver.remove('meta', retrainPolicyKey(projectId));
    await driver.remove('meta', trainingConfigKey(projectId));
  },
};

export function newSnapshotId(): string {
  return newId('snap');
}

export function stampNow(): string {
  return nowIso();
}
