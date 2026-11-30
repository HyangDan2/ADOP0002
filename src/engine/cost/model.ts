/**
 * Model factories: a blank starting document, duplication with fresh ids, and
 * the small operations the sheet and the catalog need when adding rows.
 */

import type { CostCategory, CostLineItem, CostModel, ModelConstant } from './types';
import { nextItemCode } from './engine';

const CATEGORY_COLORS = ['#2f6b4f', '#3e7fa8', '#8a6bb8', '#a6763f', '#b06a6a', '#7b8478'];

export function newId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function createBlankModel(name = '新しい原価モデル'): CostModel {
  const stamp = nowIso();
  const categories: CostCategory[] = [
    { id: newId('cat'), name: '直接費', nameEn: 'Direct cost', kind: 'material', color: CATEGORY_COLORS[0] },
    { id: newId('cat'), name: '人件費', nameEn: 'People', kind: 'labor', color: CATEGORY_COLORS[1] },
    { id: newId('cat'), name: '間接費', nameEn: 'Overhead', kind: 'overhead', color: CATEGORY_COLORS[2] },
  ];
  const constants: ModelConstant[] = [
    { key: 'OUTPUT_UNITS', label: 'アウトプット数量', value: 1000, unit: '件' },
    { key: 'HOURS_PER_MONTH', label: '月間稼働時間', value: 160, unit: 'h' },
  ];
  const items: CostLineItem[] = [
    {
      id: newId('itm'),
      code: 'MATERIAL_A',
      name: '主要材料',
      categoryId: categories[0].id,
      unit: '個',
      quantity: 1000,
      unitCost: 1200,
      notes: '単価は調達実績から。',
    },
    {
      id: newId('itm'),
      code: 'LABOR_HOURS',
      name: '作業工数',
      categoryId: categories[1].id,
      unit: '時間',
      quantity: 320,
      unitCost: 4200,
    },
    {
      id: newId('itm'),
      code: 'OVERHEAD_ALLOC',
      name: '間接費配賦',
      categoryId: categories[2].id,
      unit: '月',
      quantity: 1,
      unitCost: 180000,
      formula: '= ROUND((MATERIAL_A + LABOR_HOURS) * 0.06, 0)',
      notes: '直接費の 6%。行を消すと参照エラーになるので注意。',
    },
  ];
  return {
    schemaVersion: 1,
    id: newId('model'),
    name,
    nameEn: 'New cost model',
    description: '白紙の原価モデル。カテゴリと行を自由に組み替えてください。',
    currency: 'JPY',
    categories,
    items,
    constants,
    scenarios: [
      { id: newId('scn'), name: 'Base', kind: 'base', overrides: [] },
      { id: newId('scn'), name: 'Optimistic', kind: 'optimistic', note: '', overrides: [] },
      { id: newId('scn'), name: 'Conservative', kind: 'conservative', note: '', overrides: [] },
    ],
    economics: {
      outputUnits: 1000,
      outputUnitName: '件',
      targetUnitPrice: 3200,
      targetMarginRate: 0.3,
    },
    createdAt: stamp,
    updatedAt: stamp,
  };
}

export function duplicateModel(model: CostModel, name?: string): CostModel {
  const stamp = nowIso();
  const idMap = new Map<string, string>();
  const categories = model.categories.map((category) => {
    const id = newId('cat');
    idMap.set(category.id, id);
    return { ...category, id };
  });
  const items = model.items.map((line) => ({
    ...line,
    id: newId('itm'),
    categoryId: idMap.get(line.categoryId) ?? categories[0]?.id ?? line.categoryId,
  }));
  const scenarios = model.scenarios.map((scenario) => ({
    ...scenario,
    id: newId('scn'),
    overrides: scenario.overrides.map((entry) => ({ ...entry, id: newId('ov') })),
  }));
  return {
    ...model,
    id: newId('model'),
    name: name ?? `${model.name} のコピー`,
    categories,
    items,
    scenarios,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

export function createLineItem(model: CostModel, categoryId: string, baseCode = 'NEW_ITEM'): CostLineItem {
  return {
    id: newId('itm'),
    code: nextItemCode(model, baseCode),
    name: '新しい費目',
    categoryId,
    unit: '式',
    quantity: 1,
    unitCost: 0,
  };
}

export function createCategory(index: number): CostCategory {
  return {
    id: newId('cat'),
    name: `カテゴリ ${index + 1}`,
    nameEn: `Category ${index + 1}`,
    kind: 'other',
    color: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
  };
}

/** Move an array element, returning a new array. Out-of-range moves are no-ops. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
