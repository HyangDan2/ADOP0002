/**
 * WO-02 Model Registry — model versions, champion promotion and rollback.
 *
 * A training run fits up to seven algorithms. Each fitted model that finished
 * without error becomes a *model version* in the registry, with the metrics it
 * earned on that run's shared holdout. Exactly one version is the operating
 * champion; promoting another version archives the previous one and leaves a
 * trail so the previous champion can be restored (rollback).
 *
 * Only metadata is persisted: fitted trees and coefficients are cheap to
 * reproduce and a stale serialized model would silently serve old data. A
 * promotion therefore needs a fitted model in the current session; without one
 * the registry is updated but prediction asks for a retrain.
 */

import { newId, nowIso } from './schema';
import type {
  AlgorithmId,
  AlgorithmResult,
  Family,
  MlProject,
  ProjectSummary,
  RunSummary,
  TrainingRun,
} from './types';

export type ModelStatus = 'champion' | 'archived';

export interface ModelMetrics {
  rmse: number;
  mae: number;
  r2: number;
  cvRmse: number | null;
}

export interface ModelVersion {
  id: string;
  projectId: string;
  /** 1-based, per project. */
  version: number;
  name: string;
  description: string;
  algorithmId: AlgorithmId;
  label: string;
  family: Family;
  at: string;
  runId: string;
  round: number;
  rows: number;
  featureCount: number;
  encodedWidth: number;
  metrics: ModelMetrics;
  params: Record<string, number | string>;
  status: ModelStatus;
  promotedAt: string | null;
}

export interface ModelRegistry {
  versions: ModelVersion[];
  championVersionId: string | null;
  /** Previously operating champion versions, oldest first (rollback stack). */
  trail: string[];
}

/**
 * One persisted training-history record. The full per-fold detail lives in the
 * run summary; this keeps what a history list and detail pane need, and names
 * the model versions the round produced so deletion can protect them.
 */
export interface TrainingRecord {
  id: string;
  projectId: string;
  runId: string;
  at: string;
  round: number;
  rows: number;
  featureCount: number;
  encodedWidth: number;
  folds: number;
  holdout: number;
  seed: number;
  algorithms: Array<{
    id: AlgorithmId;
    label: string;
    status: 'ok' | 'failed';
    rmse: number | null;
    mae: number | null;
    r2: number | null;
    cvRmse: number | null;
    fitMs: number;
  }>;
  championId: AlgorithmId | null;
  championLabel: string;
  championRmse: number | null;
  decision: 'PROMOTED' | 'RETAINED_PREVIOUS' | 'FAILED';
  elapsedMs: number;
  warnings: string[];
  versionIds: string[];
  /** Run settings that produced this record (what the user chose). */
  note: string;
}

export function emptyRegistry(): ModelRegistry {
  return { versions: [], championVersionId: null, trail: [] };
}

export function nextVersionNumber(versions: ModelVersion[]): number {
  return versions.reduce((max, entry) => Math.max(max, entry.version), 0) + 1;
}

export function versionName(project: ProjectSummary | MlProject, version: number, algorithmLabel: string): string {
  return `${project.name} v${version} · ${algorithmLabel}`;
}

export function metricsFromResult(result: AlgorithmResult): ModelMetrics {
  return {
    rmse: result.test.rmse,
    mae: result.test.mae,
    r2: result.test.r2,
    cvRmse: Number.isFinite(result.cv.meanRmse) ? result.cv.meanRmse : null,
  };
}

export interface BuildVersionsInput {
  project: MlProject;
  run: TrainingRun;
  decision: 'PROMOTED' | 'RETAINED_PREVIOUS' | 'FAILED';
  /** Operational champion before this round, when it had a registry entry. */
  previousChampionVersionId: string | null;
}

/**
 * Turn one training run into registry entries. Every successful algorithm gets
 * a version; the run's operating champion becomes the champion version. When a
 * round retained the previous champion, the previous champion version stays in
 * force and this round's candidate versions are archived.
 */
