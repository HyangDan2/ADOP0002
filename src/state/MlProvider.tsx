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
import { coerceFeatureValue, newId, nowIso, rowsFromCsv, validateProject } from '../engine/ml/schema';
import { prepareBenchmark, finalizeRun, trainAlgorithm } from '../engine/ml/trainer';
import { finalizeRetraining } from '../engine/ml/retrain';
import { predictOne } from '../engine/ml/viz';
import {
  historyFromEvolution,
  historyPointFromRun,
  upsertHistory,
  type HistoryPoint,
} from '../engine/ml/history';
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
  updateSchema: (features: FeatureSpec[], target: TargetSpec) => Promise<{ dropped: number }>;
  generateRows: (count: number, regime?: GenerationRegime) => Promise<void>;
  appendRows: (rows: DataRow[], options?: { retrain?: boolean }) => Promise<void>;
  addManualRow: (values: PredictInput, y: number) => Promise<{ ok: boolean; errors: string[] }>;
  importCsv: (text: string) => Promise<{ added: number; errors: string[] }>;
  clearRows: () => Promise<void>;
  train: (options?: { algorithms?: AlgorithmId[]; folds?: number; holdout?: number }) => Promise<void>;
  predict: (values: PredictInput) => PredictionResult | null;
  /** Score one specification with every algorithm fitted in this session. */
  predictAll: (values: PredictInput) => AlgorithmPrediction[];
  canPredict: boolean;
  saveSnapshot: (label: string) => Promise<void>;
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
  const [training, setTraining] = useState<TrainingProgress>(IDLE_TRAINING);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [storageKind, setStorageKind] = useState<DriverKind>('memory');
  const [toast, setToast] = useState<string | null>(null);

  const projectRef = useRef<MlProject | null>(null);
  const runRef = useRef<TrainingRun | null>(null);
  const evolutionRef = useRef<EvolutionEntry[]>([]);
  const historyRef = useRef<HistoryPoint[]>([]);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast(null);
  }, []);

  const installProject = useCallback(async (next: MlProject, options: { resetHistory?: boolean } = {}) => {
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
      setRun(null);
      setSummary(null);
      runRef.current = null;
      evolutionRef.current = [];
      setEvolutionState([]);
      historyRef.current = [];
      setHistoryState([]);
      setSnapshots(await mlStore.listSnapshots(next.id));
    }
  }, []);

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
        const storedRun = await mlStore.loadRunSummary(loaded.id);
        const storedEvolution = await mlStore.loadEvolution(loaded.id);
        if (cancelled) return;
        if (storedRun) {
          const restored = runFromSummary(storedRun);
          runRef.current = restored;
          setRun(restored);
          setSummary(storedRun);
        }
        evolutionRef.current = storedEvolution;
        setEvolutionState(storedEvolution);
        const storedHistory = await mlStore.loadHistory(loaded.id);
        const historyPoints = storedHistory.length > 0 ? storedHistory : historyFromEvolution(storedEvolution);
        if (cancelled) return;
        historyRef.current = historyPoints;
        setHistoryState(historyPoints);
        setSnapshots(await mlStore.listSnapshots(loaded.id));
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
  }, []);

  useEffect(() => {
    return () => {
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
      notify(`プロジェクト「${checked.project.name}」を作成しました。`);
      return { ok: true, errors: [] };
    },
    [installProject, notify],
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
      const storedRun = await mlStore.loadRunSummary(id);
      const storedEvolution = await mlStore.loadEvolution(id);
      const restored = storedRun ? runFromSummary(storedRun) : null;
      runRef.current = restored;
      setRun(restored);
      setSummary(storedRun ?? null);
      evolutionRef.current = storedEvolution;
      setEvolutionState(storedEvolution);
      const storedHistory = await mlStore.loadHistory(id);
      const historyPoints = storedHistory.length > 0 ? storedHistory : historyFromEvolution(storedEvolution);
      historyRef.current = historyPoints;
      setHistoryState(historyPoints);
      setSnapshots(await mlStore.listSnapshots(id));
      setTraining(IDLE_TRAINING);
    },
    [notify],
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
    notify('サンプルプロジェクト「部品原価モデリング（20種×5仕様）」を作成しました。');
  }, [installProject, notify, projects, selectProject]);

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
        }
      }
      notify('プロジェクトを削除しました。');
    },
    [installProject, notify, selectProject],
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

  const updateSchema = useCallback(
    async (features: FeatureSpec[], target: TargetSpec) => {
      const current = projectRef.current;
      if (!current) return { dropped: 0 };
      const keptRows: DataRow[] = [];
      for (const row of current.rows) {
        const values: Record<string, string | number> = {};
        let usable = true;
        for (const spec of features) {
          const value = coerceFeatureValue(spec, row.values[spec.id]);
          if (value === null) {
            usable = false;
            break;
          }
          values[spec.id] = value;
        }
        if (usable) keptRows.push({ ...row, values });
      }
      const next: MlProject = { ...current, features, target, rows: keptRows, updatedAt: nowIso() };
      const dropped = current.rows.length - keptRows.length;
      await persistProject(next);
      if (dropped > 0) {
        await mlStore.clearHistory(next.id);
        setRun(null);
        setSummary(null);
        runRef.current = null;
        evolutionRef.current = [];
        setEvolutionState([]);
        historyRef.current = [];
        setHistoryState([]);
        notify(`スキーマを更新しました。型・範囲に合わない ${dropped} 行を除外しました。`);
      } else {
        notify('スキーマを更新しました。');
      }
      return { dropped };
    },
    [notify, persistProject],
  );

  const applyRows = useCallback(
    async (rows: DataRow[], options: { retrain?: boolean; message?: string } = {}) => {
      const current = projectRef.current;
      if (!current) return;
      const next: MlProject = { ...current, rows: [...current.rows, ...rows], updatedAt: nowIso() };
      await persistProject(next);
      if (options.message) notify(options.message);
      if (options.retrain !== false) await trainRef.current?.();
    },
    [notify, persistProject],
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
      const errors: string[] = [];
      const normalized: Record<string, string | number> = {};
      for (const spec of current.features) {
        const coerced = coerceFeatureValue(spec, values[spec.id]);
        if (coerced === null) {
          errors.push(`${spec.name}: 値が型・範囲に合いません。`);
          continue;
        }
        normalized[spec.id] = coerced;
      }
      if (!Number.isFinite(y)) errors.push(`${current.target.name}: 数値を入力してください。`);
      if (errors.length > 0) return { ok: false, errors };
      const row: DataRow = {
        id: newId('row'),
        values: normalized,
        y,
        source: 'manual',
        at: nowIso(),
        batch: current.rows.reduce((max, entry) => Math.max(max, entry.batch), 0) + 1,
      };
      await applyRows([row], { retrain: current.rows.length > 0, message: '実測データを 1 行追加しました。' });
      return { ok: true, errors: [] };
    },
    [applyRows],
  );

  const importCsv = useCallback<MlContextValue['importCsv']>(
    async (text) => {
      const current = projectRef.current;
      if (!current) return { added: 0, errors: ['プロジェクトがありません。'] };
      const result = rowsFromCsv(current, text);
      if (result.rows.length === 0) return { added: 0, errors: result.errors };
      await applyRows(result.rows, {
        retrain: current.rows.length > 0,
        message: `CSV から ${result.rows.length} 行を追加しました。`,
      });
      return { added: result.rows.length, errors: result.errors };
    },
    [applyRows],
  );

  const clearRows = useCallback(async () => {
    const current = projectRef.current;
    if (!current) return;
    const next: MlProject = { ...current, rows: [], updatedAt: nowIso() };
    await persistProject(next);
    await mlStore.clearHistory(current.id);
    runRef.current = null;
    setRun(null);
    setSummary(null);
    evolutionRef.current = [];
    setEvolutionState([]);
    historyRef.current = [];
    setHistoryState([]);
    notify('実測データをすべて削除しました。');
  }, [notify, persistProject]);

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
      setTraining({ active: true, done: 0, total: algorithms.length, algorithm: null, phase: 'fit' });
      await tick();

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
        const trained = trainAlgorithm(current, prepared, algorithm, index);
        results.push(trained.result);
        if (trained.champion) champions[algorithm] = trained.champion;
        setTraining({ active: true, done: index + 1, total: algorithms.length, algorithm, phase: 'cv' });
        await tick();
      }

      setTraining({ active: true, done: algorithms.length, total: algorithms.length, algorithm: null, phase: 'promote' });
      await tick();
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
      try {
        await mlStore.saveRunSummary(current.id, nextSummary);
        await mlStore.saveEvolution(current.id, nextEvolution);
        await mlStore.saveHistory(current.id, nextHistory);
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

  const predictAll = useCallback<MlContextValue['predictAll']>(
    (values) => {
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
    },
    [],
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
      setSnapshots(await mlStore.addSnapshot(snapshot));
      notify('スナップショットを保存しました。');
    },
    [notify, summary],
  );

  const restoreSnapshot = useCallback(
    async (id: string) => {
      const snapshot = snapshots.find((entry) => entry.id === id);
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
      notify('スナップショットを復元しました。予測には再学習が必要です。');
    },
    [installProject, notify, snapshots],
  );

  const deleteSnapshot = useCallback(
    async (id: string) => {
      await mlStore.deleteSnapshot(id);
      if (projectRef.current) setSnapshots(await mlStore.listSnapshots(projectRef.current.id));
    },
    [],
  );

  const resetAll = useCallback(async () => {
    await mlStore.clearAll();
    const sample = createSampleProject();
    await installProject(sample);
    setTraining(IDLE_TRAINING);
    notify('保存データを初期化し、サンプルプロジェクトを作成しました。');
  }, [installProject, notify]);

  const canPredict = Boolean(run?.championId && run?.champions?.[run.championId]);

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
      updateSchema,
      generateRows,
      appendRows: async (rows, options) => {
        const current = projectRef.current;
        const hasRows = (current?.rows.length ?? 0) > 0;
        await applyRows(
          rows.map((row) => ({ ...row, batch: row.batch || 1 })),
          { ...options, retrain: options?.retrain ?? hasRows },
        );
      },
      addManualRow,
      importCsv,
      clearRows,
      train,
      predict,
      predictAll,
      canPredict,
      saveSnapshot,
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
      updateSchema,
      generateRows,
      applyRows,
      addManualRow,
      importCsv,
      clearRows,
      train,
      predict,
      predictAll,
      canPredict,
      saveSnapshot,
      restoreSnapshot,
      deleteSnapshot,
      resetAll,
    ],
  );

  return <MlContext.Provider value={value}>{children}</MlContext.Provider>;
}
