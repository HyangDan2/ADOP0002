/**
 * ADOP0002 — 白花館（Shirobanakan）domain model.
 *
 * One `CostModel` is a self-contained, serialisable document: categories, line
 * items, named constants, scenarios and the commercial frame (output volume,
 * target price, target margin). Everything the engine needs travels in this
 * object, so a model can be exported, imported, snapshotted and compared without
 * any server-side state.
 */

export type Currency = 'JPY' | 'USD' | 'EUR';

export type CategoryKind =
  | 'labor'
  | 'cloud'
  | 'hardware'
  | 'license'
  | 'logistics'
  | 'material'
  | 'overhead'
  | 'other';

export interface CostCategory {
  id: string;
  /** Japanese display name, e.g. クラウド. */
  name: string;
  /** English secondary label, e.g. Cloud Infrastructure. */
  nameEn: string;
  kind: CategoryKind;
  /** Hex colour, used by the sheet, the dependency graph and the export. */
  color: string;
  note?: string;
}

export interface CostLineItem {
  id: string;
  /** Formula identifier, e.g. CLOUD_COMPUTE. Unique per model (by value). */
  code: string;
  name: string;
  nameEn?: string;
  categoryId: string;
  /** 時間 / 台 / 月 / 件 … */
  unit: string;
  /** 数量. Always a plain number; only the unit cost may carry a formula. */
  quantity: number;
  /** 単価. Used when `formula` is absent; the formula wins otherwise. */
  unitCost: number;
  /** `= SUM(...)` — a pure expression that computes the unit cost. */
  formula?: string;
  /** Links this line to a benchmark entry in the sample unit catalog. */
  benchmarkId?: string;
  notes?: string;
}

export interface ModelConstant {
  /** Identifier used inside formulas, e.g. HEADCOUNT. */
  key: string;
  label: string;
  value: number;
  unit?: string;
  note?: string;
}

export interface ModelEconomics {
  /** Output volume the total cost is divided by, e.g. 120 tenants. */
  outputUnits: number;
  /** Unit name for that volume, e.g. テナント. */
  outputUnitName: string;
  /** Target selling price per output unit. */
  targetUnitPrice: number;
  /** Target gross margin rate (0–1). */
  targetMarginRate: number;
}

export type ScenarioKind = 'base' | 'optimistic' | 'conservative' | 'custom';

export interface ScenarioOverride {
  id: string;
  target: 'item' | 'constant';
  /** Item id or constant key. */
  targetId: string;
  field: 'quantity' | 'unitCost' | 'value';
  value: number;
  note?: string;
}

export interface Scenario {
  id: string;
  name: string;
  kind: ScenarioKind;
  note?: string;
  overrides: ScenarioOverride[];
}

