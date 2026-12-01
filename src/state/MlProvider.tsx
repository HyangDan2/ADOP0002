import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createSampleProject, generateMeasuredRows, type GenerationRegime } from '../engine/ml/sample';
import { newId, nowIso, rowsFromCsv, validateProject } from '../engine/ml/schema';
import { prepareBenchmark, finalizeRun, trainAlgorithm } from '../engine/ml/trainer';
import { finalizeRetraining } from '../engine/ml/retrain';
import { predictOne } from '../engine/ml/viz';
import {
  historyFromEvolution,
  historyPointFromRun,
  upsertHistory,
  type HistoryPoint,
} from '../engine/ml/history';
import {
  appendRunVersions,
  buildVersions,
  deleteVersion,
  emptyRegistry,
  promoteVersion,
  rollbackChampion as rollbackRegistry,
  renameVersion,
  type ModelRegistry,
  type ModelVersion,
  type TrainingRecord,
} from '../engine/ml/registry';
import {
  DATASET_REVISION_LIMIT,
  SCHEMA_REVISION_LIMIT,
  capRevisions,
  commitSchemaChange,
  makeDatasetRevision,
  makeSchemaRevision,
  schemaImpact,
  validateRowValues,
  type DatasetRevision,
  type DatasetRevisionKind,
  type SchemaImpact,
  type SchemaRevision,
} from '../engine/ml/revisions';
import type {
  AlgorithmId,
  DataRow,
  EvolutionEntry,
  FeatureSpec,
  FittedChampion,
  MlProject,
  ProjectSummary,
  RunSummary,
  Snapshot,
  TargetSpec,
  TrainingRun,
} from '../engine/ml/types';
import { ALGORITHM_ORDER } from '../engine/ml/types';
import { mlStore, describeDriver, newSnapshotId, type DriverKind } from '../lib/mlStore';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';
export type RetrainPolicy = 'auto' | 'manual';

export interface TrainingConfig {
  algorithms: AlgorithmId[];
  folds: number;
  holdout: number;
}

export const DEFAULT_TRAINING_CONFIG: TrainingConfig = {
  algorithms: [...ALGORITHM_ORDER],
  folds: 5,
  holdout: 0.2,
};

export interface TrainingProgress {
  active: boolean;
  done: number;
  total: number;
  algorithm: string | null;
  phase: 'idle' | 'fit' | 'cv' | 'promote';
}

export interface PredictInput {
  [featureId: string]: string | number;
}

export interface PredictionResult {
  value: number;
  lower: number;
  upper: number;
  algorithmId: AlgorithmId;
  label: string;
  residualSd: number;
  rows: number;
  contributions: Array<{ label: string; impact: number }>;
}

/** VIS-06: one specification scored by every model still fitted in this session. */
export interface AlgorithmPrediction {
  algorithmId: AlgorithmId;
  label: string;
  value: number;
  residualSd: number;
  isChampion: boolean;
}

export interface ActionResult {
  ok: boolean;
  errors?: string[];
  error?: string;
}

