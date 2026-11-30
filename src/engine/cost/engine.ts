/**
 * WO-02 — model evaluation and the scenario engine.
 *
 * `evaluateModel` is the single place where numbers are produced. The sheet, the
 * builder, the comparison drawer and the exports all call it, so what the screen
 * shows and what the file contains cannot drift apart.
 */

import { FormulaError, evaluateAst, parseFormula } from './evaluator';
import { analyzeDependencies } from './dag';
import type {
  CategoryEvaluation,
  CostCategory,
  CostLineItem,
  CostModel,
  Currency,
  EvaluationIssue,
  EvaluationResult,
  ItemEvaluation,
  ModelEvaluation,
  Scenario,
  ScenarioComparisonRow,
  ScenarioOverride,
} from './types';

export const ROUND_DIGITS = 6;

export function roundTo(value: number, digits = ROUND_DIGITS): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

export function resolveScenario(model: CostModel, scenarioId?: string): Scenario {
  if (scenarioId) {
    const found = model.scenarios.find((scenario) => scenario.id === scenarioId);
    if (found) return found;
  }
  const base = model.scenarios.find((scenario) => scenario.kind === 'base');
  if (base) return base;
  if (model.scenarios.length > 0) return model.scenarios[0];
  return { id: 'base', name: 'Base', kind: 'base', overrides: [] };
}

interface ItemOverrides {
  quantity?: number;
  unitCost?: number;
}

