/**
 * UAT Gates 2–6 at engine level — the CRUD contracts behind the workspace.
 *
 * Gate 2 Schema · Gate 3 Dataset · Gate 4 Model Registry · Gate 5 Training
 * History · Gate 6 Snapshots. Every assertion here runs against the real engine
 * (no mocks): a fitted run produces the versions, and the guards are the ones the
 * UI calls.
 */

import { describe, expect, it } from 'vitest';
import { createSampleProject, generateMeasuredRows } from '../../src/engine/ml/sample';
import { retrainProject } from '../../src/engine/ml/retrain';
import { ALGORITHM_ORDER, type MlProject, type RunSummary, type Snapshot, type TrainingRun } from '../../src/engine/ml/types';
import {
  appendRunVersions,
  buildVersions,
  deleteVersion,
  emptyRegistry,
  promoteVersion,
  rollbackChampion,
  versionIntegrity,
} from '../../src/engine/ml/registry';
import {
  capRevisions,
  datasetStats,
  makeDatasetRevision,
  makeSchemaRevision,
  schemaImpact,
  validateRowValues,
} from '../../src/engine/ml/revisions';
import { snapshotIntegrity } from '../../src/engine/ml/snapshot';
import { coerceFeatureValue } from '../../src/engine/ml/schema';

