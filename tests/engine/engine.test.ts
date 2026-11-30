import { describe, expect, it } from 'vitest';
import {
  compareScenarios,
  evaluateModel,
  modelStats,
  nextItemCode,
  roundTo,
} from '../../src/engine/cost/engine';
import { createBlankModel } from '../../src/engine/cost/model';
import { createHardwareSample, createSaasSample } from '../../src/engine/cost/samples';
import type { CostLineItem, CostModel, Scenario } from '../../src/engine/cost/types';

function build(items: Array<Partial<CostLineItem> & { code: string }>, scenarios?: Scenario[]): CostModel {
  const base = createBlankModel('テスト');
  return {
    ...base,
    items: items.map((entry, index) => ({
      id: `i${index}`,
      name: entry.code,
      categoryId: base.categories[0].id,
      unit: '式',
      quantity: 1,
      unitCost: 0,
      ...entry,
    })),
    constants: [{ key: 'RATE', label: 'rate', value: 100 }],
    scenarios: scenarios ?? [{ id: 'base', name: 'Base', kind: 'base', overrides: [] }],
    economics: { outputUnits: 10, outputUnitName: '件', targetUnitPrice: 100, targetMarginRate: 0.5 },
  };
}

describe('evaluateModel — sample SaaS', () => {
  const model = createSaasSample();
  const evaluation = evaluateModel(model);

  it('evaluates every row and totals them exactly', () => {
    expect(evaluation.items).toHaveLength(18);
    expect(evaluation.grandTotal).toBe(22073684);
    const sum = evaluation.items.reduce((total, item) => total + item.amount, 0);
    expect(roundTo(sum)).toBe(evaluation.grandTotal);
  });

  it('computes category subtotals that add up to the grand total', () => {
    const categorySum = evaluation.categories.reduce((total, category) => total + category.subtotal, 0);
    expect(roundTo(categorySum)).toBe(evaluation.grandTotal);
    const cloud = evaluation.categories.find((category) => category.categoryId === 'cat-saas-cloud');
    expect(cloud?.subtotal).toBe(4297440);
    expect(evaluation.items.filter((item) => item.categoryId === 'cat-saas-cloud')).toHaveLength(4);
  });

  it('evaluates formula rows through their dependencies', () => {
    expect(evaluation.byId['itm-saas-gpu'].unitCost).toBe(357.2);
    expect(evaluation.byId['itm-saas-gpu'].amount).toBe(2571840);
    expect(evaluation.byId['itm-saas-alloc'].unitCost).toBe(915200);
    expect(evaluation.byId['itm-saas-sre'].unitCost).toBe(95000);
    expect(evaluation.byId['itm-saas-edge'].unitCost).toBe(10556);
    for (const item of evaluation.items.filter((entry) => entry.usesFormula)) {
      expect(item.error).toBeUndefined();
    }
  });

  it('computes the commercial frame', () => {
    expect(evaluation.margin.revenue).toBe(26400000);
    expect(evaluation.costPerOutput).toBe(roundTo(22073684 / 120));
    expect(evaluation.margin.targetUnitCost).toBe(143000);
    expect(evaluation.margin.targetTotalCost).toBe(17160000);
    expect(evaluation.margin.costVariance).toBe(4913684);
    expect(evaluation.margin.onTarget).toBe(false);
    expect(evaluation.margin.marginRate).toBeCloseTo((26400000 - 22073684) / 26400000, 6);
  });

  it('shares are relative to the grand total', () => {
    expect(roundTo(evaluation.items.reduce((sum, item) => sum + item.share, 0))).toBe(1);
    const largest = [...evaluation.items].sort((a, b) => b.amount - a.amount)[0];
    expect(largest.code).toBe('ENG_LABOR');
  });

  it('finishes quickly on an 18-row model', () => {
    expect(evaluation.elapsedMs).toBeLessThan(250);
  });
});

describe('evaluateModel — sample hardware', () => {
  const model = createHardwareSample();
  const evaluation = evaluateModel(model);

  it('totals 59,030,880 and sits inside its target', () => {
    expect(evaluation.grandTotal).toBe(59030880);
    expect(evaluation.costPerOutput).toBe(24596.2);
    expect(evaluation.margin.targetTotalCost).toBe(60480000);
    expect(evaluation.margin.onTarget).toBe(true);
    expect(evaluation.margin.costVariance).toBe(-1449120);
  });

  it('resolves amount and rate members', () => {
    expect(evaluation.byId['itm-hw-reject'].unitCost).toBe(8750);
    expect(evaluation.byId['itm-hw-dept'].unitCost).toBe(3245880);
    expect(evaluation.byId['itm-hw-dep'].unitCost).toBe(1600000);
  });
});