interface MlContextValue {
  status: 'loading' | 'ready' | 'error';
  loadError: string | null;
  project: MlProject | null;
  projects: ProjectSummary[];
  run: TrainingRun | null;
  summary: RunSummary | null;
  evolution: EvolutionEntry[];
  /** Per-round, per-algorithm scores (Phase 2 evolution chart). */
  history: HistoryPoint[];
  snapshots: Snapshot[];
  /** WO-02 registry (model versions + champion trail). */
  registry: ModelRegistry;
  models: ModelVersion[];
  championVersionId: string | null;
  trainingRecords: TrainingRecord[];
  schemaRevisions: SchemaRevision[];
  datasetRevisions: DatasetRevision[];
  retrainPolicy: RetrainPolicy;
  trainingConfig: TrainingConfig;
  setTrainingConfig: (patch: Partial<TrainingConfig>) => Promise<void>;
  training: TrainingProgress;
  saveState: SaveState;
  saveError: string | null;
  storageLabel: string;
  storageKind: DriverKind;
  toast: string | null;
  notify: (message: string) => void;
  dismissToast: () => void;
  createSampleProject: () => Promise<void>;
  createProject: (input: { name: string; description?: string; features: FeatureSpec[]; target: TargetSpec }) => Promise<{ ok: boolean; errors: string[] }>;
  selectProject: (id: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  renameProject: (name: string) => Promise<void>;
  updateProject: (patch: { name?: string; description?: string }) => Promise<ActionResult>;
  duplicateProject: (id?: string) => Promise<ActionResult>;
  exportProject: () => string;
  importProject: (text: string) => Promise<{ ok: boolean; errors: string[]; name?: string }>;
  setRetrainPolicy: (policy: RetrainPolicy) => Promise<void>;
  previewSchemaChange: (features: FeatureSpec[], target: TargetSpec) => SchemaImpact | null;
  updateSchema: (features: FeatureSpec[], target: TargetSpec, note?: string) => Promise<{ dropped: number }>;
  revertSchemaRevision: (id: string) => Promise<{ dropped: number }>;
  generateRows: (count: number, regime?: GenerationRegime) => Promise<void>;
  appendRows: (rows: DataRow[], options?: { retrain?: boolean }) => Promise<void>;
  addManualRow: (values: PredictInput, y: number) => Promise<{ ok: boolean; errors: string[] }>;
  updateRow: (id: string, values: PredictInput, y: unknown) => Promise<{ ok: boolean; errors: string[] }>;
  deleteRows: (ids: string[]) => Promise<{ removed: number }>;
  importCsv: (text: string) => Promise<{ added: number; errors: string[] }>;
  clearRows: () => Promise<void>;
  train: (options?: { algorithms?: AlgorithmId[]; folds?: number; holdout?: number }) => Promise<void>;
  predict: (values: PredictInput) => PredictionResult | null;
  /** Score one specification with every algorithm fitted in this session. */
  predictAll: (values: PredictInput) => AlgorithmPrediction[];
  canPredict: boolean;
  promoteModel: (id: string) => Promise<ActionResult>;
  rollbackChampion: () => Promise<ActionResult>;
  renameModel: (id: string, patch: { name?: string; description?: string }) => Promise<ActionResult>;
  deleteModel: (id: string) => Promise<ActionResult>;
  deleteTrainingRecord: (id: string) => Promise<ActionResult>;
  saveSnapshot: (label: string) => Promise<void>;
  renameSnapshot: (id: string, label: string) => Promise<void>;
  restoreSnapshot: (id: string) => Promise<void>;
  deleteSnapshot: (id: string) => Promise<void>;
  resetAll: () => Promise<void>;
}

const MlContext = createContext<MlContextValue | null>(null);

export function useMl(): MlContextValue {
  const context = useContext(MlContext);
  if (!context) throw new Error('useMl must be used inside <MlProvider>');
  return context;
}

function tick(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

export function toRunSummary(run: TrainingRun): RunSummary {
  return {
    runId: run.id,
    at: run.at,
    round: run.round,
    rows: run.rows,
    featureCount: run.featureCount,
    encodedWidth: run.encodedWidth,
    split: {
      seed: run.split.seed,
      folds: run.split.folds,
      holdout: run.split.holdout,
      trainCount: run.split.trainIndices.length,
      testCount: run.split.testIndices.length,
    },
    actual: run.actual,
    testIndices: run.split.testIndices,
    results: run.results,
    championId: run.championId,
    operational: run.operational,
    familyChampions: run.familyChampions,
    elapsedMs: run.elapsedMs,
    warnings: run.warnings,
  };
}

/** A display-only run reconstructed from storage (no fitted models). */
export function runFromSummary(summary: RunSummary): TrainingRun {
  return {
    id: summary.runId,
    at: summary.at,
    round: summary.round,
    rows: summary.rows,
    featureCount: summary.featureCount,
    encodedWidth: summary.encodedWidth,
    split: {
      seed: summary.split.seed,
      folds: summary.split.folds,
      holdout: summary.split.holdout,
      trainIndices: [],
      testIndices: summary.testIndices,
    },
    results: summary.results,
    championId: summary.championId,
    operational: summary.operational ?? null,
    familyChampions: summary.familyChampions,
    actual: summary.actual,
    elapsedMs: summary.elapsedMs,
    warnings: summary.warnings,
    champions: {},
  };
}

const IDLE_TRAINING: TrainingProgress = { active: false, done: 0, total: 0, algorithm: null, phase: 'idle' };

interface DerivedState {
  run: TrainingRun | null;
  summary: RunSummary | null;
  evolution: EvolutionEntry[];
  history: HistoryPoint[];
  snapshots: Snapshot[];
  registry: ModelRegistry;
  trainingRecords: TrainingRecord[];
  schemaRevisions: SchemaRevision[];
  datasetRevisions: DatasetRevision[];
  retrainPolicy: RetrainPolicy;
  trainingConfig: TrainingConfig;
}

export function MlProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [project, setProjectState] = useState<MlProject | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [run, setRun] = useState<TrainingRun | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [evolution, setEvolutionState] = useState<EvolutionEntry[]>([]);
  const [history, setHistoryState] = useState<HistoryPoint[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [registry, setRegistry] = useState<ModelRegistry>(emptyRegistry);
  const [trainingRecords, setTrainingRecords] = useState<TrainingRecord[]>([]);
  const [schemaRevisions, setSchemaRevisions] = useState<SchemaRevision[]>([]);
  const [datasetRevisions, setDatasetRevisions] = useState<DatasetRevision[]>([]);
  const [retrainPolicy, setRetrainPolicyState] = useState<RetrainPolicy>('auto');
  const [trainingConfig, setTrainingConfigState] = useState<TrainingConfig>(DEFAULT_TRAINING_CONFIG);
  const [training, setTraining] = useState<TrainingProgress>(IDLE_TRAINING);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [storageKind, setStorageKind] = useState<DriverKind>('memory');
  const [toast, setToast] = useState<string | null>(null);

  const projectRef = useRef<MlProject | null>(null);
  const runRef = useRef<TrainingRun | null>(null);
  const evolutionRef = useRef<EvolutionEntry[]>([]);
  const historyRef = useRef<HistoryPoint[]>([]);
  const registryRef = useRef<ModelRegistry>(emptyRegistry());
  const recordsRef = useRef<TrainingRecord[]>([]);
  const schemaRevisionsRef = useRef<SchemaRevision[]>([]);
  const datasetRevisionsRef = useRef<DatasetRevision[]>([]);
  const retrainPolicyRef = useRef<RetrainPolicy>('auto');
  const trainingConfigRef = useRef<TrainingConfig>(DEFAULT_TRAINING_CONFIG);
  const snapshotsRef = useRef<Snapshot[]>([]);
  const toastTimer = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast(null);
  }, []);

  const applyDerived = useCallback((next: Partial<DerivedState>) => {
    if ('run' in next) {
      runRef.current = next.run ?? null;
      setRun(next.run ?? null);
    }
    if ('summary' in next) setSummary(next.summary ?? null);
    if (next.evolution) {
      evolutionRef.current = next.evolution;
      setEvolutionState(next.evolution);
    }
    if (next.history) {
      historyRef.current = next.history;
      setHistoryState(next.history);
    }
    if (next.snapshots) {
      snapshotsRef.current = next.snapshots;
      setSnapshots(next.snapshots);
    }
    if (next.registry) {
      registryRef.current = next.registry;
      setRegistry(next.registry);
    }
    if (next.trainingRecords) {
      recordsRef.current = next.trainingRecords;
      setTrainingRecords(next.trainingRecords);
    }
    if (next.schemaRevisions) {
      schemaRevisionsRef.current = next.schemaRevisions;
      setSchemaRevisions(next.schemaRevisions);
    }
    if (next.datasetRevisions) {
      datasetRevisionsRef.current = next.datasetRevisions;
      setDatasetRevisions(next.datasetRevisions);
    }
    if (next.retrainPolicy) {
      retrainPolicyRef.current = next.retrainPolicy;
      setRetrainPolicyState(next.retrainPolicy);
    }
    if (next.trainingConfig) {
      trainingConfigRef.current = next.trainingConfig;
      setTrainingConfigState(next.trainingConfig);
    }
  }, []);

  const resetDerived = useCallback(() => {
    applyDerived({
      run: null,
      summary: null,
      evolution: [],
      history: [],
      registry: emptyRegistry(),
      trainingRecords: [],
      schemaRevisions: [],
      datasetRevisions: [],
      retrainPolicy: 'auto',
      trainingConfig: DEFAULT_TRAINING_CONFIG,
    });
  }, [applyDerived]);