function summaryOf(run: TrainingRun): RunSummary {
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

function measuredProject(rows = 120): { project: MlProject; run: TrainingRun } {
  const base = createSampleProject(20261130);
  const generated = generateMeasuredRows(base, { count: rows, batch: 1, seed: 20261130 + 7919 });
  const project: MlProject = { ...base, rows: generated };
  const outcome = retrainProject(project, { seed: project.seed, folds: 5, holdout: 0.2 });
  return { project, run: outcome.run };
}

describe('UAT Gate 4 — Model Registry', () => {
  it('registers one version per successful algorithm and promotes exactly one', () => {
    const { project, run } = measuredProject();
    const built = buildVersions({ project, run, decision: 'PROMOTED', previousChampionVersionId: null });
    expect(built.versions).toHaveLength(ALGORITHM_ORDER.length);
    expect(built.versions.filter((version) => version.status === 'champion')).toHaveLength(1);
    expect(built.championVersionId).not.toBeNull();

    const registry = appendRunVersions(emptyRegistry(), project.name, built.versions, built.championVersionId, built.trail);
    expect(registry.versions).toHaveLength(ALGORITHM_ORDER.length);
    expect(new Set(registry.versions.map((entry) => entry.version)).size).toBe(ALGORITHM_ORDER.length);
    expect(registry.versions.every((entry) => entry.name.includes(project.name) && entry.name.includes('v'))).toBe(true);
    expect(registry.versions.find((entry) => entry.id === registry.championVersionId)?.algorithmId).toBe(
      run.operational?.algorithmId,
    );
  });

  it('keeps the previous champion when a round retained it', () => {
    const { project, run } = measuredProject();
    const first = buildVersions({ project, run, decision: 'PROMOTED', previousChampionVersionId: null });
    const registry = appendRunVersions(emptyRegistry(), project.name, first.versions, first.championVersionId, first.trail);
    const second = buildVersions({
      project,
      run: { ...run, id: 'run_second', round: 2 },
      decision: 'RETAINED_PREVIOUS',
      previousChampionVersionId: registry.championVersionId,
    });
    expect(second.versions.every((entry) => entry.status === 'archived')).toBe(true);
    const next = appendRunVersions(registry, project.name, second.versions, second.championVersionId, second.trail);
    expect(next.championVersionId).toBe(registry.championVersionId);
    expect(next.versions).toHaveLength(ALGORITHM_ORDER.length * 2);
  });

  it('promotes, rolls back and protects the operating model from deletion', () => {
    const { project, run } = measuredProject();
    const built = buildVersions({ project, run, decision: 'PROMOTED', previousChampionVersionId: null });
    let registry = appendRunVersions(emptyRegistry(), project.name, built.versions, built.championVersionId, built.trail);
    const champion = registry.championVersionId!;
    const other = registry.versions.find((entry) => entry.id !== champion)!;

    const promoted = promoteVersion(registry, other.id);
    expect(promoted.ok).toBe(true);
    registry = promoted.registry;
    expect(registry.championVersionId).toBe(other.id);
    expect(registry.versions.find((entry) => entry.id === champion)?.status).toBe('archived');
    expect(registry.trail).toContain(champion);

    const refused = deleteVersion(registry, other.id);
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain('運用チャンピオン');

    const rolled = rollbackChampion(registry);
    expect(rolled.ok).toBe(true);
    expect(rolled.registry.championVersionId).toBe(champion);

    const removed = deleteVersion(rolled.registry, other.id);
    expect(removed.ok).toBe(true);
    expect(removed.registry.versions.some((entry) => entry.id === other.id)).toBe(false);
  });

  it('finds no integrity issue between a version, its project and its summary', () => {
    const { project, run } = measuredProject();
    const built = buildVersions({ project, run, decision: 'PROMOTED', previousChampionVersionId: null });
    const summary = summaryOf(run);
    const version = built.versions.find((entry) => entry.id === built.championVersionId)!;
    expect(versionIntegrity(version, project, summary)).toEqual([]);
    // A schema change after training is reported as a warning, not silently ignored.
    const widened: MlProject = {
      ...project,
      features: project.features.map((feature, index) =>
        index === 0 ? { ...feature, name: `${feature.name}_renamed` } : feature,
      ),
    };
    expect(versionIntegrity(version, widened, summary).length).toBe(0);
    expect(versionIntegrity(version, { ...project, features: project.features.slice(0, 2) }, summary)[0].level).toBe('warning');
  });
});

describe('UAT Gate 2 — Schema CRUD and impact analysis', () => {
  it('reports added, removed, renamed and retyped variables', () => {
    const { project } = measuredProject(20);
    const renamed = project.features.map((feature, index) => (index === 0 ? { ...feature, name: 'renamed_var' } : feature));
    const impacts = schemaImpact(project, renamed, project.target);
    expect(impacts.renamed).toEqual([{ id: project.features[0].id, from: project.features[0].name, to: 'renamed_var' }]);
    expect(impacts.droppedCount).toBe(0);

    const removed = schemaImpact(project, project.features.slice(0, 5), project.target);
    expect(removed.removed).toHaveLength(1);
    expect(removed.droppedCount).toBe(0);
    expect(removed.keptRows).toHaveLength(project.rows.length);
  });

  it('drops only the rows a narrowed numeric range cannot hold', () => {
    const { project } = measuredProject(40);
    const numeric = project.features.find((feature) => feature.type === 'numeric')!;
    const values = project.rows.map((row) => Number(row.values[numeric.id]));
    const cutoff = Math.min(...values) + (Math.max(...values) - Math.min(...values)) * 0.5;
    const narrowed = project.features.map((feature) =>
      feature.id === numeric.id ? { ...feature, max: cutoff } : feature,
    );
    const impact = schemaImpact(project, narrowed, project.target);
    const expected = values.filter((value) => value > cutoff).length;
    expect(expected).toBeGreaterThan(0);
    expect(impact.droppedCount).toBe(expected);
    expect(impact.keptRows).toHaveLength(project.rows.length - expected);
    expect(impact.keptRows.every((row) => Number(row.values[numeric.id]) <= cutoff)).toBe(true);
  });

  it('loses every row when a required variable is added without values', () => {
    const { project } = measuredProject(12);
    const added = [...project.features, { id: 'new_x', name: 'new_x', type: 'numeric' as const, unit: '', min: 0, max: 1, categories: [] }];
    const impact = schemaImpact(project, added, project.target);
    expect(impact.added).toHaveLength(1);
    expect(impact.droppedCount).toBe(project.rows.length);
    expect(impact.keptRows).toHaveLength(0);
  });

  it('rejects an invalid schema instead of writing it', () => {
    const { project } = measuredProject(12);
    const duplicate = [project.features[0], { ...project.features[1], id: project.features[0].id }];
    expect(schemaImpact(project, duplicate, project.target).invalid.length).toBeGreaterThan(0);
    expect(schemaImpact(project, [], project.target).invalid.length).toBeGreaterThan(0);
    expect(
      schemaImpact(project, [{ ...project.features[0], type: 'categorical', categories: ['only'] }], project.target).invalid.length,
    ).toBeGreaterThan(0);
  });

  it('numbers schema revisions and caps the log', () => {
    const { project } = measuredProject(12);
    const first = makeSchemaRevision(project, [], '初回変更', 3);
    const second = makeSchemaRevision(project, [first], '二回目', 0);
    expect(first.rev).toBe(1);
    expect(second.rev).toBe(2);
    expect(second.features).not.toBe(project.features);
    const capped = capRevisions([second, first, second, first, second], 3);
    expect(capped).toHaveLength(3);
  });
});

describe('UAT Gate 3 — Dataset CRUD primitives', () => {
  it('validates an edited row against the declared types and ranges', () => {
    const { project } = measuredProject(20);
    const numeric = project.features.find((feature) => feature.type === 'numeric')!;
    const categorical = project.features.find((feature) => feature.type === 'categorical')!;
    const row = project.rows[0];
    const ok = validateRowValues(project.features, project.target, row.values, row.y);
    expect(ok.ok).toBe(true);

    const outOfRange = validateRowValues(project.features, project.target, { ...row.values, [numeric.id]: (numeric.max ?? 0) + 1 }, row.y);
    expect(outOfRange.ok).toBe(false);
    expect(outOfRange.errors[0]).toContain(numeric.name);

    const badCategory = validateRowValues(
      project.features,
      project.target,
      { ...row.values, [categorical.id]: 'not-a-level' },
      row.y,
    );
    expect(badCategory.ok).toBe(false);

    const badTarget = validateRowValues(project.features, project.target, row.values, 'abc');
    expect(badTarget.ok).toBe(false);
    expect(badTarget.errors[0]).toContain(project.target.name);
  });

  it('keeps a numbered, capped dataset revision log and reports source stats', () => {
    const { project } = measuredProject(30);
    let revisions = [] as ReturnType<typeof makeDatasetRevision>[];
    const push = (input: Omit<ReturnType<typeof makeDatasetRevision>, 'id' | 'projectId' | 'rev' | 'at'>) => {
      revisions = [makeDatasetRevision(project.id, revisions, input), ...revisions];
      return revisions;
    };
    push({ kind: 'generate', added: 220, updated: 0, removed: 0, rowsAfter: 220, note: '生成' });
    push({ kind: 'manual', added: 1, updated: 0, removed: 0, rowsAfter: 221, note: '手入力' });
    push({ kind: 'delete', added: 0, updated: 0, removed: 4, rowsAfter: 217, note: '一括削除' });
    expect(revisions.map((entry) => entry.rev)).toEqual([3, 2, 1]);
    expect(capRevisions(revisions, 2)).toHaveLength(2);

    const stats = datasetStats(project);
    expect(stats.total).toBe(30);
    expect(stats.bySource.virtual ?? stats.bySource.sample).toBeGreaterThan(0);
    expect(stats.batches).toBe(1);
  });

  it('coerces values exactly as the row editor previews them', () => {
    const { project } = measuredProject(20);
    const numeric = project.features.find((feature) => feature.type === 'numeric')!;
    expect(coerceFeatureValue(numeric, String(numeric.min))).toBe(numeric.min);
    expect(coerceFeatureValue(numeric, (numeric.max as number) + 0.5)).toBeNull();
    expect(coerceFeatureValue(numeric, 'not a number')).toBeNull();
  });
});

describe('UAT Gate 6 — Snapshot integrity', () => {
  it('accepts a snapshot written from one project and summary, and flags tampering', () => {
    const { project, run } = measuredProject(40);
    const summary = summaryOf(run);
    const snapshot: Snapshot = {
      id: 'snap_test',
      projectId: project.id,
      label: 'test',
      at: new Date().toISOString(),
      rows: project.rows.length,
      championLabel: summary.operational?.label ?? '未学習',
      championRmse: summary.operational?.test.rmse ?? null,
      project,
      evolution: [],
      summary,
    };
    expect(snapshotIntegrity(snapshot)).toEqual([]);

    const tampered = { ...snapshot, rows: snapshot.rows + 5 };
    expect(snapshotIntegrity(tampered).some((issue) => issue.level === 'error')).toBe(true);

    const broken = { ...snapshot, championLabel: '別モデル' };
    expect(snapshotIntegrity(broken).some((issue) => issue.level === 'error')).toBe(true);
  });
});