describe('evaluateModel — mechanics', () => {
  it('propagates a changed quantity into dependent formulas', () => {
    const model = build([
      { code: 'LABOR', quantity: 10, unitCost: 100 },
      { code: 'TAX', formula: '= LABOR * 0.1' },
    ]);
    const before = evaluateModel(model);
    expect(before.byId.i1.amount).toBe(100);

    const increased: CostModel = {
      ...model,
      items: model.items.map((item) => (item.id === 'i0' ? { ...item, quantity: 20 } : item)),
    };
    expect(evaluateModel(increased).byId.i1.amount).toBe(200);
  });

  it('lets a scenario override a formula rate', () => {
    const model = createSaasSample();
    const optimistic = evaluateModel(model, 'scn-saas-optimistic');
    expect(optimistic.byId['itm-saas-gpu'].unitCost).toBe(318);
    expect(optimistic.byId['itm-saas-gpu'].overridden).toBe(true);
    expect(optimistic.byId['itm-saas-gpu'].formula).toContain('GPU_HOUR_USD');
    expect(optimistic.byId['itm-saas-gpu'].amount).toBe(7200 * 318);
  });

  it('applies scenario constant overrides to every formula that reads them', () => {
    const model = createSaasSample();
    const conservative = evaluateModel(model, 'scn-saas-conservative');
    expect(conservative.byId['itm-saas-gpu'].unitCost).toBe(394.8);
    expect(conservative.byId['itm-saas-sre'].unitCost).toBe(102917);
    expect(conservative.byId['itm-saas-compute'].quantity).toBe(310000);
    expect(conservative.byId['itm-saas-sec'].quantity).toBe(16);
  });

  it('uses the base scenario when the requested one is unknown', () => {
    const evaluation = evaluateModel(createSaasSample(), 'does-not-exist');
    expect(evaluation.scenarioId).toBe('scn-saas-base');
  });

  it('reports a cycle without throwing and keeps the rest of the sheet', () => {
    const model = build([
      { code: 'A', formula: '= B + 1' },
      { code: 'B', formula: '= A + 1' },
      { code: 'SAFE', quantity: 2, unitCost: 50 },
    ]);
    const evaluation = evaluateModel(model);
    expect(evaluation.issues.some((issue) => issue.code === 'cycle')).toBe(true);
    expect(evaluation.byId.i0.error).toContain('循環');
    expect(evaluation.byId.i2.amount).toBe(100);
  });

  it('flags unknown references and dependency failures', () => {
    const model = build([{ code: 'A', formula: '= GHOST * 2' }, { code: 'B', formula: '= A + 1' }]);
    const evaluation = evaluateModel(model);
    expect(evaluation.issues.some((issue) => issue.code === 'unknown_reference')).toBe(true);
    expect(evaluation.issues.some((issue) => issue.code === 'dependency_error')).toBe(true);
    expect(evaluation.byId.i0.amount).toBe(0);
    expect(evaluation.byId.i0.error).toBeTruthy();
  });

  it('flags division by zero', () => {
    const evaluation = evaluateModel(build([{ code: 'A', formula: '= 10 / 0' }]));
    expect(evaluation.issues.some((issue) => issue.code === 'formula_eval')).toBe(true);
    expect(evaluation.byId.i0.amount).toBe(0);
  });

  it('warns about duplicate codes and negative quantities', () => {
    const evaluation = evaluateModel(
      build([
        { code: 'X', quantity: 1, unitCost: 5 },
        { code: 'X', quantity: -2, unitCost: 5 },
      ]),
    );
    expect(evaluation.issues.some((issue) => issue.code === 'duplicate_code')).toBe(true);
    expect(evaluation.issues.some((issue) => issue.code === 'negative_quantity')).toBe(true);
  });

  it('handles an empty model without dividing by zero', () => {
    const evaluation = evaluateModel(build([]));
    expect(evaluation.grandTotal).toBe(0);
    expect(evaluation.costPerOutput).toBe(0);
    expect(evaluation.margin.marginRate).toBeCloseTo(1, 6);
  });
});

describe('compareScenarios', () => {
  it('returns one row per scenario with the base as a zero reference', () => {
    const rows = compareScenarios(createSaasSample());
    expect(rows).toHaveLength(3);
    const base = rows.find((row) => row.kind === 'base')!;
    expect(base.deltaTotal).toBe(0);
    expect(base.deltaRate).toBe(0);
    const optimistic = rows.find((row) => row.kind === 'optimistic')!;
    expect(optimistic.grandTotal).toBeLessThan(base.grandTotal);
    expect(optimistic.deltaTotal).toBeLessThan(0);
    const conservative = rows.find((row) => row.kind === 'conservative')!;
    expect(conservative.grandTotal).toBeGreaterThan(base.grandTotal);
    expect(conservative.changedItems).toBeGreaterThan(0);
  });

  it('orders hardware scenarios sensibly', () => {
    const rows = compareScenarios(createHardwareSample());
    const byKind = Object.fromEntries(rows.map((row) => [row.kind, row]));
    expect(byKind.optimistic.grandTotal).toBeLessThan(byKind.base.grandTotal);
    expect(byKind.conservative.grandTotal).toBeGreaterThan(byKind.base.grandTotal);
    expect(byKind.conservative.marginRate).toBeLessThan(byKind.base.marginRate);
  });
});

describe('helpers', () => {
  it('generates a unique item code', () => {
    const model = createBlankModel();
    expect(nextItemCode(model, 'MATERIAL_A')).toBe('MATERIAL_A_2');
    expect(nextItemCode(model, 'FRESH')).toBe('FRESH');
    expect(nextItemCode(model, 'fresh code!')).toBe('FRESH_CODE_');
  });

  it('summarises a model', () => {
    const model = createSaasSample();
    const stats = modelStats(model, evaluateModel(model));
    expect(stats.itemCount).toBe(18);
    expect(stats.formulaCount).toBe(5);
    expect(stats.errorCount).toBe(0);
    expect(stats.maxDepth).toBe(1);
  });
});
