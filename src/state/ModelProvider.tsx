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
import type {
  CostModel,
  DependencyGraph,
  ModelEvaluation,
  ModelSnapshot,
  ModelSummary,
} from '../engine/cost/types';
import { analyzeDependencies } from '../engine/cost/dag';
import { evaluateModel, resolveScenario } from '../engine/cost/engine';
import { createBlankModel, duplicateModel, newId, nowIso } from '../engine/cost/model';
import { SAMPLE_FACTORIES } from '../engine/cost/samples';
import { describeDriver, modelStore, type DriverKind } from '../lib/modelStore';
import { parseModelDocument, validateModel, type ModelParseResult } from '../lib/modelSchema';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

interface ModelContextValue {
  status: 'loading' | 'ready' | 'error';
  loadError: string | null;
  model: CostModel | null;
  evaluation: ModelEvaluation | null;
  graph: DependencyGraph | null;
  models: ModelSummary[];
  scenarioId: string;
  snapshots: ModelSnapshot[];
  saveState: SaveState;
  saveError: string | null;
  storageLabel: string;
  storageKind: DriverKind;
  toast: string | null;
  notify: (message: string) => void;
  dismissToast: () => void;
  setScenarioId: (id: string) => void;
  update: (recipe: (current: CostModel) => CostModel) => void;
  flush: () => Promise<void>;
  selectModel: (id: string) => Promise<void>;
  createBlank: () => Promise<void>;
  createFromSample: (key: string) => Promise<void>;
  duplicateCurrent: () => Promise<void>;
  removeModel: (id: string) => Promise<void>;
  importModel: (text: string) => Promise<ModelParseResult>;
  takeSnapshot: (label?: string) => Promise<void>;
  restoreSnapshot: (id: string) => Promise<void>;
  removeSnapshot: (id: string) => Promise<void>;
  resetAll: () => Promise<void>;
}

const ModelContext = createContext<ModelContextValue | null>(null);

export function useModel(): ModelContextValue {
  const context = useContext(ModelContext);
  if (!context) throw new Error('useModel must be used inside <ModelProvider>');
  return context;
}

const AUTOSAVE_DELAY = 450;

