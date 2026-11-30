/**
 * WO-05 — model document validation and serialisation.
 *
 * Everything that enters the app from outside (a file, a pasted JSON, a snapshot,
 * a previously stored record) passes through `validateModel`. It is deliberately
 * forgiving about presentation fields and strict about the numbers: a malformed
 * document is rejected with readable reasons instead of producing a sheet full of
 * `NaN`. Invalid *formulas* are kept — the engine reports them per row so the user
 * can repair the formula rather than lose the row.
 */

import type {
  CategoryKind,
  CostCategory,
  CostLineItem,
  CostModel,
  Currency,
  ModelConstant,
  Scenario,
  ScenarioKind,
  ScenarioOverride,
} from '../engine/cost/types';
import { newId, nowIso } from '../engine/cost/model';

export const MODEL_DOC_KIND = 'adop0002.cost-model';
export const MODEL_DOC_VERSION = 1;

export interface ModelDocument {
  kind: typeof MODEL_DOC_KIND;
  version: typeof MODEL_DOC_VERSION;
  exportedAt: string;
  model: CostModel;
}

export interface ModelParseResult {
  ok: boolean;
  model?: CostModel;
  errors: string[];
  warnings: string[];
}

const CURRENCIES: Currency[] = ['JPY', 'USD', 'EUR'];
const CATEGORY_KINDS: CategoryKind[] = [
  'labor',
  'cloud',
  'hardware',
  'license',
  'logistics',
  'material',
  'overhead',
  'other',
];
const SCENARIO_KINDS: ScenarioKind[] = ['base', 'optimistic', 'conservative', 'custom'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function finite(value: unknown, fallback = 0): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function pick<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  return typeof value === 'string' && (allowed as string[]).includes(value) ? (value as T) : fallback;
}

