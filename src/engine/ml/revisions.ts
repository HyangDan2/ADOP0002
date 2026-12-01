/**
 * WO-02 Schema / Dataset revisions.
 *
 * A modelling project's schema is user-authored, so changing it can invalidate
 * measured rows. Nothing is written until the caller has seen the impact: this
 * module answers "which rows would this change lose?" against the current data
 * and then performs exactly that, recording a revision either way.
 */

import { coerceFeatureValue, newId, nowIso } from './schema';
import type { DataRow, FeatureSpec, MlProject, TargetSpec } from './types';

export interface SchemaRevision {
  id: string;
  projectId: string;
  /** 1-based, per project. */
  rev: number;
  at: string;
  note: string;
  features: FeatureSpec[];
  target: TargetSpec;
  rowCount: number;
  droppedRows: number;
}

export type DatasetRevisionKind = 'generate' | 'manual' | 'import' | 'update' | 'delete' | 'clear' | 'schema' | 'restore';

export interface DatasetRevision {
  id: string;
  projectId: string;
  rev: number;
  at: string;
  kind: DatasetRevisionKind;
  added: number;
  updated: number;
  removed: number;
  rowsAfter: number;
  note: string;
}

export const DATASET_REVISION_LIMIT = 60;
export const SCHEMA_REVISION_LIMIT = 30;

export function nextRevisionNumber<T extends { rev: number }>(revisions: T[]): number {
  return revisions.reduce((max, entry) => Math.max(max, entry.rev), 0) + 1;
}

export interface SchemaImpact {
  added: FeatureSpec[];
  removed: FeatureSpec[];
  renamed: Array<{ id: string; from: string; to: string }>;
  retyped: Array<{ id: string; name: string }>;
  droppedRowIds: string[];
  droppedCount: number;
  totalRows: number;
  /** Rows that survive, with values re-bound to the new feature set. */
  keptRows: DataRow[];
  /** True when no proposed feature is left. */
  invalid: string[];
}

/** What a schema change would do to the rows already measured. */
export function schemaImpact(project: MlProject, features: FeatureSpec[], target: TargetSpec): SchemaImpact {
  const invalid: string[] = [];
  if (features.length < 1) invalid.push('説明変数 X が 1 つもありません。');
  const ids = new Set<string>();
  for (const spec of features) {
    if (ids.has(spec.id)) invalid.push(`変数 id「${spec.id}」が重複しています。`);
    ids.add(spec.id);
    if (!spec.name.trim()) invalid.push('名前のない変数があります。');
    if (spec.type === 'categorical' && spec.categories.length < 2) {
      invalid.push(`${spec.name}: カテゴリ変数には 2 つ以上の水準が必要です。`);
    }
    if (spec.type === 'numeric' && (spec.min ?? 0) >= (spec.max ?? 0)) {
      invalid.push(`${spec.name}: 数値範囲は min < max にしてください。`);
    }
  }
  if (!target.name.trim()) invalid.push('目的変数 Y の名前を入力してください。');

  const previous = new Map(project.features.map((spec) => [spec.id, spec]));
  const currentIds = new Set(project.features.map((spec) => spec.id));
  const added = features.filter((spec) => !previous.has(spec.id));
  const removed = project.features.filter((spec) => !ids.has(spec.id));
  const renamed = features
    .filter((spec) => previous.has(spec.id) && previous.get(spec.id)!.name !== spec.name)
    .map((spec) => ({ id: spec.id, from: previous.get(spec.id)!.name, to: spec.name }));
  const retyped = features
    .filter((spec) => {
      const before = previous.get(spec.id);
      if (!before) return false;
      return (
        before.type !== spec.type ||
        (before.min ?? null) !== (spec.min ?? null) ||
        (before.max ?? null) !== (spec.max ?? null) ||
        before.categories.join('|') !== spec.categories.join('|')
      );
    })
    .map((spec) => ({ id: spec.id, name: spec.name }));

  const droppedRowIds: string[] = [];
  const keptRows: DataRow[] = [];
  for (const row of project.rows) {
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
    else droppedRowIds.push(row.id);
  }

  // A removed variable cannot have been part of a row that keeps it, so a
  // removal alone never drops a row — it rebinds the row to the new schema.
  void currentIds;
  return {
    added,
    removed,
    renamed,
    retyped,
    droppedRowIds,
    droppedCount: droppedRowIds.length,
    totalRows: project.rows.length,
    keptRows,
    invalid,
  };
}

export function commitSchemaChange(
  project: MlProject,
  features: FeatureSpec[],
  target: TargetSpec,
  impact: SchemaImpact,
): MlProject {
  return {
    ...project,
    features,
    target,
    rows: impact.keptRows,
    updatedAt: nowIso(),
  };
}

export function makeSchemaRevision(
  project: MlProject,
  revisions: SchemaRevision[],
  note: string,
  droppedRows: number,
): SchemaRevision {
  return {
    id: newId('srev'),
    projectId: project.id,
    rev: nextRevisionNumber(revisions),
    at: nowIso(),
    note,
    features: JSON.parse(JSON.stringify(project.features)) as FeatureSpec[],
    target: { ...project.target },
    rowCount: project.rows.length,
    droppedRows,
  };
}

export function makeDatasetRevision(
  projectId: string,
  revisions: DatasetRevision[],
  input: Omit<DatasetRevision, 'id' | 'projectId' | 'rev' | 'at'>,
): DatasetRevision {
  return {
    id: newId('drev'),
    projectId,
    rev: nextRevisionNumber(revisions),
    at: nowIso(),
    ...input,
  };
}

export function capRevisions<T>(revisions: T[], limit: number): T[] {
  return revisions.slice(0, limit);
}

/** Per-row validation used by the dataset editor before a change is written. */
export function validateRowValues(
  features: FeatureSpec[],
  target: TargetSpec,
  values: Record<string, string | number> | undefined,
  y: unknown,
): { ok: boolean; errors: string[]; values: Record<string, string | number>; y: number } {
  const errors: string[] = [];
  const normalized: Record<string, string | number> = {};
  for (const spec of features) {
    const coerced = coerceFeatureValue(spec, values?.[spec.id]);
    if (coerced === null) {
      errors.push(`${spec.name}: 値が型・範囲に合いません。`);
      continue;
    }
    normalized[spec.id] = coerced;
  }
  const numeric = typeof y === 'number' ? y : Number(String(y ?? '').replace(/[,\s]/g, ''));
  if (!Number.isFinite(numeric)) errors.push(`${target.name}: 数値を入力してください。`);
  return { ok: errors.length === 0, errors, values: normalized, y: numeric };
}

export function datasetStats(project: MlProject): {
  total: number;
  bySource: Record<string, number>;
  batches: number;
  latestAt: string | null;
} {
  const bySource: Record<string, number> = {};
  let latestAt: string | null = null;
  for (const row of project.rows) {
    bySource[row.source] = (bySource[row.source] ?? 0) + 1;
    if (!latestAt || row.at > latestAt) latestAt = row.at;
  }
  const batches = project.rows.reduce((max, row) => Math.max(max, row.batch), 0);
  return { total: project.rows.length, bySource, batches, latestAt };
}
