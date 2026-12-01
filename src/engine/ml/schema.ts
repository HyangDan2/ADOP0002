/**
 * Project + row validation.
 *
 * The schema is user-authored, so every path that reads a project (storage,
 * CSV import, manual entry) goes through here before the engine sees it. A
 * project without a usable numeric target or with duplicate feature keys is
 * rejected with a message a person can act on, rather than failing later inside
 * a matrix routine.
 */

import type { DataRow, FeatureSpec, MlProject, ProjectDomain, RowSource } from './types';

export const FEATURE_ID = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(prefix: string, rng: () => number = Math.random): string {
  const stamp = Date.now().toString(36);
  const noise = Math.floor(rng() * 0xffffffff)
    .toString(36)
    .padStart(7, '0');
  return `${prefix}_${stamp}${noise}`;
}

export function slugId(name: string, taken: Set<string>): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^([0-9])/, 'x_$1')
    .slice(0, 40);
  const seed = base || 'x';
  let candidate = seed;
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${seed}_${suffix}`;
    suffix += 1;
  }
  taken.add(candidate);
  return candidate;
}

export function blankFeature(index: number): FeatureSpec {
  return {
    id: `x${index + 1}`,
    name: `X${index + 1}`,
    type: 'numeric',
    unit: '',
    min: 0,
    max: 100,
    categories: [],
  };
}

export interface ProjectValidation {
  ok: boolean;
  errors: string[];
  project?: MlProject;
}

function finiteOrNull(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

/** Validate and normalise a stored/imported project document. */
export function validateProject(input: unknown): ProjectValidation {
  const errors: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['プロジェクト文書がオブジェクトではありません。'] };
  }
  const record = input as Record<string, unknown>;
  const rawFeatures = Array.isArray(record.features) ? record.features : [];
  if (rawFeatures.length < 1) errors.push('説明変数 X が 1 つもありません。');

  const seen = new Set<string>();
  const features: FeatureSpec[] = [];
  for (const [index, raw] of rawFeatures.entries()) {
    if (!raw || typeof raw !== 'object') {
      errors.push(`X${index + 1}: 定義が読み取れません。`);
      continue;
    }
    const entry = raw as Record<string, unknown>;
    const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
    const name = rawName || `X${index + 1}`;
    let id = typeof entry.id === 'string' && FEATURE_ID.test(entry.id) ? entry.id : slugId(name, seen);
    if (seen.has(id)) {
      id = slugId(name, seen);
    }
    seen.add(id);
    const type = entry.type === 'categorical' ? 'categorical' : 'numeric';
    const unit = typeof entry.unit === 'string' ? entry.unit.trim() : '';
    const categories = Array.isArray(entry.categories)
      ? [...new Set(entry.categories.filter((value): value is string => typeof value === 'string' && value.trim() !== '').map((value) => value.trim()))]
      : [];
    if (type === 'categorical' && categories.length < 2) {
      errors.push(`${name}: カテゴリ変数には 2 つ以上の水準が必要です。`);
    }
    let min = finiteOrNull(entry.min);
    let max = finiteOrNull(entry.max);
    if (type === 'numeric') {
      if (min === null) min = 0;
      if (max === null) max = min + 100;
      if (max <= min) {
        errors.push(`${name}: 数値範囲は min < max にしてください。`);
        max = min + 1;
      }
    }
    features.push({
      id,
      name,
      type,
      unit,
      ...(type === 'numeric' ? { min: min as number, max: max as number } : {}),
      categories,
    });
  }

  const rawTarget = (record.target ?? {}) as Record<string, unknown>;
  const targetName = typeof rawTarget.name === 'string' && rawTarget.name.trim() ? rawTarget.name.trim() : '';
  if (!targetName) errors.push('目的変数 Y の名前を入力してください。');
  const targetUnit = typeof rawTarget.unit === 'string' ? rawTarget.unit.trim() : '';
  const seed = finiteOrNull(record.seed);

  const rows: DataRow[] = [];
  if (Array.isArray(record.rows)) {
    for (const raw of record.rows) {
      const parsed = parseRow(input as MlProject, features, raw, 'sample');
      if (parsed) rows.push(parsed);
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const domain:ProjectDomain = record.domain === 'parts-cost' ? 'parts-cost' : 'custom';
  const project: MlProject = {
    schemaVersion: 1,
    id: typeof record.id === 'string' && record.id ? record.id : newId('prj'),
    name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : '名称未設定のプロジェクト',
    description: typeof record.description === 'string' ? record.description : '',
    domain,
    createdAt: typeof record.createdAt === 'string' ? record.createdAt : nowIso(),
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : nowIso(),
    features,
    target: { name: targetName, unit: targetUnit },
    seed: seed === null ? 20261130 : Math.floor(seed) >>> 0,
    rows,
  };
  return { ok: true, errors: [], project };
}

/** Coerce one measured value to the declared type; null when out of range. */
export function coerceFeatureValue(spec: FeatureSpec, raw: unknown): number | string | null {
  // A missing value is missing, not zero: `Number('')` is 0, which would let an
  // empty cell (or a variable added after the fact) silently pass a 0–N range.
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) return null;
  if (spec.type === 'categorical') {
    const text = typeof raw === 'string' ? raw.trim() : String(raw).trim();
    return spec.categories.includes(text) ? text : null;
  }
  const numeric = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,\s]/g, ''));
  if (!Number.isFinite(numeric)) return null;
  const min = spec.min ?? -Infinity;
  const max = spec.max ?? Infinity;
  if (numeric < min || numeric > max) return null;
  return numeric;
}

/** Parse one row object; returns null when the row cannot be used. */
export function parseRow(
  project: Pick<MlProject, 'target'>,
  features: FeatureSpec[],
  raw: unknown,
  source: RowSource,
): DataRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const rawValues = (record.values ?? record) as Record<string, unknown>;
  const values: Record<string, string | number> = {};
  for (const spec of features) {
    const value = coerceFeatureValue(spec, rawValues[spec.id] ?? rawValues[spec.name]);
    if (value === null) return null;
    values[spec.id] = value;
  }
  const yRaw = record.y ?? rawValues[project.target.name] ?? rawValues.y;
  const y = typeof yRaw === 'number' ? yRaw : Number(String(yRaw ?? '').replace(/[,\s]/g, ''));
  if (!Number.isFinite(y)) return null;
  return {
    id: typeof record.id === 'string' && record.id ? record.id : newId('row'),
    values,
    y,
    source: (['sample', 'virtual', 'manual', 'csv'] as RowSource[]).includes(record.source as RowSource)
      ? (record.source as RowSource)
      : source,
    at: typeof record.at === 'string' ? record.at : nowIso(),
    batch: Number.isFinite(Number(record.batch)) ? Number(record.batch) : 0,
  };
}

export function projectSummary(project: MlProject) {
  return {
    id: project.id,
    name: project.name,
    rows: project.rows.length,
    features: project.features.length,
    updatedAt: project.updatedAt,
    domain: project.domain,
  };
}

/** Midpoint of the numeric range — the default shown in an inference form. */
export function defaultNumeric(spec: FeatureSpec): number {
  const min = spec.min ?? 0;
  const max = spec.max ?? 1;
  return Number(((min + max) / 2).toPrecision(6));
}

export function defaultCategorical(spec: FeatureSpec): string {
  return spec.categories[0] ?? '';
}

/** Split a CSV text into header + records, honouring quoted cells. */
export function parseCsv(text: string): { header: string[]; rows: string[][] } | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n').filter((line) => line.trim() !== '');
  if (lines.length < 2) return null;
  const split = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (quoted) {
        if (char === '"' && line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else if (char === '"') quoted = false;
        else current += char;
      } else if (char === '"') quoted = true;
      else if (char === ',') {
        cells.push(current);
        current = '';
      } else current += char;
    }
    cells.push(current);
    return cells.map((cell) => cell.trim());
  };
  return { header: split(lines[0]), rows: lines.slice(1).map(split) };
}

export interface CsvImportResult {
  rows: DataRow[];
  errors: string[];
}

/** Map CSV columns to X ids/names plus the target column. */
export function rowsFromCsv(project: MlProject, text: string, source: RowSource = 'csv'): CsvImportResult {
  const errors: string[] = [];
  const parsed = parseCsv(text);
  if (!parsed) return { rows: [], errors: ['CSV はヘッダー行 + 1 行以上のデータが必要です。'] };
  const indexOf = (label: string): number =>
    parsed.header.findIndex((cell) => cell.toLowerCase() === label.toLowerCase());
  const columns = new Map<string, number>();
  for (const spec of project.features) {
    const index = indexOf(spec.id) >= 0 ? indexOf(spec.id) : indexOf(spec.name);
    if (index < 0) errors.push(`列「${spec.name}」が見つかりません。`);
    else columns.set(spec.id, index);
  }
  const yColumn = indexOf(project.target.name) >= 0 ? indexOf(project.target.name) : indexOf('y');
  if (yColumn < 0) errors.push(`目的変数「${project.target.name}」の列が見つかりません。`);
  if (errors.length > 0) return { rows: [], errors };

  const rows: DataRow[] = [];
  for (const [rowIndex, cells] of parsed.rows.entries()) {
    const values: Record<string, string | number> = {};
    let usable = true;
    for (const spec of project.features) {
      const value = coerceFeatureValue(spec, cells[columns.get(spec.id) ?? -1]);
      if (value === null) {
        errors.push(`${rowIndex + 2} 行目: ${spec.name} の値「${cells[columns.get(spec.id) ?? -1]}」が宣言された型・範囲に合いません。`);
        usable = false;
        break;
      }
      values[spec.id] = value;
    }
    const y = Number(String(cells[yColumn]).replace(/[,\s]/g, ''));
    if (!Number.isFinite(y)) {
      errors.push(`${rowIndex + 2} 行目: Y の値が数値ではありません。`);
      usable = false;
    }
    if (!usable) continue;
    rows.push({ id: newId('row'), values, y, source, at: nowIso(), batch: 0 });
  }
  return { rows, errors };
}