export function serializeModel(model: CostModel, exportedAt = nowIso()): string {
  const document: ModelDocument = {
    kind: MODEL_DOC_KIND,
    version: MODEL_DOC_VERSION,
    exportedAt,
    model,
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/** Accept either a wrapped document or a bare model object. */
export function validateModel(input: unknown): ModelParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isRecord(input)) {
    return { ok: false, errors: ['JSON のルートがオブジェクトではありません。'], warnings };
  }

  const raw = isRecord(input.model) ? (input.model as Record<string, unknown>) : input;
  if (isRecord(input) && 'kind' in input && input.kind !== MODEL_DOC_KIND) {
    warnings.push(`ドキュメント種別 ${String(input.kind)} を原価モデルとして読み込みます。`);
  }

  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) {
    return {
      ok: false,
      errors: [`未対応のスキーマ版です: ${String(raw.schemaVersion)}（対応: 1）。`],
      warnings,
    };
  }

  if (!Array.isArray(raw.categories) || raw.categories.length === 0) {
    return { ok: false, errors: ['categories がありません。最低 1 つのカテゴリが必要です。'], warnings };
  }
  if (!Array.isArray(raw.items)) {
    return { ok: false, errors: ['items が配列ではありません。'], warnings };
  }

  const categoryIds = new Set<string>();
  const categories: CostCategory[] = [];
  for (const [index, entry] of raw.categories.entries()) {
    if (!isRecord(entry)) {
      warnings.push(`categories[${index}] を読み飛ばしました。`);
      continue;
    }
    const id = text(entry.id, '') || newId('cat');
    if (categoryIds.has(id)) {
      warnings.push(`カテゴリ ID が重複しています: ${id} — 読み飛ばしました。`);
      continue;
    }
    categoryIds.add(id);
    categories.push({
      id,
      name: text(entry.name, `カテゴリ ${index + 1}`) || `カテゴリ ${index + 1}`,
      nameEn: text(entry.nameEn, ''),
      kind: pick(entry.kind, CATEGORY_KINDS, 'other'),
      color: /^#[0-9a-fA-F]{3,8}$/.test(text(entry.color, '')) ? text(entry.color) : '#7b8478',
      ...(text(entry.note, '') ? { note: text(entry.note) } : {}),
    });
  }
  if (categories.length === 0) {
    return { ok: false, errors: ['読み込めるカテゴリがありませんでした。'], warnings };
  }

  const itemIds = new Set<string>();
  const items: CostLineItem[] = [];
  for (const [index, entry] of raw.items.entries()) {
    if (!isRecord(entry)) {
      warnings.push(`items[${index}] を読み飛ばしました。`);
      continue;
    }
    let id = text(entry.id, '') || newId('itm');
    if (itemIds.has(id)) {
      id = newId('itm');
      warnings.push(`品目 ID の重複を採番し直しました: ${text(entry.code, String(index))}`);
    }
    itemIds.add(id);
    let categoryId = text(entry.categoryId, '');
    if (!categoryIds.has(categoryId)) {
      warnings.push(
        `品目 ${text(entry.code, String(index))} のカテゴリ ${categoryId || '(空)'} が見つからないため、先頭のカテゴリに移しました。`,
      );
      categoryId = categories[0].id;
    }
    const formula = text(entry.formula, '').trim();
    items.push({
      id,
      code: text(entry.code, '').trim() || `ITEM_${index + 1}`,
      name: text(entry.name, '').trim() || `品目 ${index + 1}`,
      ...(text(entry.nameEn, '') ? { nameEn: text(entry.nameEn) } : {}),
      categoryId,
      unit: text(entry.unit, '式') || '式',
      quantity: finite(entry.quantity, 0),
      unitCost: finite(entry.unitCost, 0),
      ...(formula ? { formula } : {}),
      ...(text(entry.benchmarkId, '') ? { benchmarkId: text(entry.benchmarkId) } : {}),
      ...(text(entry.notes, '') ? { notes: text(entry.notes) } : {}),
    });
  }

  const constants: ModelConstant[] = [];
  const seenKeys = new Set<string>();
  if (raw.constants !== undefined && !Array.isArray(raw.constants)) {
    warnings.push('constants が配列ではないため無視しました。');
  }
  for (const [index, entry] of (Array.isArray(raw.constants) ? raw.constants : []).entries()) {
    if (!isRecord(entry)) continue;
    const key = text(entry.key, '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      warnings.push(`定数 ${key || `[${index}]`} の名前が使えないため読み飛ばしました（英数字と _ のみ）。`);
      continue;
    }
    const upper = key.toUpperCase();
    if (seenKeys.has(upper)) {
      warnings.push(`定数 ${key} が重複しています — 最初の値を使います。`);
      continue;
    }
    seenKeys.add(upper);
    constants.push({
      key,
      label: text(entry.label, key) || key,
      value: finite(entry.value, 0),
      ...(text(entry.unit, '') ? { unit: text(entry.unit) } : {}),
      ...(text(entry.note, '') ? { note: text(entry.note) } : {}),
    });
  }

  const scenarios: Scenario[] = [];
  const seenScenarioIds = new Set<string>();
  for (const [index, entry] of (Array.isArray(raw.scenarios) ? raw.scenarios : []).entries()) {
    if (!isRecord(entry)) continue;
    let id = text(entry.id, '') || newId('scn');
    if (seenScenarioIds.has(id)) id = newId('scn');
    seenScenarioIds.add(id);
    const overrides: ScenarioOverride[] = [];
    for (const [overrideIndex, candidate] of (Array.isArray(entry.overrides) ? entry.overrides : []).entries()) {
      if (!isRecord(candidate)) continue;
      if (!['item', 'constant'].includes(text(candidate.target))) continue;
      if (!['quantity', 'unitCost', 'value'].includes(text(candidate.field))) continue;
      if (!Number.isFinite(Number(candidate.value))) {
        warnings.push(`シナリオ ${text(entry.name, id)} の上書き ${overrideIndex + 1} を読み飛ばしました（値が数値ではありません）。`);
        continue;
      }
      overrides.push({
        id: text(candidate.id, '') || newId('ov'),
        target: text(candidate.target) as 'item' | 'constant',
        targetId: text(candidate.targetId, ''),
        field: text(candidate.field) as 'quantity' | 'unitCost' | 'value',
        value: Number(candidate.value),
        ...(text(candidate.note, '') ? { note: text(candidate.note) } : {}),
      });
    }
    scenarios.push({
      id,
      name: text(entry.name, `シナリオ ${index + 1}`) || `シナリオ ${index + 1}`,
      kind: pick(entry.kind, SCENARIO_KINDS, 'custom'),
      ...(text(entry.note, '') ? { note: text(entry.note) } : {}),
      overrides,
    });
  }
  for (const kind of ['base', 'optimistic', 'conservative'] as const) {
    if (!scenarios.some((scenario) => scenario.kind === kind)) {
      scenarios.push({
        id: newId('scn'),
        name: kind === 'base' ? 'Base' : kind === 'optimistic' ? 'Optimistic' : 'Conservative',
        kind,
        overrides: [],
      });
    }
  }
  // The base scenario must be first so the comparison matrix has a stable anchor.
  scenarios.sort((a, b) => (a.kind === 'base' ? -1 : b.kind === 'base' ? 1 : 0));

  const economicsRaw = isRecord(raw.economics) ? raw.economics : {};
  const outputUnits = finite(economicsRaw.outputUnits, 0);
  const economics = {
    outputUnits: outputUnits > 0 ? outputUnits : 1,
    outputUnitName: text(economicsRaw.outputUnitName, '件') || '件',
    targetUnitPrice: Math.max(0, finite(economicsRaw.targetUnitPrice, 0)),
    targetMarginRate: Math.min(0.95, Math.max(0, finite(economicsRaw.targetMarginRate, 0))),
  };
  if (outputUnits <= 0) warnings.push('アウトプット数量が 0 以下だったため 1 に置き換えました。');

  const model: CostModel = {
    schemaVersion: 1,
    id: text(raw.id, '') || newId('model'),
    name: text(raw.name, '').trim() || '名称未設定の原価モデル',
    ...(text(raw.nameEn, '') ? { nameEn: text(raw.nameEn) } : {}),
    ...(text(raw.description, '') ? { description: text(raw.description) } : {}),
    currency: pick(raw.currency, CURRENCIES, 'JPY'),
    categories,
    items,
    constants,
    scenarios,
    economics,
    createdAt: text(raw.createdAt, '') || nowIso(),
    updatedAt: text(raw.updatedAt, '') || nowIso(),
  };

  return { ok: true, model, errors, warnings };
}

export function parseModelDocument(source: string): ModelParseResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return { ok: false, errors: ['ファイルが空です。'], warnings: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    return {
      ok: false,
      errors: [`JSON を読み取れません: ${error instanceof Error ? error.message : String(error)}`],
      warnings: [],
    };
  }
  return validateModel(parsed);
}