export function buildVersions(input: BuildVersionsInput): {
  versions: ModelVersion[];
  championVersionId: string | null;
  trail: string[];
} {
  const { project, run, decision, previousChampionVersionId } = input;
  const at = run.at;
  const base = nextVersionNumber([]);
  const made: ModelVersion[] = [];
  const championAlgorithm = run.operational?.algorithmId ?? run.championId;
  const championKept = decision === 'RETAINED_PREVIOUS' && Boolean(previousChampionVersionId);

  let versionNo = base;
  for (const result of run.results) {
    if (result.status !== 'ok') continue;
    const isChampion = !championKept && result.id === championAlgorithm;
    made.push({
      id: newId('mver'),
      projectId: project.id,
      version: versionNo,
      name: `${project.name} · ${result.label}`,
      description: '',
      algorithmId: result.id,
      label: result.label,
      family: result.family,
      at,
      runId: run.id,
      round: run.round,
      rows: run.rows,
      featureCount: run.featureCount,
      encodedWidth: run.encodedWidth,
      metrics: metricsFromResult(result),
      params: result.params,
      status: isChampion ? 'champion' : 'archived',
      promotedAt: isChampion ? at : null,
    });
    versionNo += 1;
  }

  const championVersion = made.find((entry) => entry.status === 'champion') ?? null;
  const trail: string[] = [];
  if (championKept && previousChampionVersionId) trail.push(previousChampionVersionId);
  else if (previousChampionVersionId) trail.push(previousChampionVersionId);
  return {
    versions: made,
    championVersionId: championKept ? previousChampionVersionId : (championVersion?.id ?? null),
    trail: trail.slice(-20),
  };
}

/** Append a run's versions to a registry, renumbering them after the existing ones. */
export function appendRunVersions(
  registry: ModelRegistry,
  projectName: string,
  versions: ModelVersion[],
  championVersionId: string | null,
  trail: string[],
): ModelRegistry {
  const start = nextVersionNumber(registry.versions);
  const renumbered = versions.map((entry, index) => ({
    ...entry,
    version: start + index,
    name: `${projectName} v${start + index} · ${entry.label}`,
  }));
  return {
    versions: [...renumbered, ...registry.versions],
    championVersionId: championVersionId ?? registry.championVersionId,
    trail: [...registry.trail, ...trail].slice(-20),
  };
}

export interface RegistryActionResult {
  ok: boolean;
  error?: string;
  registry: ModelRegistry;
}

export function promoteVersion(registry: ModelRegistry, id: string, at = nowIso()): RegistryActionResult {
  const target = registry.versions.find((entry) => entry.id === id);
  if (!target) return { ok: false, error: 'モデルが見つかりません。', registry };
  if (registry.championVersionId === id) return { ok: false, error: 'すでに運用チャンピオンです。', registry };
  const previous = registry.championVersionId;
  const versions = registry.versions.map((entry) => {
    if (entry.id === id) return { ...entry, status: 'champion' as ModelStatus, promotedAt: at };
    if (entry.id === previous) return { ...entry, status: 'archived' as ModelStatus, promotedAt: entry.promotedAt };
    return entry.status === 'champion' ? { ...entry, status: 'archived' as ModelStatus } : entry;
  });
  return {
    ok: true,
    registry: {
      versions,
      championVersionId: id,
      trail: previous ? [...registry.trail, previous].slice(-20) : registry.trail,
    },
  };
}

/** Restore the champion that was in force before the last promotion. */
export function rollbackChampion(registry: ModelRegistry, at = nowIso()): RegistryActionResult {
  const previousId = [...registry.trail].reverse().find((id) => id !== registry.championVersionId);
  if (!previousId) {
    return { ok: false, error: 'ロールバックできる以前のチャンピオンがありません。', registry };
  }
  const exists = registry.versions.some((entry) => entry.id === previousId);
  if (!exists) {
    return { ok: false, error: '以前のチャンピオンのモデルが削除されています。', registry };
  }
  const current = registry.championVersionId;
  const versions = registry.versions.map((entry) => {
    if (entry.id === previousId) return { ...entry, status: 'champion' as ModelStatus, promotedAt: at };
    if (entry.id === current) return { ...entry, status: 'archived' as ModelStatus };
    return entry;
  });
  return {
    ok: true,
    registry: {
      versions,
      championVersionId: previousId,
      trail: registry.trail.filter((id) => id !== previousId),
    },
  };
}