function buildOverrideMaps(model: CostModel, scenario: Scenario): {
  items: Map<string, ItemOverrides>;
  constants: Map<string, number>;
  unknown: ScenarioOverride[];
} {
  const itemByCode = new Map<string, string>();
  for (const item of model.items) {
    const key = normalizeCode(item.code);
    if (key && !itemByCode.has(key)) itemByCode.set(key, item.id);
  }
  const items = new Map<string, ItemOverrides>();
  const constants = new Map<string, number>();
  const unknown: ScenarioOverride[] = [];

  for (const override of scenario.overrides) {
    if (override.target === 'constant') {
      if (!model.constants.some((constant) => constant.key.toUpperCase() === override.targetId.toUpperCase())) {
        unknown.push(override);
        continue;
      }
      constants.set(override.targetId.toUpperCase(), override.value);
      continue;
    }
    const itemId = model.items.some((item) => item.id === override.targetId)
      ? override.targetId
      : itemByCode.get(normalizeCode(override.targetId));
    if (!itemId) {
      unknown.push(override);
      continue;
    }
    const bucket = items.get(itemId) ?? {};
    if (override.field === 'quantity') bucket.quantity = override.value;
    if (override.field === 'unitCost') bucket.unitCost = override.value;
    items.set(itemId, bucket);
  }

  return { items, constants, unknown };
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function evaluateModel(model: CostModel, scenarioId?: string): ModelEvaluation {
  const started = now();
  const scenario = resolveScenario(model, scenarioId);
  const graph = analyzeDependencies(model);
  const issues: EvaluationIssue[] = [];
  const overrides = buildOverrideMaps(model, scenario);

  for (const override of overrides.unknown) {
    issues.push({
      severity: 'warn',
      code: 'unknown_reference',
      message: `シナリオ「${scenario.name}」の上書き先が見つかりません: ${override.targetId}`,
      column: 'model',
    });
  }

  const itemById = new Map(model.items.map((item) => [item.id, item]));
  const categoryById = new Map(model.categories.map((category) => [category.id, category]));
  const itemByCode = new Map<string, CostLineItem>();
  const codeSeen = new Map<string, string[]>();
  for (const item of model.items) {
    const key = normalizeCode(item.code);
    if (!key) continue;
    if (!itemByCode.has(key)) itemByCode.set(key, item);
    const bucket = codeSeen.get(key) ?? [];
    bucket.push(item.id);
    codeSeen.set(key, bucket);
  }
  for (const [code, ids] of codeSeen) {
    if (ids.length > 1) {
      issues.push({
        severity: 'warn',
        code: 'duplicate_code',
        message: `コード ${code} が ${ids.length} 件で重複しています。数式は最初の行を参照します。`,
        itemId: ids[1],
        column: 'code',
      });
    }
  }

  for (const name of graph.missing) {
    issues.push({
      severity: 'error',
      code: 'unknown_reference',
      message: `参照が見つかりません: ${name}`,
      column: 'formula',
    });
  }

  const cycleCodes = graph.cycle ?? [];
  const cycleIds = new Set(
    cycleCodes
      .map((code) => itemByCode.get(normalizeCode(code))?.id)
      .filter((id): id is string => Boolean(id)),
  );
  if (cycleCodes.length > 0) {
    issues.push({
      severity: 'error',
      code: 'cycle',
      message: `循環参照: ${cycleCodes.join(' → ')}`,
      column: 'formula',
      itemId: itemByCode.get(normalizeCode(cycleCodes[0]))?.id,
      itemCode: cycleCodes[0],
    });
  }

  const computed = new Map<string, ItemEvaluation>();
  const constantsResolved = new Map<string, number>();
  for (const constant of model.constants) {
    const override = overrides.constants.get(constant.key.toUpperCase());
    constantsResolved.set(constant.key.toUpperCase(), override ?? constant.value);
  }

  const resolver = (name: string, member?: 'amount' | 'rate' | 'qty'): number | undefined => {
    const key = normalizeCode(name);
    const constantValue = constantsResolved.get(key);
    if (constantValue !== undefined && member === undefined) return constantValue;

    const target = itemByCode.get(key);
    if (!target) return undefined;
    const evaluation = computed.get(target.id);
    if (!evaluation) {
      throw new FormulaError('unknown_reference', `参照先がまだ計算できません: ${target.code}`, {
        reference: target.code,
      });
    }
    if (member === 'qty') return evaluation.quantity;
    if (member === 'rate') return evaluation.unitCost;
    return evaluation.amount;
  };

  const evaluationFor = (item: CostLineItem): ItemEvaluation => {
    const cached = computed.get(item.id);
    if (cached) return cached;

    const itemOverride = overrides.items.get(item.id) ?? {};
    const quantity = itemOverride.quantity ?? item.quantity;
    const usesFormula = Boolean(item.formula && item.formula.replace(/^=/, '').trim());
    const hasRateOverride = itemOverride.unitCost !== undefined;
    const overridden = hasRateOverride || itemOverride.quantity !== undefined;
    let unitCost: number;
    let error: string | undefined;

    if (cycleIds.has(item.id)) {
      // The aggregate issue above already names the whole path; the row only
      // carries the message so the banner is not repeated per member.
      unitCost = 0;
      error = '循環参照の中にあります。数式を見直してください。';
    } else if (hasRateOverride) {
      // A scenario wins over the formula: that is the point of asking "what if
      // this rate changed?". The sheet marks the row so the override is visible.
      unitCost = itemOverride.unitCost as number;
    } else if (usesFormula) {
      try {
        const ast = parseFormula(item.formula ?? '');
        unitCost = evaluateAst(ast, { resolve: resolver });
      } catch (caught) {
        const formulaError = caught instanceof FormulaError ? caught : new FormulaError('syntax', String(caught));
        unitCost = 0;
        error = formulaError.message;
        const referenced = formulaError.reference ? itemByCode.get(normalizeCode(formulaError.reference)) : undefined;
        const isDependency = formulaError.code === 'unknown_reference' && Boolean(referenced);
        issues.push({
          severity: 'error',
          code: isDependency
            ? 'dependency_error'
            : formulaError.code === 'unknown_reference'
              ? 'unknown_reference'
              : formulaError.code === 'syntax' || formulaError.code === 'arity' || formulaError.code === 'unknown_function'
                ? 'formula_syntax'
                : 'formula_eval',
          message: `${item.code}: ${formulaError.message}`,
          itemId: item.id,
          itemCode: item.code,
          column: 'formula',
        });
      }
    } else {
      unitCost = item.unitCost;
    }

    if (!Number.isFinite(unitCost)) {
      unitCost = 0;
      error = error ?? '単価が数値ではありません。';
      issues.push({
        severity: 'error',
        code: 'formula_eval',
        message: `${item.code}: 単価が数値ではありません。`,
        itemId: item.id,
        itemCode: item.code,
        column: 'unitCost',
      });
    }

    if (quantity < 0) {
      issues.push({
        severity: 'warn',
        code: 'negative_quantity',
        message: `${item.code}: 数量が負の値です（${quantity}）。`,
        itemId: item.id,
        itemCode: item.code,
        column: 'quantity',
      });
    }

    if (!categoryById.has(item.categoryId)) {
      issues.push({
        severity: 'warn',
        code: 'unknown_category',
        message: `${item.code}: カテゴリが見つかりません（${item.categoryId}）。`,
        itemId: item.id,
        itemCode: item.code,
        column: 'model',
      });
    }

    if (!error) {
      const brokenDeps = (graph.byId[item.id]?.dependencies ?? []).filter((depId) => computed.get(depId)?.error);
      if (brokenDeps.length > 0) {
        const names = brokenDeps.map((depId) => itemById.get(depId)?.code ?? depId).join(', ');
        issues.push({
          severity: 'warn',
          code: 'dependency_error',
          message: `${item.code}: 参照先にエラーがあります（${names}）。この行は 0 として計算されています。`,
          itemId: item.id,
          itemCode: item.code,
          column: 'formula',
        });
      }
    }

    const roundedRate = roundTo(unitCost);
    const amount = roundTo(quantity * roundedRate);
    const evaluation: ItemEvaluation = {
      itemId: item.id,
      code: item.code,
      name: item.name,
      categoryId: item.categoryId,
      unit: item.unit,
      quantity,
      unitCost: roundedRate,
      amount,
      ...(usesFormula ? { formula: item.formula } : {}),
      usesFormula,
      overridden,
      share: 0,
      depth: graph.byId[item.id]?.depth ?? 0,
      ...(error ? { error } : {}),
    };
    computed.set(item.id, evaluation);
    return evaluation;
  };

  // Topological order first, then any item that could not be ordered (a cycle or
  // something reading one) so every item is still evaluated exactly once.
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of [...graph.order, ...model.items.map((item) => item.id)]) {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  const items: ItemEvaluation[] = [];
  for (const id of orderedIds) {
    const item = itemById.get(id);
    if (item) items.push(evaluationFor(item));
  }

  const grandTotal = roundTo(items.reduce((sum, item) => sum + item.amount, 0));
  for (const item of items) {
    item.share = grandTotal !== 0 ? item.amount / grandTotal : 0;
  }

  const categories: CategoryEvaluation[] = model.categories.map((category) => {
    const members = items.filter((item) => item.categoryId === category.id);
    const subtotal = roundTo(members.reduce((sum, item) => sum + item.amount, 0));
    return {
      categoryId: category.id,
      name: category.name,
      color: category.color,
      subtotal,
      share: grandTotal !== 0 ? subtotal / grandTotal : 0,
      itemCount: members.length,
    };
  });

  const outputUnits = model.economics.outputUnits > 0 ? model.economics.outputUnits : 0;
  const revenue = roundTo(model.economics.targetUnitPrice * outputUnits);
  const targetUnitCost = roundTo(model.economics.targetUnitPrice * (1 - model.economics.targetMarginRate));
  const targetTotalCost = roundTo(targetUnitCost * outputUnits);
  const costVariance = roundTo(grandTotal - targetTotalCost);
  const costPerOutput = outputUnits > 0 ? roundTo(grandTotal / outputUnits) : 0;
  const grossProfit = roundTo(revenue - grandTotal);

  const byId: Record<string, ItemEvaluation> = {};
  for (const item of items) byId[item.itemId] = item;
  const depth: Record<string, number> = {};
  for (const node of graph.nodes) depth[node.id] = node.depth;

  return {
    modelId: model.id,
    modelName: model.name,
    currency: model.currency,
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    items,
    order: items.map((item) => item.itemId),
    byId,
    categories,
    grandTotal,
    costPerOutput,
    outputUnits,
    outputUnitName: model.economics.outputUnitName,
    margin: {
      revenue,
      grossProfit,
      marginRate: revenue !== 0 ? grossProfit / revenue : 0,
      targetMarginRate: model.economics.targetMarginRate,
      targetUnitCost,
      targetTotalCost,
      costVariance,
      costVarianceRate: targetTotalCost !== 0 ? costVariance / targetTotalCost : 0,
      onTarget: grandTotal <= targetTotalCost,
    },
    issues,
    elapsedMs: Math.max(0, now() - started),
    depth,
  };
}

/** Evaluate a parsed AST while keeping the resolver's error semantics. */
export function runEvaluation(model: CostModel, scenarioId?: string): EvaluationResult {
  const evaluation = evaluateModel(model, scenarioId);
  return {
    ok: !evaluation.issues.some((issue) => issue.severity === 'error'),
    evaluation,
    issues: evaluation.issues,
  };
}

/**
 * 3-scenario (and any custom scenario) comparison matrix. The base scenario is
 * always the reference row, so deltas stay meaningful when scenarios are renamed.
 */
export function compareScenarios(
  model: CostModel,
  scenarioIds?: string[],
): ScenarioComparisonRow[] {
  const selected = scenarioIds
    ? model.scenarios.filter((scenario) => scenarioIds.includes(scenario.id))
    : model.scenarios;
  const baseId = resolveScenario(model).id;
  const base = evaluateModel(model, baseId);

  return selected.map((scenario) => {
    const evaluation = scenario.id === baseId ? base : evaluateModel(model, scenario.id);
    const changedItems = evaluation.items.filter((item) => {
      const reference = base.byId[item.itemId];
      return !reference || reference.amount !== item.amount || reference.unitCost !== item.unitCost;
    }).length;
    return {
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      kind: scenario.kind,
      grandTotal: evaluation.grandTotal,
      costPerOutput: evaluation.costPerOutput,
      marginRate: evaluation.margin.marginRate,
      deltaTotal: roundTo(evaluation.grandTotal - base.grandTotal),
      deltaRate: base.grandTotal !== 0 ? (evaluation.grandTotal - base.grandTotal) / base.grandTotal : 0,
      deltaCostPerOutput: roundTo(evaluation.costPerOutput - base.costPerOutput),
      onTarget: evaluation.margin.onTarget,
      changedItems,
    };
  });
}

/** Category totals for one scenario, used by the comparison drawer. */
export function categoryTotals(model: CostModel, scenarioId?: string): Array<{ categoryId: string; name: string; subtotal: number }> {
  return evaluateModel(model, scenarioId).categories.map((category) => ({
    categoryId: category.categoryId,
    name: category.name,
    subtotal: category.subtotal,
  }));
}

export function categoriesInOrder(model: CostModel): CostCategory[] {
  return model.categories;
}

export interface ModelStats {
  itemCount: number;
  categoryCount: number;
  formulaCount: number;
  constantCount: number;
  scenarioCount: number;
  errorCount: number;
  warnCount: number;
  maxDepth: number;
}

export function modelStats(model: CostModel, evaluation: ModelEvaluation): ModelStats {
  return {
    itemCount: model.items.length,
    categoryCount: model.categories.length,
    formulaCount: model.items.filter((item) => item.formula && item.formula.replace(/^=/, '').trim()).length,
    constantCount: model.constants.length,
    scenarioCount: model.scenarios.length,
    errorCount: evaluation.issues.filter((issue) => issue.severity === 'error').length,
    warnCount: evaluation.issues.filter((issue) => issue.severity === 'warn').length,
    maxDepth: Math.max(0, ...Object.values(evaluation.depth)),
  };
}

export function issuesForItem(issues: EvaluationIssue[], itemId: string): EvaluationIssue[] {
  return issues.filter((issue) => issue.itemId === itemId);
}

/** Currency metadata shared with formatting and exports. */
export const CURRENCY_SYMBOL: Record<Currency, string> = { JPY: '¥', USD: '$', EUR: '€' };

/** `\u00a0` keeps a currency amount on one line on narrow screens. */
export function currencyUnit(currency: Currency): string {
  return currency === 'JPY' ? '円' : currency;
}

/** Generate a code that is not yet used in the model. */
export function nextItemCode(model: CostModel, base = 'NEW_ITEM'): string {
  const used = new Set(model.items.map((item) => normalizeCode(item.code)));
  const root = normalizeCode(base).replace(/[^A-Z0-9_]/g, '_') || 'ITEM';
  if (!used.has(root)) return root;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${root}_${index}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${root}_${Date.now().toString(36).toUpperCase()}`;
}