  /** Load every derived document that belongs to a project. */
  const loadDerived = useCallback(
    async (next: MlProject, options: { keepTraining?: boolean } = {}) => {
      const [storedSummary, storedEvolution, registryDoc, records, schemaRev, datasetRev, policy, storedConfig] = await Promise.all([
        mlStore.loadRunSummary(next.id),
        mlStore.loadEvolution(next.id),
        mlStore.loadRegistry(next.id),
        mlStore.loadTrainingRecords(next.id),
        mlStore.loadSchemaRevisions(next.id),
        mlStore.loadDatasetRevisions(next.id),
        mlStore.loadRetrainPolicy(next.id),
        mlStore.loadTrainingConfig(next.id),
      ]);
      const storedHistory = await mlStore.loadHistory(next.id);
      const historyPoints = storedHistory.length > 0 ? storedHistory : historyFromEvolution(storedEvolution);
      const restored = storedSummary ? runFromSummary(storedSummary) : null;
      applyDerived({
        run: options.keepTraining ? runRef.current : restored,
        summary: storedSummary ?? null,
        evolution: storedEvolution,
        history: historyPoints,
        snapshots: await mlStore.listSnapshots(next.id),
        registry: registryDoc,
        trainingRecords: records,
        schemaRevisions: schemaRev,
        datasetRevisions: datasetRev,
        retrainPolicy: policy,
        trainingConfig: storedConfig
          ? {
              algorithms: storedConfig.algorithms.filter((id): id is AlgorithmId =>
                (ALGORITHM_ORDER as string[]).includes(id),
              ),
              folds: storedConfig.folds,
              holdout: storedConfig.holdout,
            }
          : DEFAULT_TRAINING_CONFIG,
      });
    },
    [applyDerived],
  );

  const installProject = useCallback(
    async (next: MlProject, options: { resetHistory?: boolean } = {}) => {
      projectRef.current = next;
      setProjectState(next);
      setSaveState('saving');
      try {
        await mlStore.saveProject(next);
        await mlStore.setActiveProjectId(next.id);
        setProjects(await mlStore.listProjects());
        setSaveState('saved');
        setSaveError(null);
      } catch (error) {
        setSaveState('error');
        setSaveError(error instanceof Error ? error.message : '保存できませんでした。');
      }
      if (options.resetHistory !== false) {
        runRef.current = null;
        setRun(null);
        setSummary(null);
        evolutionRef.current = [];
        setEvolutionState([]);
        historyRef.current = [];
        setHistoryState([]);
        registryRef.current = emptyRegistry();
        setRegistry(emptyRegistry());
        recordsRef.current = [];
        setTrainingRecords([]);
        schemaRevisionsRef.current = [];
        setSchemaRevisions([]);
        datasetRevisionsRef.current = [];
        setDatasetRevisions([]);
        setSnapshots(await mlStore.listSnapshots(next.id));
      }
    },
    [],
  );

  const persistProject = useCallback(async (next: MlProject) => {
    projectRef.current = next;
    setProjectState(next);
    setSaveState('saving');
    try {
      await mlStore.saveProject(next);
      setProjects(await mlStore.listProjects());
      setSaveState('saved');
      setSaveError(null);
    } catch (error) {
      setSaveState('error');
      setSaveError(error instanceof Error ? error.message : '保存できませんでした。');
    }
  }, []);

  const recordDatasetRevision = useCallback(
    async (
      projectId: string,
      kind: DatasetRevisionKind,
      counts: { added?: number; updated?: number; removed?: number },
      rowsAfter: number,
      note: string,
    ) => {
      const revision = makeDatasetRevision(projectId, datasetRevisionsRef.current, {
        kind,
        added: counts.added ?? 0,
        updated: counts.updated ?? 0,
        removed: counts.removed ?? 0,
        rowsAfter,
        note,
      });
      const next = capRevisions([revision, ...datasetRevisionsRef.current], DATASET_REVISION_LIMIT);
      datasetRevisionsRef.current = next;
      setDatasetRevisions(next);
      try {
        await mlStore.saveDatasetRevisions(projectId, next);
      } catch {
        /* the dataset itself is saved; a revision log failure is reported by saveState */
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const kind = await mlStore.driverKind();
        if (cancelled) return;
        setStorageKind(kind);
        const activeId = await mlStore.ensureSeed(() => createSampleProject());
        const loaded = activeId ? await mlStore.loadProject(activeId) : undefined;
        const list = await mlStore.listProjects();
        if (cancelled) return;
        setProjects(list);
        if (!loaded) {
          setStatus('error');
          setLoadError('プロジェクトを読み込めませんでした。保存領域を確認してください。');
          return;
        }
        projectRef.current = loaded;
        setProjectState(loaded);
        await loadDerived(loaded);
        if (cancelled) return;
        setSaveState('saved');
        setStatus('ready');
      } catch (error) {
        if (cancelled) return;
        setStatus('error');
        setLoadError(error instanceof Error ? error.message : '初期化に失敗しました。');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDerived]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const createProject = useCallback<MlContextValue['createProject']>(
    async (input) => {
      const draft = {
        schemaVersion: 1,
        id: newId('prj'),
        name: input.name,
        description: input.description ?? '',
        domain: 'custom',
        createdAt: nowIso(),
        updatedAt: nowIso(),
        features: input.features,
        target: input.target,
        seed: 20261130,
        rows: [],
      };
      const checked = validateProject(draft);
      if (!checked.ok || !checked.project) return { ok: false, errors: checked.errors };
      await installProject(checked.project);
      resetDerived();
      notify(`プロジェクト「${checked.project.name}」を作成しました。`);
      return { ok: true, errors: [] };
    },
    [installProject, notify, resetDerived],
  );

  const selectProject = useCallback(
    async (id: string) => {
      const loaded = await mlStore.loadProject(id);
      if (!loaded) {
        notify('プロジェクトを読み込めませんでした。');
        return;
      }
      projectRef.current = loaded;
      setProjectState(loaded);
      await mlStore.setActiveProjectId(id);
      await loadDerived(loaded);
      setTraining(IDLE_TRAINING);
    },
    [loadDerived, notify],
  );

  const createSampleProjectAction = useCallback(async () => {
    const sample = createSampleProject();
    // The first visit is seeded with this exact project (MlProvider boot →
    // mlStore.ensureSeed). Without this guard the dashboard's "サンプルを作成"
    // button created a second copy with the same name and schema.
    const existing = projects.find((entry) => entry.domain === sample.domain && entry.name === sample.name);
    if (existing) {
      if (projectRef.current?.id !== existing.id) await selectProject(existing.id);
      notify(
        existing.rows > 0
          ? `同じサンプルプロジェクトが既にあります（${existing.rows} 行）。既存のプロジェクトを開きました。`
          : 'サンプルプロジェクトは作成済みです。データ画面で実測行を生成してください。',
      );
      return;
    }
    await installProject(sample);
    resetDerived();
    notify('サンプルプロジェクト「部品原価モデリング（20種×5仕様）」を作成しました。');
  }, [installProject, notify, projects, resetDerived, selectProject]);

  const deleteProject = useCallback(
    async (id: string) => {
      await mlStore.deleteProject(id);
      const list = await mlStore.listProjects();
      setProjects(list);
      if (projectRef.current?.id === id) {
        if (list.length > 0) {
          await selectProject(list[0].id);
        } else {
          const sample = createSampleProject();
          await installProject(sample);
          resetDerived();
        }
      }
      notify('プロジェクトを削除しました。');
    },
    [installProject, notify, resetDerived, selectProject],
  );

  const renameProject = useCallback(
    async (name: string) => {
      const current = projectRef.current;
      if (!current) return;
      const next: MlProject = { ...current, name: name.trim() || current.name, updatedAt: nowIso() };
      await persistProject(next);
    },
    [persistProject],
  );

  const updateProject = useCallback<MlContextValue['updateProject']>(
    async (patch) => {
      const current = projectRef.current;
      if (!current) return { ok: false, errors: ['プロジェクトがありません。'] };
      const name = patch.name === undefined ? current.name : patch.name.trim();
      if (!name) return { ok: false, errors: ['プロジェクト名を入力してください。'] };
      const next: MlProject = {
        ...current,
        name,
        description: patch.description === undefined ? current.description : patch.description,
        updatedAt: nowIso(),
      };
      await persistProject(next);
      notify('プロジェクト設定を更新しました。');
      return { ok: true };
    },
    [notify, persistProject],
  );

  const duplicateProject = useCallback<MlContextValue['duplicateProject']>(
    async (id) => {
      const sourceId = id ?? projectRef.current?.id;
      if (!sourceId) return { ok: false, errors: ['複製するプロジェクトがありません。'] };
      const source = await mlStore.loadProject(sourceId);
      if (!source) return { ok: false, errors: ['プロジェクトを読み込めませんでした。'] };
      const copy: MlProject = JSON.parse(JSON.stringify(source)) as MlProject;
      copy.id = newId('prj');
      copy.name = `${source.name} のコピー`;
      copy.createdAt = nowIso();
      copy.updatedAt = nowIso();
      copy.rows = copy.rows.map((row) => ({ ...row, id: newId('row') }));
      const checked = validateProject(copy);
      if (!checked.ok || !checked.project) return { ok: false, errors: checked.errors };
      await installProject(checked.project);
      resetDerived();
      notify(`「${checked.project.name}」を作成しました（${checked.project.rows.length} 行を引き継ぎ）。`);
      return { ok: true };
    },
    [installProject, notify, resetDerived],
  );

  const exportProject = useCallback(() => {
    const current = projectRef.current;
    if (!current) return '';
    return JSON.stringify(
      {
        schemaVersion: 1,
        application: 'HD2Lab 白花館 — project export',
        exportedAt: nowIso(),
        project: current,
      },
      null,
      2,
    );
  }, []);

  const importProject = useCallback<MlContextValue['importProject']>(
    async (text) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return { ok: false, errors: ['JSON として読み取れません。'] };
      }
      const record = parsed as Record<string, unknown>;
      const candidate = (record && typeof record === 'object' && 'project' in record ? record.project : record) as unknown;
      const checked = validateProject(candidate);
      if (!checked.ok || !checked.project) return { ok: false, errors: checked.errors };
      const existing = await mlStore.loadProject(checked.project.id);
      const next = existing ? { ...checked.project, id: newId('prj'), name: `${checked.project.name}（読み込み）` } : checked.project;
      await installProject(next);
      resetDerived();
      notify(`プロジェクト「${next.name}」（${next.rows.length} 行）を読み込みました。`);
      return { ok: true, errors: [], name: next.name };
    },
    [installProject, notify, resetDerived],
  );