export interface CostModel {
  schemaVersion: 1;
  id: string;
  name: string;
  nameEn?: string;
  description?: string;
  currency: Currency;
  categories: CostCategory[];
  items: CostLineItem[];
  constants: ModelConstant[];
  scenarios: Scenario[];
  economics: ModelEconomics;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Formula AST                                                         */
/* ------------------------------------------------------------------ */

export type RefMember = 'amount' | 'rate' | 'qty';

export type BinaryOperator =
  | '+'
  | '-'
  | '*'
  | '/'
  | '^'
  | '>'
  | '<'
  | '>='
  | '<='
  | '=='
  | '!=';

export type FormulaNode =
  | { type: 'number'; value: number }
  | { type: 'reference'; name: string; member?: RefMember }
  | { type: 'unary'; op: '-' | '+'; operand: FormulaNode }
  | { type: 'binary'; op: BinaryOperator; left: FormulaNode; right: FormulaNode }
  | { type: 'call'; name: string; args: FormulaNode[] };

/** Resolves a formula identifier to a number, or `undefined` when unknown. */
export type ReferenceResolver = (name: string, member?: RefMember) => number | undefined;

/** The parsed shape of one formula (the brief calls it the formula AST). */
export type FormulaAST = FormulaNode;

export type FormulaErrorCode =
  | 'syntax'
  | 'unknown_reference'
  | 'unknown_function'
  | 'arity'
  | 'division_by_zero'
  | 'numeric_domain'
  | 'not_finite';

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

export type IssueSeverity = 'error' | 'warn';

export type IssueColumn = 'code' | 'quantity' | 'unitCost' | 'formula' | 'model';

export interface EvaluationIssue {
  severity: IssueSeverity;
  code:
    | 'formula_syntax'
    | 'formula_eval'
    | 'unknown_reference'
    | 'cycle'
    | 'duplicate_code'
    | 'unknown_category'
    | 'negative_quantity'
    | 'dependency_error';
  message: string;
  itemId?: string;
  itemCode?: string;
  column?: IssueColumn;
}

export interface ItemEvaluation {
  itemId: string;
  code: string;
  name: string;
  categoryId: string;
  unit: string;
  quantity: number;
  /** Unit cost after scenario overrides and formula evaluation. */
  unitCost: number;
  amount: number;
  /** Formula text when the unit cost is derived, otherwise undefined. */
  formula?: string;
  usesFormula: boolean;
  /** True when the active scenario overrides this row's quantity or rate. */
  overridden?: boolean;
  /** Share of the grand total, 0–1. */
  share: number;
  /** Topological depth: 0 for items with no formula dependencies. */
  depth: number;
  error?: string;
}

export interface CategoryEvaluation {
  categoryId: string;
  name: string;
  color: string;
  subtotal: number;
  share: number;
  itemCount: number;
}

export interface MarginFrame {
  revenue: number;
  grossProfit: number;
  marginRate: number;
  targetMarginRate: number;
  targetUnitCost: number;
  targetTotalCost: number;
  costVariance: number;
  costVarianceRate: number;
  onTarget: boolean;
}

export interface ModelEvaluation {
  modelId: string;
  modelName: string;
  currency: Currency;
  scenarioId: string;
  scenarioName: string;
  items: ItemEvaluation[];
  /** Item ids in evaluation (topological) order. */
  order: string[];
  byId: Record<string, ItemEvaluation>;
  categories: CategoryEvaluation[];
  grandTotal: number;
  costPerOutput: number;
  outputUnits: number;
  outputUnitName: string;
  margin: MarginFrame;
  issues: EvaluationIssue[];
  elapsedMs: number;
  depth: Record<string, number>;
}

export interface EvaluationResult {
  ok: boolean;
  evaluation: ModelEvaluation;
  issues: EvaluationIssue[];
}

export interface ScenarioComparisonRow {
  scenarioId: string;
  scenarioName: string;
  kind: ScenarioKind;
  grandTotal: number;
  costPerOutput: number;
  marginRate: number;
  deltaTotal: number;
  deltaRate: number;
  deltaCostPerOutput: number;
  onTarget: boolean;
  changedItems: number;
}

/* ------------------------------------------------------------------ */
/* Dependency graph                                                    */
/* ------------------------------------------------------------------ */

export interface DependencyNode {
  id: string;
  code: string;
  name: string;
  categoryId: string;
  usesFormula: boolean;
  /** Ids this item reads. */
  dependencies: string[];
  /** Ids that read this item. */
  dependents: string[];
  depth: number;
}

export interface DependencyEdge {
  /** Id of the item being read. */
  from: string;
  /** Id of the item that reads it. */
  to: string;
}

export interface DependencyGraph {
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  byId: Record<string, DependencyNode>;
  /** Item ids in topological order (formula-free items first). */
  order: string[];
  /** Item ids grouped by topological depth. */
  levels: string[][];
  /** Codes forming a reference cycle, when one exists. */
  cycle?: string[];
  /** Referenced names that match no item code and no constant. */
  missing: string[];
  /** Item ids whose formula could not be parsed. */
  unparsed: string[];
}

/* ------------------------------------------------------------------ */
/* Benchmarks, evolution proposals, audit                              */
/* ------------------------------------------------------------------ */

export interface BenchmarkDatum {
  id: string;
  /** Where the rate comes from, e.g. "社内 2026 上期 実績". */
  source: string;
  label: string;
  categoryKind: CategoryKind;
  unit: string;
  /** Typical rate in `currency`. */
  typical: number;
  min: number;
  max: number;
  currency: Currency;
  region?: string;
  capturedAt: string;
  note?: string;
}

export type EvolutionKind = 'cost-reduction' | 'formula' | 'catalog' | 'structure';

export interface EvolutionProposal {
  id: string;
  kind: EvolutionKind;
  title: string;
  detail: string;
  targetItemId?: string;
  targetCode?: string;
  /** Monthly / per-run impact in the model currency. Negative = saving. */
  estimatedImpact?: number;
  confidence: number;
  origin: 'local-rules' | 'ai';
  evidence: string[];
  proposedFormula?: string;
}

export interface AuditTrailEntry {
  id: string;
  at: string;
  actor: 'user' | 'system' | 'ai';
  action: 'create' | 'edit' | 'import' | 'export' | 'scenario' | 'restore' | 'delete';
  summary: string;
  detail?: string;
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

export interface ModelSummary {
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
  itemCount: number;
  total?: number;
  currency: Currency;
  scenarioCount: number;
}

export interface ModelSnapshot {
  id: string;
  modelId: string;
  label: string;
  at: string;
  grandTotal?: number;
  currency: Currency;
  itemCount: number;
  /** Full document, stored verbatim so a restore is exact. */
  document: CostModel;
}