export function ModelProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [model, setModel] = useState<CostModel | null>(null);
  const [models, setModels] = useState<ModelSummary[]>([]);
  const [scenarioId, setScenarioIdState] = useState('base');
  const [snapshots, setSnapshots] = useState<ModelSnapshot[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [storageKind, setStorageKind] = useState<DriverKind>('memory');
  const [toast, setToast] = useState<string | null>(null);

  const modelRef = useRef<CostModel | null>(null);
  const saveTimer = useRef<number | null>(null);
  const pending = useRef<CostModel | null>(null);
  const toastTimer = useRef<number | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast(null);
  }, []);

  const persist = useCallback(
    async (target: CostModel) => {
      try {
        await modelStore.saveModel(target);
        if (modelRef.current?.id === target.id) setSaveState('saved');
        setSaveError(null);
        setModels(await modelStore.listModels());
      } catch (error) {
        setSaveState('error');
        setSaveError(error instanceof Error ? error.message : '保存できませんでした。');
      }
    },
    [],
  );

  const scheduleSave = useCallback(
    (next: CostModel) => {
      pending.current = next;
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        saveTimer.current = null;
        const target = pending.current;
        pending.current = null;
        if (target) void persist(target);
      }, AUTOSAVE_DELAY);
    },
    [persist],
  );

  const flush = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const target = pending.current ?? modelRef.current;
    pending.current = null;
    if (target) await persist(target);
  }, [persist]);

  const applyModel = useCallback((next: CostModel) => {
    modelRef.current = next;
    setModel(next);
    setScenarioIdState(resolveScenario(next).id);
    setSaveState('saved');
  }, []);

  const refreshSnapshots = useCallback(async (modelId: string) => {
    setSnapshots(await modelStore.listSnapshots(modelId));
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const kind = await modelStore.driverKind();
        if (cancelled) return;
        setStorageKind(kind);
        const activeId = await modelStore.ensureSeed();
        const list = await modelStore.listModels();
        const loaded = activeId ? await modelStore.loadModel(activeId) : undefined;
        if (cancelled) return;
        setModels(list);
        if (loaded) {
          modelRef.current = loaded;
          setModel(loaded);
          setScenarioIdState(resolveScenario(loaded).id);
          setSnapshots(await modelStore.listSnapshots(loaded.id));
          setSaveState('saved');
          setStatus('ready');
        } else {
          setStatus('error');
          setLoadError('モデルを読み込めませんでした。保存領域へアクセスできたか確認してください。');
        }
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
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [flush]);

  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const update = useCallback(
    (recipe: (current: CostModel) => CostModel) => {
      const current = modelRef.current;
      if (!current) return;
      const drafted = recipe(current);
      const next: CostModel = { ...drafted, updatedAt: nowIso() };
      modelRef.current = next;
      setModel(next);
      setSaveState('dirty');
      scheduleSave(next);
    },
    [scheduleSave],
  );

  const setScenarioId = useCallback(
    (id: string) => {
      const current = modelRef.current;
      if (!current) return;
      if (!current.scenarios.some((scenario) => scenario.id === id)) return;
      setScenarioIdState(id);
    },
    [],
  );

  const selectModel = useCallback(
    async (id: string) => {
      await flush();
      const next = await modelStore.loadModel(id);
      if (!next) {
        notify('モデルを読み込めませんでした。');
        return;
      }
      applyModel(next);
      await modelStore.setActiveModelId(id);
      await refreshSnapshots(id);
      setModels(await modelStore.listModels());
    },
    [applyModel, flush, notify, refreshSnapshots],
  );

  const installNew = useCallback(
    async (draft: CostModel, message: string) => {
      await flush();
      const fresh: CostModel = { ...draft, id: newId('model'), createdAt: nowIso(), updatedAt: nowIso() };
      await modelStore.saveModel(fresh);
      await modelStore.setActiveModelId(fresh.id);
      applyModel(fresh);
      setSnapshots([]);
      setModels(await modelStore.listModels());
      notify(message);
    },
    [applyModel, flush, notify],
  );

  const createBlank = useCallback(async () => {
    await installNew(createBlankModel(), '白紙のモデルを作成しました。');
  }, [installNew]);

  const createFromSample = useCallback(
    async (key: string) => {
      const factory = SAMPLE_FACTORIES.find((entry) => entry.key === key) ?? SAMPLE_FACTORIES[0];
      await installNew(factory.create(), `サンプル「${factory.label}」を追加しました。`);
    },
    [installNew],
  );

  const duplicateCurrent = useCallback(async () => {
    const current = modelRef.current;
    if (!current) return;
    await flush();
    const copy = duplicateModel(current);
    await modelStore.saveModel(copy);
    await modelStore.setActiveModelId(copy.id);
    applyModel(copy);
    setSnapshots([]);
    setModels(await modelStore.listModels());
    notify('モデルを複製しました。');
  }, [applyModel, flush, notify]);

  const removeModel = useCallback(
    async (id: string) => {
      await modelStore.deleteModel(id);
      const list = await modelStore.listModels();
      setModels(list);
      if (modelRef.current?.id === id) {
        if (list.length > 0) {
          await selectModel(list[0].id);
        } else {
          const activeId = await modelStore.ensureSeed();
          const seeded = await modelStore.loadModel(activeId);
          if (seeded) applyModel(seeded);
        }
      }
      notify('モデルを削除しました。');
    },
    [applyModel, notify, selectModel],
  );

  const takeSnapshot = useCallback(
    async (label?: string) => {
      const current = modelRef.current;
      if (!current) return;
      const evaluation = evaluateModel(current);
      const snapshot: ModelSnapshot = {
        id: newId('snap'),
        modelId: current.id,
        label: label?.trim() || `${evaluation.scenarioName} · ${new Date().toLocaleString('ja-JP')}`,
        at: nowIso(),
        grandTotal: evaluation.grandTotal,
        currency: current.currency,
        itemCount: current.items.length,
        document: JSON.parse(JSON.stringify(current)) as CostModel,
      };
      const next = await modelStore.addSnapshot(snapshot);
      setSnapshots(next);
      notify('スナップショットを保存しました。');
    },
    [notify],
  );

  const restoreSnapshot = useCallback(
    async (id: string) => {
      const snapshot = snapshots.find((entry) => entry.id === id);
      if (!snapshot) {
        notify('スナップショットが見つかりません。');
        return;
      }
      const checked = validateModel(snapshot.document);
      if (!checked.ok || !checked.model) {
        notify('このスナップショットは読み込めませんでした。');
        return;
      }
      // Keep the present state before overwriting it, so a restore is reversible.
      await takeSnapshot('復元前の自動保存');
      const restored: CostModel = { ...checked.model, updatedAt: nowIso() };
      modelRef.current = restored;
      setModel(restored);
      setScenarioIdState(resolveScenario(restored).id);
      await modelStore.saveModel(restored);
      await modelStore.setActiveModelId(restored.id);
      setSaveState('saved');
      await refreshSnapshots(restored.id);
      setModels(await modelStore.listModels());
      notify('スナップショットを復元しました。');
    },
    [notify, refreshSnapshots, snapshots, takeSnapshot],
  );

  const removeSnapshot = useCallback(
    async (id: string) => {
      await modelStore.deleteSnapshot(id);
      if (modelRef.current) await refreshSnapshots(modelRef.current.id);
    },
    [refreshSnapshots],
  );

  const importModel = useCallback(
    async (text: string) => {
      const result = parseModelDocument(text);
      if (!result.ok || !result.model) return result;
      await flush();
      const current = modelRef.current;
      if (current) {
        const evaluation = evaluateModel(current);
        await modelStore.addSnapshot({
          id: newId('snap'),
          modelId: current.id,
          label: 'インポート前の自動保存',
          at: nowIso(),
          grandTotal: evaluation.grandTotal,
          currency: current.currency,
          itemCount: current.items.length,
          document: JSON.parse(JSON.stringify(current)) as CostModel,
        });
      }
      const list = await modelStore.listModels();
      const incoming: CostModel = {
        ...result.model,
        id: list.some((entry) => entry.id === result.model!.id) ? newId('model') : result.model.id,
        updatedAt: nowIso(),
      };
      await modelStore.saveModel(incoming);
      await modelStore.setActiveModelId(incoming.id);
      applyModel(incoming);
      setSnapshots(await modelStore.listSnapshots(incoming.id));
      setModels(await modelStore.listModels());
      return { ...result, model: incoming };
    },
    [applyModel, flush],
  );

  const resetAll = useCallback(async () => {
    await modelStore.clearAll();
    setSnapshots([]);
    const activeId = await modelStore.ensureSeed();
    const loaded = activeId ? await modelStore.loadModel(activeId) : undefined;
    setModels(await modelStore.listModels());
    if (loaded) applyModel(loaded);
    notify('保存データを初期化し、サンプルを読み込み直しました。');
  }, [applyModel, notify]);

  const evaluation = useMemo(
    () => (model ? evaluateModel(model, scenarioId) : null),
    [model, scenarioId],
  );
  const graph = useMemo(() => (model ? analyzeDependencies(model) : null), [model]);

  const value: ModelContextValue = {
    status,
    loadError,
    model,
    evaluation,
    graph,
    models,
    scenarioId,
    snapshots,
    saveState,
    saveError,
    storageKind,
    storageLabel: describeDriver(storageKind),
    toast,
    notify,
    dismissToast,
    setScenarioId,
    update,
    flush,
    selectModel,
    createBlank,
    createFromSample,
    duplicateCurrent,
    removeModel,
    importModel,
    takeSnapshot,
    restoreSnapshot,
    removeSnapshot,
    resetAll,
  };

  return <ModelContext.Provider value={value}>{children}</ModelContext.Provider>;
}