  const setRetrainPolicy = useCallback(async (policy: RetrainPolicy) => {
    setRetrainPolicyState(policy);
    retrainPolicyRef.current = policy;
    const current = projectRef.current;
    if (current) {
      try {
        await mlStore.saveRetrainPolicy(current.id, policy);
      } catch {
        /* policy is cosmetic to storage; the session value still applies */
      }
    }
  }, []);

  const setTrainingConfig = useCallback<MlContextValue['setTrainingConfig']>(async (patch) => {
    const next: TrainingConfig = {
      algorithms: patch.algorithms ?? trainingConfigRef.current.algorithms,
      folds: patch.folds ?? trainingConfigRef.current.folds,
      holdout: patch.holdout ?? trainingConfigRef.current.holdout,
    };
    trainingConfigRef.current = next;
    setTrainingConfigState(next);
    const current = projectRef.current;
    if (current) {
      try {
        await mlStore.saveTrainingConfig(current.id, {
          algorithms: next.algorithms,
          folds: next.folds,
          holdout: next.holdout,
        });
      } catch {
        /* the session still uses the chosen settings */
      }
    }
  }, []);

  const previewSchemaChange = useCallback<MlContextValue['previewSchemaChange']>((features, target) => {
    const current = projectRef.current;
    if (!current) return null;
    return schemaImpact(current, features, target);
  }, []);

  const updateSchema = useCallback<MlContextValue['updateSchema']>(
    async (features, target, note) => {
      const current = projectRef.current;
      if (!current) return { dropped: 0 };
      const impact = schemaImpact(current, features, target);
      if (impact.invalid.length > 0) {
        notify(`スキーマを変更できません: ${impact.invalid[0]}`);
        return { dropped: 0 };
      }
      const next = commitSchemaChange(current, features, target, impact);
      await persistProject(next);
      const revision = makeSchemaRevision(
        next,
        schemaRevisionsRef.current,
        note ?? 'スキーマ変更',
        impact.droppedCount,
      );
      const revisions = capRevisions([revision, ...schemaRevisionsRef.current], SCHEMA_REVISION_LIMIT);
      schemaRevisionsRef.current = revisions;
      setSchemaRevisions(revisions);
      try {
        await mlStore.saveSchemaRevisions(next.id, revisions);
      } catch {
        /* reported through saveState on the next write */
      }
      await recordDatasetRevision(
        next.id,
        'schema',
        { removed: impact.droppedCount },
        next.rows.length,
        `スキーマ変更（変数 ${current.features.length} → ${features.length}）`,
      );
      // A model fitted on the old encoding cannot score the new schema.
      await mlStore.clearHistory(next.id);
      runRef.current = null;
      setRun(null);
      setSummary(null);
      evolutionRef.current = [];
      setEvolutionState([]);
      historyRef.current = [];
      setHistoryState([]);
      notify(
        impact.droppedCount > 0
          ? `スキーマを更新し、型・範囲に合わない ${impact.droppedCount} 行を除外しました。再学習が必要です。`
          : 'スキーマを更新しました。再学習が必要です。',
      );
      if (retrainPolicyRef.current === 'auto' && next.rows.length >= 12) await trainRef.current?.();
      return { dropped: impact.droppedCount };
    },
    [notify, persistProject, recordDatasetRevision],
  );