export function renameVersion(
  registry: ModelRegistry,
  id: string,
  patch: { name?: string; description?: string; note?: string },
): RegistryActionResult {
  const target = registry.versions.find((entry) => entry.id === id);
  if (!target) return { ok: false, error: 'モデルが見つかりません。', registry };
  const name = patch.name?.trim();
  if (patch.name !== undefined && !name) return { ok: false, error: 'モデル名を入力してください。', registry };
  return {
    ok: true,
    registry: {
      ...registry,
      versions: registry.versions.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              name: name ?? entry.name,
              description: patch.description ?? entry.description,
            }
          : entry,
      ),
    },
  };
}

/** The operating model may never be deleted — promote another version first. */
export function deleteVersion(registry: ModelRegistry, id: string): RegistryActionResult {
  if (registry.championVersionId === id) {
    return {
      ok: false,
      error: '運用チャンピオンは削除できません。先に別のモデルをチャンピオンに昇格してください。',
      registry,
    };
  }
  if (!registry.versions.some((entry) => entry.id === id)) {
    return { ok: false, error: 'モデルが見つかりません。', registry };
  }
  return {
    ok: true,
    registry: {
      ...registry,
      versions: registry.versions.filter((entry) => entry.id !== id),
      trail: registry.trail.filter((entryId) => entryId !== id),
    },
  };
}

export interface IntegrityIssue {
  level: 'error' | 'warning';
  message: string;
}

/** Model artifact ↔ evaluation integrity, checked against the artefacts we keep. */
export function versionIntegrity(
  version: ModelVersion,
  project: MlProject | null,
  summary: RunSummary | null,
): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  if (!project || project.id !== version.projectId) {
    issues.push({ level: 'error', message: 'プロジェクトが一致しません。' });
    return issues;
  }
  if (version.rows < 12) issues.push({ level: 'error', message: '学習行数が 12 行未満です。' });
  if (!Number.isFinite(version.metrics.rmse) || version.metrics.rmse < 0) {
    issues.push({ level: 'error', message: 'RMSE が不正です。' });
  }
  if (version.featureCount !== project.features.length) {
    issues.push({
      level: 'warning',
      message: `変数数が現在のスキーマ (${project.features.length}) と一致しません（記録 ${version.featureCount}）。`,
    });
  }
  if (summary && summary.runId === version.runId) {
    const result = summary.results.find((entry) => entry.id === version.algorithmId);
    if (!result) issues.push({ level: 'warning', message: '学習記録に該当アルゴリズムの評価がありません。' });
    else if (Math.abs(result.test.rmse - version.metrics.rmse) > 1e-9) {
      issues.push({ level: 'error', message: '保存された評価サマリーと RMSE が一致しません。' });
    }
  } else if (summary) {
    // A round that retained the champion keeps this version in service while the
    // summary is rewritten with the champion re-scored on the new holdout. That
    // is consistent when the operational model and RMSE agree.
    const operational = summary.operational;
    const matches =
      operational !== null &&
      operational.algorithmId === version.algorithmId &&
      Math.abs(operational.test.rmse - version.metrics.rmse) < 1e-6;
    if (!matches) {
      issues.push({ level: 'warning', message: '現在の評価サマリーはこのモデルの学習回ではありません。' });
    }
  }
  if (version.rows > project.rows.length) {
    issues.push({ level: 'warning', message: 'モデル学習時より実測行が減っています。' });
  }
  return issues;
}

export function registrySummary(registry: ModelRegistry): {
  total: number;
  champion: ModelVersion | null;
  bestRmse: number | null;
} {
  const champion = registry.versions.find((entry) => entry.id === registry.championVersionId) ?? null;
  const bestRmse = registry.versions.reduce<number | null>(
    (best, entry) => (best === null || entry.metrics.rmse < best ? entry.metrics.rmse : best),
    null,
  );
  return { total: registry.versions.length, champion, bestRmse };
}