  const revertSchemaRevision = useCallback<MlContextValue['revertSchemaRevision']>(
    async (id) => {
      const current = projectRef.current;
      const revision = schemaRevisionsRef.current.find((entry) => entry.id === id);
      if (!current || !revision) {
        notify('スキーマ改訂が見つかりません。');
        return { dropped: 0 };
      }
      return updateSchema(
        JSON.parse(JSON.stringify(revision.features)) as FeatureSpec[],
        { ...revision.target },
        `改訂 #${revision.rev} へ復元`,
      );
    },
    [notify, updateSchema],
  );

  const applyRows = useCallback(
    async (rows: DataRow[], options: { retrain?: boolean; message?: string } = {}) => {
      const current = projectRef.current;
      if (!current) return;
      const next: MlProject = { ...current, rows: [...current.rows, ...rows], updatedAt: nowIso() };
      await persistProject(next);
      await recordDatasetRevision(
        next.id,
        rows.some((row) => row.source === 'csv') ? 'import' : rows.some((row) => row.source === 'manual') ? 'manual' : 'generate',
        { added: rows.length },
        next.rows.length,
        options.message ?? `${rows.length} 行を追加`,
      );
      if (options.message) notify(options.message);
      const shouldRetrain = options.retrain ?? retrainPolicyRef.current === 'auto';
      if (shouldRetrain) await trainRef.current?.();
    },
    [notify, persistProject, recordDatasetRevision],
  );

  // `applyRows` triggers continuous retraining. The training function is defined
  // below it, so the call goes through a ref rather than a circular dependency.
  const trainRef = useRef<(() => Promise<void>) | null>(null);

  const generateRows = useCallback(
    async (count: number, regime: GenerationRegime = 'measured') => {
      const current = projectRef.current;
      if (!current) return;
      if (current.domain !== 'parts-cost') {
        notify('仮想実測データの生成はサンプル（部品原価）プロジェクトでのみ利用できます。CSV か手入力で追加してください。');
        return;
      }
      if (count < 1) return;
      const batch = current.rows.reduce((max, row) => Math.max(max, row.batch), 0) + 1;
      const rows = generateMeasuredRows(current, {
        count,
        batch,
        seed: (current.seed + batch * 7919) >>> 0,
        regime,
      });
      const shouldRetrain = current.rows.length > 0;
      await applyRows(rows, {
        retrain: shouldRetrain,
        message: `${rows.length} 行の${regime === 'drift' ? 'ドリフト付き' : regime === 'corrupted' ? '破損' : ''}実測データを追加しました。${shouldRetrain ? '再学習を実行します。' : ''}`,
      });
    },
    [applyRows, notify],
  );

  const addManualRow = useCallback<MlContextValue['addManualRow']>(
    async (values, y) => {
      const current = projectRef.current;
      if (!current) return { ok: false, errors: ['プロジェクトがありません。'] };
      const checked = validateRowValues(current.features, current.target, values, y);
      if (!checked.ok) return { ok: false, errors: checked.errors };
      const row: DataRow = {
        id: newId('row'),
        values: checked.values,
        y: checked.y,
        source: 'manual',
        at: nowIso(),
        batch: current.rows.reduce((max, entry) => Math.max(max, entry.batch), 0) + 1,
      };
      await applyRows([row], {
        retrain: retrainPolicyRef.current === 'auto' && current.rows.length > 0,
        message: '実測データを 1 行追加しました。',
      });
      return { ok: true, errors: [] };
    },
    [applyRows],
  );

  const updateRow = useCallback<MlContextValue['updateRow']>(
    async (id, values, y) => {
      const current = projectRef.current;
      if (!current) return { ok: false, errors: ['プロジェクトがありません。'] };
      const target = current.rows.find((row) => row.id === id);
      if (!target) return { ok: false, errors: ['行が見つかりません。'] };
      const checked = validateRowValues(current.features, current.target, values, y);
      if (!checked.ok) return { ok: false, errors: checked.errors };
      const next: MlProject = {
        ...current,
        rows: current.rows.map((row) =>
          row.id === id ? { ...row, values: checked.values, y: checked.y, source: 'manual', at: nowIso() } : row,
        ),
        updatedAt: nowIso(),
      };
      await persistProject(next);
      await recordDatasetRevision(next.id, 'update', { updated: 1 }, next.rows.length, '実測行を 1 行修正');
      notify('実測行を更新しました。');
      if (retrainPolicyRef.current === 'auto' && next.rows.length >= 12) await trainRef.current?.();
      return { ok: true, errors: [] };
    },
    [notify, persistProject, recordDatasetRevision],
  );

  const deleteRows = useCallback<MlContextValue['deleteRows']>(
    async (ids) => {
      const current = projectRef.current;
      if (!current || ids.length === 0) return { removed: 0 };
      const drop = new Set(ids);
      const kept = current.rows.filter((row) => !drop.has(row.id));
      const removed = current.rows.length - kept.length;
      if (removed === 0) return { removed: 0 };
      const next: MlProject = { ...current, rows: kept, updatedAt: nowIso() };
      await persistProject(next);
      await recordDatasetRevision(next.id, 'delete', { removed }, next.rows.length, `実測行を ${removed} 行削除`);
      notify(`${removed} 行を削除しました。`);
      if (kept.length === 0) {
        await mlStore.clearHistory(next.id);
        runRef.current = null;
        setRun(null);
        setSummary(null);
        evolutionRef.current = [];
        setEvolutionState([]);
        historyRef.current = [];
        setHistoryState([]);
      } else if (retrainPolicyRef.current === 'auto' && kept.length >= 12) {
        await trainRef.current?.();
      }
      return { removed };
    },
    [notify, persistProject, recordDatasetRevision],
  );

  const importCsv = useCallback<MlContextValue['importCsv']>(
    async (text) => {
      const current = projectRef.current;
      if (!current) return { added: 0, errors: ['プロジェクトがありません。'] };
      const result = rowsFromCsv(current, text);
      if (result.rows.length === 0) return { added: 0, errors: result.errors };
      await applyRows(result.rows, {
        retrain: current.rows.length > 0 && retrainPolicyRef.current === 'auto',
        message: `CSV から ${result.rows.length} 行を追加しました。`,
      });
      return { added: result.rows.length, errors: result.errors };
    },
    [applyRows],
  );

  const clearRows = useCallback(async () => {
    const current = projectRef.current;
    if (!current) return;
    const removed = current.rows.length;
    const next: MlProject = { ...current, rows: [], updatedAt: nowIso() };
    await persistProject(next);
    await recordDatasetRevision(next.id, 'clear', { removed }, 0, '実測データをすべて削除');
    await mlStore.clearHistory(current.id);
    runRef.current = null;
    setRun(null);
    setSummary(null);
    evolutionRef.current = [];
    setEvolutionState([]);
    historyRef.current = [];
    setHistoryState([]);
    notify('実測データをすべて削除しました。');
  }, [notify, persistProject, recordDatasetRevision]);

  const train = useCallback<MlContextValue['train']>(
    async (options = {}) => {
      const current = projectRef.current;
      if (!current) return;
      if (current.rows.length < 12) {
        notify('学習には最低 12 行の実測データが必要です。');
        return;
      }
      const algorithms = options.algorithms && options.algorithms.length > 0 ? options.algorithms : ALGORITHM_ORDER;
      const folds = options.folds ?? 5;
      const holdout = options.holdout ?? 0.2;
      trainingConfigRef.current = { algorithms, folds, holdout };
      setTrainingConfigState(trainingConfigRef.current);
      try {
        await mlStore.saveTrainingConfig(current.id, { algorithms, folds, holdout });
      } catch {
        /* the run itself is what matters */
      }
      setTraining({ active: true, done: 0, total: algorithms.length, algorithm: null, phase: 'fit' });
      await tick();
      if (!mountedRef.current) return;

      const prepared = prepareBenchmark(current, { seed: current.seed, folds, holdout, algorithms });
      if (!prepared) {
        const failed = finalizeRun(current, null, [], {}, { warnings: ['学習には最低 12 行の実測データが必要です。'] });
        setRun(failed);
        setSummary(toRunSummary(failed));
        setTraining(IDLE_TRAINING);
        return;
      }

      const results = [];
      const champions: Partial<Record<AlgorithmId, FittedChampion>> = {};
      for (const [index, algorithm] of algorithms.entries()) {
        setTraining({ active: true, done: index, total: algorithms.length, algorithm, phase: 'fit' });
        await tick();
        if (!mountedRef.current) return;
        const trained = trainAlgorithm(current, prepared, algorithm, index);
        results.push(trained.result);
        if (trained.champion) champions[algorithm] = trained.champion;
        setTraining({ active: true, done: index + 1, total: algorithms.length, algorithm, phase: 'cv' });
        await tick();
        if (!mountedRef.current) return;
      }

      setTraining({ active: true, done: algorithms.length, total: algorithms.length, algorithm: null, phase: 'promote' });
      await tick();
      if (!mountedRef.current) return;
      const round = (runRef.current?.round ?? 0) + 1;
      const completed = finalizeRun(current, prepared, results, champions, {
        round,
        startedAt: prepared.startedAt,
      });
      const outcome = finalizeRetraining(current, completed, runRef.current);
      runRef.current = outcome.run;
      setRun(outcome.run);
      const nextSummary = toRunSummary(outcome.run);
      setSummary(nextSummary);
      const nextEvolution = [...evolutionRef.current, outcome.entry];
      evolutionRef.current = nextEvolution;
      setEvolutionState(nextEvolution);
      const nextHistory = upsertHistory(historyRef.current, historyPointFromRun(outcome.run, outcome.decision));
      historyRef.current = nextHistory;
      setHistoryState(nextHistory);
      setTraining(IDLE_TRAINING);

      // ── WO-02: registry + training history ────────────────────────────────
      const previousRegistry = registryRef.current;
      const built = buildVersions({
        project: current,
        run: outcome.run,
        decision: outcome.decision,
        previousChampionVersionId: previousRegistry.championVersionId,
      });
      const nextRegistry = appendRunVersions(
        previousRegistry,
        current.name,
        built.versions,
        built.championVersionId,
        built.trail,
      );
      registryRef.current = nextRegistry;
      setRegistry(nextRegistry);
      const record: TrainingRecord = {
        id: newId('run'),
        projectId: current.id,
        runId: outcome.run.id,
        at: outcome.run.at,
        round: outcome.run.round,
        rows: outcome.run.rows,
        featureCount: outcome.run.featureCount,
        encodedWidth: outcome.run.encodedWidth,
        folds,
        holdout,
        seed: current.seed,
        algorithms: outcome.run.results.map((result) => ({
          id: result.id,
          label: result.label,
          status: result.status,
          rmse: result.status === 'ok' ? result.test.rmse : null,
          mae: result.status === 'ok' ? result.test.mae : null,
          r2: result.status === 'ok' ? result.test.r2 : null,
          cvRmse: result.status === 'ok' && Number.isFinite(result.cv.meanRmse) ? result.cv.meanRmse : null,
          fitMs: result.fitMs,
        })),
        championId: outcome.run.operational?.algorithmId ?? outcome.run.championId,
        championLabel: outcome.run.operational?.label ?? '—',
        championRmse: outcome.run.operational?.test.rmse ?? null,
        decision: outcome.decision,
        elapsedMs: outcome.run.elapsedMs,
        warnings: outcome.run.warnings,
        versionIds: built.versions.map((entry) => entry.id),
        note: `${algorithms.length} アルゴリズム · ${folds} 分割 CV · holdout ${Math.round(holdout * 100)}%`,
      };
      const nextRecords = [record, ...recordsRef.current].slice(0, 100);
      recordsRef.current = nextRecords;
      setTrainingRecords(nextRecords);

      try {
        await mlStore.saveRunSummary(current.id, nextSummary);
        await mlStore.saveEvolution(current.id, nextEvolution);
        await mlStore.saveHistory(current.id, nextHistory);
        await mlStore.saveRegistry(current.id, nextRegistry);
        await mlStore.saveTrainingRecords(current.id, nextRecords);
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : '学習結果を保存できませんでした。');
      }
      notify(
        outcome.decision === 'PROMOTED'
          ? `第 ${outcome.entry.round} 回の学習完了。${outcome.entry.championLabel} がチャンピオンに昇格しました。`
          : outcome.decision === 'RETAINED_PREVIOUS'
            ? `第 ${outcome.entry.round} 回の学習完了。現行チャンピオンを維持しました。`
            : `第 ${outcome.entry.round} 回の学習は失敗しました。現行チャンピオンを維持します。`,
      );
    },
    [notify],
  );

  trainRef.current = train;

  const predict = useCallback<MlContextValue['predict']>(
    (values) => {
      const current = projectRef.current;
      const activeRun = runRef.current;
      if (!current || !activeRun || !activeRun.championId) return null;
      const champion = activeRun.champions?.[activeRun.championId];
      if (!champion) return null;
      const encoded = champion.encoder.transform([{ values }]);
      const value = champion.model.predict(encoded)[0];
      const result = activeRun.results.find((entry) => entry.id === activeRun.championId);
      const contributions = (result?.coefficients ?? [])
        .slice(0, 6)
        .map((entry) => {
          const index = champion.encoder.labels.indexOf(entry.label);
          const impact = index >= 0 ? (entry.signed ?? 0) * encoded[0][index] : 0;
          return { label: entry.label, impact };
        })
        .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
      return {
        value,
        lower: value - 1.96 * champion.residualSd,
        upper: value + 1.96 * champion.residualSd,
        algorithmId: champion.algorithmId,
        label: champion.label,
        residualSd: champion.residualSd,
        rows: champion.rows,
        contributions,
      };
    },
    [],
  );

  const predictAll = useCallback<MlContextValue['predictAll']>((values) => {
    const activeRun = runRef.current;
    if (!activeRun) return [];
    const output: AlgorithmPrediction[] = [];
    for (const [id, champion] of Object.entries(activeRun.champions ?? {}) as Array<[AlgorithmId, FittedChampion | undefined]>) {
      if (!champion) continue;
      const value = predictOne(champion, values);
      if (value === null) continue;
      output.push({
        algorithmId: id,
        label: champion.label,
        value,
        residualSd: champion.residualSd,
        isChampion: activeRun.championId === id,
      });
    }
    return output.sort((a, b) => a.value - b.value);
  }, []);

  /** Point the operating model at a registry version (promotion / rollback). */
  const applyChampionVersion = useCallback(
    async (version: ModelVersion, nextRegistry: ModelRegistry) => {
      const activeRun = runRef.current;
      if (activeRun) {
        const target = activeRun.results.find((result) => result.id === version.algorithmId);
        const fitted = activeRun.champions?.[version.algorithmId];
        if (target && target.status === 'ok' && fitted) {
          const nextRun: TrainingRun = {
            ...activeRun,
            championId: version.algorithmId,
            operational: {
              algorithmId: version.algorithmId,
              label: target.label,
              predictions: target.testPredictions,
              test: target.test,
              cvRmse: Number.isFinite(target.cv.meanRmse) ? target.cv.meanRmse : null,
              retained: false,
            },
          };
          runRef.current = nextRun;
          setRun(nextRun);
          const nextSummary = toRunSummary(nextRun);
          setSummary(nextSummary);
          try {
            await mlStore.saveRunSummary(version.projectId, nextSummary);
          } catch {
            /* the registry write below reports storage errors */
          }
        }
      }
      registryRef.current = nextRegistry;
      setRegistry(nextRegistry);
      await mlStore.saveRegistry(version.projectId, nextRegistry);
    },
    [],
  );

  const promoteModel = useCallback<MlContextValue['promoteModel']>(
    async (id) => {
      const current = projectRef.current;
      if (!current) return { ok: false, error: 'プロジェクトがありません。' };
      const version = registryRef.current.versions.find((entry) => entry.id === id);
      if (!version) return { ok: false, error: 'モデルが見つかりません。' };
      if (!runRef.current?.champions?.[version.algorithmId]) {
        return {
          ok: false,
          error: 'このセッションには該当モデルの学習結果がありません。学習を実行してから昇格してください。',
        };
      }
      const result = promoteVersion(registryRef.current, id);
      if (!result.ok) return { ok: false, error: result.error };
      await applyChampionVersion(version, result.registry);
      notify(`「${version.name}」を運用チャンピオンに昇格しました。`);
      return { ok: true };
    },
    [applyChampionVersion, notify],
  );

  const rollbackChampion = useCallback<MlContextValue['rollbackChampion']>(async () => {
    const current = projectRef.current;
    if (!current) return { ok: false, error: 'プロジェクトがありません。' };
    const result = rollbackRegistry(registryRef.current);
    if (!result.ok) return { ok: false, error: result.error };
    const version = result.registry.versions.find((entry) => entry.id === result.registry.championVersionId);
    if (!version) return { ok: false, error: '復元するモデルが見つかりません。' };
    await applyChampionVersion(version, result.registry);
    notify(`運用チャンピオンを「${version.name}」に戻しました。`);
    return { ok: true };
  }, [applyChampionVersion, notify]);

  const renameModel = useCallback<MlContextValue['renameModel']>(
    async (id, patch) => {
      const result = renameVersion(registryRef.current, id, patch);
      if (!result.ok) return { ok: false, error: result.error };
      registryRef.current = result.registry;
      setRegistry(result.registry);
      const current = projectRef.current;
      if (current) await mlStore.saveRegistry(current.id, result.registry);
      notify('モデル情報を更新しました。');
      return { ok: true };
    },
    [notify],
  );

  const deleteModel = useCallback<MlContextValue['deleteModel']>(
    async (id) => {
      const result = deleteVersion(registryRef.current, id);
      if (!result.ok) return { ok: false, error: result.error };
      registryRef.current = result.registry;
      setRegistry(result.registry);
      const current = projectRef.current;
      if (current) await mlStore.saveRegistry(current.id, result.registry);
      notify('モデルを削除しました。');
      return { ok: true };
    },
    [notify],
  );

  const deleteTrainingRecord = useCallback<MlContextValue['deleteTrainingRecord']>(
    async (id) => {
      const current = projectRef.current;
      if (!current) return { ok: false, error: 'プロジェクトがありません。' };
      const record = recordsRef.current.find((entry) => entry.id === id);
      if (!record) return { ok: false, error: '学習記録が見つかりません。' };
      if (record.runId === summary?.runId) {
        return { ok: false, error: '現在の評価サマリーが参照している学習回は削除できません。' };
      }
      if (registryRef.current.championVersionId && record.versionIds.includes(registryRef.current.championVersionId)) {
        return { ok: false, error: '運用チャンピオンのモデルを参照している学習記録は削除できません。' };
      }
      const drop = new Set(record.versionIds);
      const nextRegistry: ModelRegistry = {
        ...registryRef.current,
        versions: registryRef.current.versions.filter((entry) => !drop.has(entry.id)),
        trail: registryRef.current.trail.filter((entryId) => !drop.has(entryId)),
      };
      const nextRecords = recordsRef.current.filter((entry) => entry.id !== id);
      recordsRef.current = nextRecords;
      setTrainingRecords(nextRecords);
      registryRef.current = nextRegistry;
      setRegistry(nextRegistry);
      await mlStore.saveTrainingRecords(current.id, nextRecords);
      await mlStore.saveRegistry(current.id, nextRegistry);
      notify(`第 ${record.round} 回の学習記録を削除しました。`);
      return { ok: true };
    },
    [notify, summary],
  );

  const saveSnapshot = useCallback(
    async (label: string) => {
      const current = projectRef.current;
      if (!current) return;
      const activeSummary = summary;
      const snapshot: Snapshot = {
        id: newSnapshotId(),
        projectId: current.id,
        label: label.trim() || `第 ${activeSummary?.round ?? 0} 回 · ${new Date().toLocaleString('ja-JP')}`,
        at: nowIso(),
        rows: current.rows.length,
        championLabel: activeSummary?.operational?.label ?? '未学習',
        championRmse: activeSummary?.operational?.test.rmse ?? null,
        project: JSON.parse(JSON.stringify(current)) as MlProject,
        evolution: JSON.parse(JSON.stringify(evolutionRef.current)) as EvolutionEntry[],
        summary: activeSummary ? (JSON.parse(JSON.stringify(activeSummary)) as RunSummary) : null,
      };
      const next = await mlStore.addSnapshot(snapshot);
      snapshotsRef.current = next;
      setSnapshots(next);
      notify('スナップショットを保存しました。');
    },
    [notify, summary],
  );

  const renameSnapshot = useCallback<MlContextValue['renameSnapshot']>(
    async (id, label) => {
      const trimmed = label.trim();
      if (!trimmed) return;
      await mlStore.renameSnapshot(id, trimmed);
      const current = projectRef.current;
      const next = current ? await mlStore.listSnapshots(current.id) : [];
      snapshotsRef.current = next;
      setSnapshots(next);
      notify('スナップショット名を変更しました。');
    },
    [notify],
  );

  const restoreSnapshot = useCallback(
    async (id: string) => {
      const snapshot = snapshotsRef.current.find((entry) => entry.id === id);
      if (!snapshot) {
        notify('スナップショットが見つかりません。');
        return;
      }
      if (snapshot.project.id !== projectRef.current?.id) {
        const checked = validateProject(snapshot.project);
        if (!checked.ok || !checked.project) {
          notify('スナップショットを読み込めませんでした。');
          return;
        }
        await installProject(checked.project);
      } else {
        projectRef.current = snapshot.project;
        setProjectState(snapshot.project);
        await mlStore.saveProject(snapshot.project);
      }
      const restored = snapshot.summary ? runFromSummary(snapshot.summary) : null;
      runRef.current = restored;
      setRun(restored);
      setSummary(snapshot.summary);
      evolutionRef.current = snapshot.evolution;
      setEvolutionState(snapshot.evolution);
      const derivedHistory = historyFromEvolution(snapshot.evolution);
      historyRef.current = derivedHistory;
      setHistoryState(derivedHistory);
      await recordDatasetRevision(
        snapshot.project.id,
        'restore',
        {},
        snapshot.project.rows.length,
        `スナップショット「${snapshot.label}」を復元`,
      );
      setProjects(await mlStore.listProjects());
      notify('スナップショットを復元しました。予測には再学習が必要です。');
    },
    [installProject, notify, recordDatasetRevision],
  );

  const deleteSnapshot = useCallback(async (id: string) => {
    await mlStore.deleteSnapshot(id);
    const current = projectRef.current;
    const next = current ? await mlStore.listSnapshots(current.id) : [];
    snapshotsRef.current = next;
    setSnapshots(next);
  }, []);

  const resetAll = useCallback(async () => {
    await mlStore.clearAll();
    const sample = createSampleProject();
    await installProject(sample);
    resetDerived();
    setTraining(IDLE_TRAINING);
    notify('保存データを初期化し、サンプルプロジェクトを作成しました。');
  }, [installProject, notify, resetDerived]);

  const canPredict = Boolean(run?.championId && run?.champions?.[run.championId]);
  const models = useMemo(() => registry.versions, [registry]);

  const value: MlContextValue = useMemo(
    () => ({
      status,
      loadError,
      project,
      projects,
      run,
      summary,
      evolution,
      history,
      snapshots,
      registry,
      models,
      championVersionId: registry.championVersionId,
      trainingRecords,
      schemaRevisions,
      datasetRevisions,
      retrainPolicy,
      trainingConfig,
      setTrainingConfig,
      training,
      saveState,
      saveError,
      storageKind,
      storageLabel: describeDriver(storageKind),
      toast,
      notify,
      dismissToast,
      createSampleProject: createSampleProjectAction,
      createProject,
      selectProject,
      deleteProject,
      renameProject,
      updateProject,
      duplicateProject,
      exportProject,
      importProject,
      setRetrainPolicy,
      previewSchemaChange,
      updateSchema,
      revertSchemaRevision,
      generateRows,
      appendRows: async (rows, options) => {
        const current = projectRef.current;
        const hasRows = (current?.rows.length ?? 0) > 0;
        await applyRows(
          rows.map((row) => ({ ...row, batch: row.batch || 1 })),
          { ...options, retrain: options?.retrain ?? (hasRows && retrainPolicyRef.current === 'auto') },
        );
      },
      addManualRow,
      updateRow,
      deleteRows,
      importCsv,
      clearRows,
      train,
      predict,
      predictAll,
      canPredict,
      promoteModel,
      rollbackChampion,
      renameModel,
      deleteModel,
      deleteTrainingRecord,
      saveSnapshot,
      renameSnapshot,
      restoreSnapshot,
      deleteSnapshot,
      resetAll,
    }),
    [
      status,
      loadError,
      project,
      projects,
      run,
      summary,
      evolution,
      history,
      snapshots,
      registry,
      models,
      trainingRecords,
      schemaRevisions,
      datasetRevisions,
      retrainPolicy,
      trainingConfig,
      setTrainingConfig,
      training,
      saveState,
      saveError,
      storageKind,
      toast,
      notify,
      dismissToast,
      createSampleProjectAction,
      createProject,
      selectProject,
      deleteProject,
      renameProject,
      updateProject,
      duplicateProject,
      exportProject,
      importProject,
      setRetrainPolicy,
      previewSchemaChange,
      updateSchema,
      revertSchemaRevision,
      generateRows,
      applyRows,
      addManualRow,
      updateRow,
      deleteRows,
      importCsv,
      clearRows,
      train,
      predict,
      predictAll,
      canPredict,
      promoteModel,
      rollbackChampion,
      renameModel,
      deleteModel,
      deleteTrainingRecord,
      saveSnapshot,
      renameSnapshot,
      restoreSnapshot,
      deleteSnapshot,
      resetAll,
    ],
  );

  return <MlContext.Provider value={value}>{children}</MlContext.Provider>;
}
