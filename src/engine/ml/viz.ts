/**
 * Phase 2 — the measurement half of the Visual Research Center (VIS-01 ~ VIS-06).
 *
 * Everything here is computed from the objects the engine already produced: the
 * fitted champion (encoder + model), the rows the model never saw during the fit,
 * and the predictions the run recorded. Nothing is sampled for looks, nothing is
 * hard-coded, and every grid the UI paints is a real prediction for a real point.
 *
 *   permutationImportance  … how much the holdout error grows when a column is
 *                            shuffled (model-agnostic, real re-scoring)
 *   partialDependence      … the average prediction as one column is swept,
 *                            with the per-row spread as an honest band
 *   responseSurface        … a 2-D grid of predictions with the observed support
 *                            and the convex hull, so extrapolation is visible
 *   residualHistogram      … the error distribution behind the residual plot
 *   errorsByCategory       … per-level error ranges for a categorical column
 */

import { mae, mean, metricsFor, rmse, stdDev } from './metrics';
import { mulberry32 } from './prng';
import type {
  DataRow,
  FeatureSpec,
  FeatureType,
  FittedChampion,
  MlProject,
  TrainingRun,
} from './types';

type VizRow = Pick<DataRow, 'values' | 'y'>;

export type VizMetric = 'rmse' | 'mae';

/* ------------------------------- helpers ------------------------------- */

/** Linear-interpolated quantile over an unsorted sample (p in [0, 1]). */
export function quantile(values: number[], p: number): number {
  const usable = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (usable.length === 0) return Number.NaN;
  if (usable.length === 1) return usable[0];
  const position = Math.min(1, Math.max(0, p)) * (usable.length - 1);
  const low = Math.floor(position);
  const high = Math.ceil(position);
  if (low === high) return usable[low];
  const weight = position - low;
  return usable[low] * (1 - weight) + usable[high] * weight;
}

export function quantiles(values: number[], ps: number[]): number[] {
  return ps.map((p) => quantile(values, p));
}

function featureOf(project: MlProject, featureId: string): FeatureSpec | undefined {
  return project.features.find((spec) => spec.id === featureId);
}

function numericValue(row: VizRow, spec: FeatureSpec): number | null {
  const raw = row.values[spec.id];
  const numeric = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[,\s]/g, ''));
  return Number.isFinite(numeric) ? numeric : null;
}

function hashText(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function shuffleWith(values: Array<string | number>, random: () => number): Array<string | number> {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

/** The rows the champion can be re-scored on: this run's holdout, in project order. */
export function holdoutRows(project: MlProject, run: TrainingRun | null): VizRow[] {
  if (!run) return [];
  const indices = run.split.testIndices;
  const rows: VizRow[] = [];
  for (const index of indices) {
    const row = project.rows[index];
    if (row) rows.push({ values: row.values, y: row.y });
  }
  return rows;
}

/** The fitted champion of this session, or null when only a summary was restored. */
export function championOf(run: TrainingRun | null): FittedChampion | null {
  if (!run?.championId) return null;
  return run.champions?.[run.championId] ?? null;
}

/* -------------------------- permutation importance -------------------------- */

export interface PermutationImportanceEntry {
  featureId: string;
  name: string;
  unit: string;
  type: FeatureType;
  /** Baseline error on the re-scored rows. */
  baseline: number;
  /** Mean error after shuffling this column. */
  shuffled: number;
  /** shuffled − baseline (positive = the column carries signal). */
  delta: number;
  /** delta / baseline × 100. */
  deltaPercent: number;
  /** Sample standard deviation of the error across the repeats. */
  sd: number;
  repeats: number;
  /** Share of the total positive delta, for a normalised bar. */
  share: number;
}

export interface PermutationImportanceResult {
  baseline: { rmse: number; mae: number; r2: number; n: number };
  entries: PermutationImportanceEntry[];
  repeats: number;
  seed: number;
  metric: VizMetric;
}

export interface PermutationOptions {
  repeats?: number;
  seed?: number;
  metric?: VizMetric;
}

/**
 * Permutation importance: re-score the champion on rows it never trained on,
 * then shuffle one column at a time and re-score again. The error increase is
 * the column's measured contribution — the model is never refitted and nothing
 * about the schema is assumed.
 */
export function permutationImportance(
  project: MlProject,
  champion: FittedChampion,
  rows: VizRow[],
  options: PermutationOptions = {},
): PermutationImportanceResult | null {
  const usable = rows.filter((row) => Number.isFinite(row.y));
  if (usable.length < 2) return null;
  const repeats = Math.max(1, Math.floor(options.repeats ?? 5));
  const seed = (options.seed ?? project.seed) >>> 0;
  const metric = options.metric ?? 'rmse';

  const actual = usable.map((row) => row.y);
  const score = (predicted: number[]) => (metric === 'mae' ? mae(actual, predicted) : rmse(actual, predicted));

  let basePredictions: number[];
  try {
    basePredictions = champion.model.predict(champion.encoder.transform(usable));
  } catch {
    return null;
  }
  const baseline = score(basePredictions);
  if (!Number.isFinite(baseline)) return null;

  const raw: Array<Omit<PermutationImportanceEntry, 'share'>> = [];
  for (const spec of project.features) {
    const column = usable.map((row) => row.values[spec.id]);
    if (column.every((value) => value === undefined || value === null)) continue;
    const scores: number[] = [];
    for (let repeat = 0; repeat < repeats; repeat += 1) {
      const random = mulberry32((seed ^ hashText(spec.id) ^ ((repeat + 1) * 2654435761)) >>> 0);
      const shuffledColumn = shuffleWith(column, random);
      const mutated = usable.map((row, index) => ({
        values: { ...row.values, [spec.id]: shuffledColumn[index] },
      }));
      try {
        const predicted = champion.model.predict(champion.encoder.transform(mutated));
        const value = score(predicted);
        if (Number.isFinite(value)) scores.push(value);
      } catch {
        /* a repeat that cannot be scored is left out, not counted as zero */
      }
    }
    if (scores.length === 0) continue;
    const average = mean(scores);
    raw.push({
      featureId: spec.id,
      name: spec.name,
      unit: spec.unit,
      type: spec.type,
      baseline,
      shuffled: average,
      delta: average - baseline,
      deltaPercent: baseline === 0 ? 0 : ((average - baseline) / baseline) * 100,
      sd: stdDev(scores),
      repeats: scores.length,
    });
  }

  const positive = raw.reduce((sum, entry) => sum + Math.max(0, entry.delta), 0);
  const entries: PermutationImportanceEntry[] = raw
    .map((entry) => ({ ...entry, share: positive > 0 ? Math.max(0, entry.delta) / positive : 0 }))
    .sort((a, b) => b.delta - a.delta);

  return {
    baseline: metricsFor(actual, basePredictions),
    entries,
    repeats,
    seed,
    metric,
  };
}

/* ----------------------------- partial dependence ---------------------------- */

export interface PdpPoint {
  /** The swept value (numeric grid point, or the level index for categorical). */
  value: number;
  label: string;
  /** Average prediction over the rows with the column set to this value. */
  mean: number;
  /** Per-row prediction spread at this value (honest band, not a CI of the mean). */
  low: number;
  high: number;
  /** Rows whose own value sits in this slice (0 = no data supports this point). */
  support: number;
}

export interface NumericPdp {
  featureId: string;
  name: string;
  unit: string;
  points: PdpPoint[];
  baselineMean: number;
  rows: number;
  lowQuantile: number;
  highQuantile: number;
  observed: { min: number; max: number };
  /** Range the PDP grid spans (observed range; spec range shown for contrast). */
  specRange: { min: number; max: number } | null;
}

export interface CategoricalPdp {
  featureId: string;
  name: string;
  points: PdpPoint[];
  baselineMean: number;
  rows: number;
  lowQuantile: number;
  highQuantile: number;
}

export interface PdpOptions {
  gridSize?: number;
  lowQuantile?: number;
  highQuantile?: number;
}

function bandOf(predictions: number[], lowQuantile: number, highQuantile: number) {
  return {
    mean: mean(predictions),
    low: quantile(predictions, lowQuantile),
    high: quantile(predictions, highQuantile),
  };
}

/** PDP for a numeric column: sweep the value, average the champion's prediction. */
export function numericPartialDependence(
  project: MlProject,
  champion: FittedChampion,
  rows: VizRow[],
  featureId: string,
  options: PdpOptions = {},
): NumericPdp | null {
  const spec = featureOf(project, featureId);
  if (!spec || spec.type !== 'numeric') return null;
  const usable = rows.filter((row) => numericValue(row, spec) !== null && Number.isFinite(row.y));
  if (usable.length < 2) return null;
  const observedValues = usable.map((row) => numericValue(row, spec) as number);
  const min = Math.min(...observedValues);
  const max = Math.max(...observedValues);
  if (!(max > min)) return null;
  const gridSize = Math.max(4, Math.min(48, Math.floor(options.gridSize ?? 24)));
  const lowQuantile = options.lowQuantile ?? 0.1;
  const highQuantile = options.highQuantile ?? 0.9;

  const step = (max - min) / (gridSize - 1);
  const points: PdpPoint[] = [];
  for (let index = 0; index < gridSize; index += 1) {
    const value = index === gridSize - 1 ? max : min + step * index;
    const mutated = usable.map((row) => ({ values: { ...row.values, [spec.id]: value } }));
    let predicted: number[];
    try {
      predicted = champion.model.predict(champion.encoder.transform(mutated));
    } catch {
      return null;
    }
    const band = bandOf(predicted, lowQuantile, highQuantile);
    const half = step / 2;
    const support = observedValues.filter((entry) => Math.abs(entry - value) <= half).length;
    points.push({
      value,
      label: formatValue(value),
      ...band,
      support,
    });
  }

  let baselineMean = mean(points.map((point) => point.mean));
  try {
    baselineMean = mean(champion.model.predict(champion.encoder.transform(usable)));
  } catch {
    /* keep the grid average when the baseline cannot be re-scored */
  }

  return {
    featureId: spec.id,
    name: spec.name,
    unit: spec.unit,
    points,
    baselineMean,
    rows: usable.length,
    lowQuantile,
    highQuantile,
    observed: { min, max },
    specRange:
      spec.min !== undefined && spec.max !== undefined ? { min: spec.min, max: spec.max } : null,
  };
}

/** PDP for a categorical column: set every row to each level, average the prediction. */
export function categoricalPartialDependence(
  project: MlProject,
  champion: FittedChampion,
  rows: VizRow[],
  featureId: string,
  options: PdpOptions = {},
): CategoricalPdp | null {
  const spec = featureOf(project, featureId);
  if (!spec || spec.type !== 'categorical') return null;
  const usable = rows.filter((row) => Number.isFinite(row.y));
  if (usable.length < 2) return null;
  const lowQuantile = options.lowQuantile ?? 0.1;
  const highQuantile = options.highQuantile ?? 0.9;
  const levels = spec.categories.length > 0 ? spec.categories : uniqueLevels(usable, spec);
  const points: PdpPoint[] = [];

  for (const [index, level] of levels.entries()) {
    const mutated = usable.map((row) => ({ values: { ...row.values, [spec.id]: level } }));
    let predicted: number[];
    try {
      predicted = champion.model.predict(champion.encoder.transform(mutated));
    } catch {
      return null;
    }
    const support = usable.filter((row) => String(row.values[spec.id] ?? '') === level).length;
    points.push({ value: index, label: level, ...bandOf(predicted, lowQuantile, highQuantile), support });
  }

  let baselineMean = mean(points.map((point) => point.mean));
  try {
    baselineMean = mean(champion.model.predict(champion.encoder.transform(usable)));
  } catch {
    /* keep the level average */
  }

  return {
    featureId: spec.id,
    name: spec.name,
    points,
    baselineMean,
    rows: usable.length,
    lowQuantile,
    highQuantile,
  };
}

function uniqueLevels(rows: VizRow[], spec: FeatureSpec): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    const value = String(row.values[spec.id] ?? '').trim();
    if (value) seen.add(value);
  }
  return [...seen].sort();
}

function formatValue(value: number): string {
  if (Math.abs(value) >= 1000) return value.toFixed(0);
  if (Math.abs(value) >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

/* ------------------------------ response surface ---------------------------- */

export interface SurfacePoint {
  x: number;
  y: number;
}

/** Andrew's monotone chain; returns the hull in counter-clockwise order. */
export function convexHull(points: SurfacePoint[]): SurfacePoint[] {
  if (points.length < 3) return [...points];
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (origin: SurfacePoint, a: SurfacePoint, b: SurfacePoint) =>
    (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
  const lower: SurfacePoint[] = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper: SurfacePoint[] = [];
  for (const point of [...sorted].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function pointInConvexPolygon(polygon: SurfacePoint[], point: SurfacePoint): boolean {
  if (polygon.length < 3) return false;
  let sign = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const value = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);
    if (Math.abs(value) < 1e-12) continue;
    const next = value > 0 ? 1 : -1;
    if (sign === 0) sign = next;
    else if (sign !== next) return false;
  }
  return true;
}

export interface ResponseSurface {
  xId: string;
  yId: string;
  xName: string;
  yName: string;
  xUnit: string;
  yUnit: string;
  xValues: number[];
  yValues: number[];
  /** z[xi][yi]; NaN where the champion could not predict. */
  z: number[][];
  /** Number of rows observed in each cell. */
  support: number[][];
  /** Inside the observed (x, y) convex hull. */
  inHull: boolean[][];
  /** Outside the observed min/max of either axis. */
  extrapolated: boolean[][];
  observed: { xMin: number; xMax: number; yMin: number; yMax: number };
  hull: SurfacePoint[];
  fixed: Record<string, string | number>;
  hidden: string[];
  zMin: number;
  zMax: number;
  rows: number;
  cellSize: { x: number; y: number };
}

export interface SurfaceOptions {
  gridSize?: number;
  /** Extra limits (spec bounds); the grid is clipped to the observed range by default. */
  useSpecRange?: boolean;
}

/** A 2-D grid of real predictions with the observed support and hull alongside. */
export function responseSurface(
  project: MlProject,
  champion: FittedChampion,
  rows: VizRow[],
  xId: string,
  yId: string,
  fixed: Record<string, string | number> = {},
  options: SurfaceOptions = {},
): ResponseSurface | null {
  const xSpec = featureOf(project, xId);
  const ySpec = featureOf(project, yId);
  if (!xSpec || !ySpec || xSpec.type !== 'numeric' || ySpec.type !== 'numeric' || xId === yId) return null;

  const usable = rows.filter((row) => {
    const x = numericValue(row, xSpec);
    const y = numericValue(row, ySpec);
    return x !== null && y !== null;
  });
  if (usable.length < 4) return null;

  const xs = usable.map((row) => numericValue(row, xSpec) as number);
  const ys = usable.map((row) => numericValue(row, ySpec) as number);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  if (!(xMax > xMin) || !(yMax > yMin)) return null;

  const gridSize = Math.max(4, Math.min(40, Math.floor(options.gridSize ?? 13)));
  const gridRange = (min: number, max: number, spec: FeatureSpec | undefined) => {
    if (!options.useSpecRange || !spec || spec.min === undefined || spec.max === undefined) return { min, max };
    return { min: Math.min(min, spec.min), max: Math.max(max, spec.max) };
  };
  const xRange = gridRange(xMin, xMax, xSpec);
  const yRange = gridRange(yMin, yMax, ySpec);

  const xStep = (xRange.max - xRange.min) / (gridSize - 1);
  const yStep = (yRange.max - yRange.min) / (gridSize - 1);
  const xValues = Array.from({ length: gridSize }, (_, index) =>
    index === gridSize - 1 ? xRange.max : xRange.min + xStep * index,
  );
  const yValues = Array.from({ length: gridSize }, (_, index) =>
    index === gridSize - 1 ? yRange.max : yRange.min + yStep * index,
  );

  // One transform of the whole design: every cell is a row the champion predicts.
  const design: Array<Record<string, string | number>> = [];
  for (const x of xValues) {
    for (const y of yValues) {
      design.push({ ...fixed, [xSpec.id]: roundLike(x, xStep), [ySpec.id]: roundLike(y, yStep) });
    }
  }
  let predictions: number[];
  try {
    predictions = champion.model.predict(champion.encoder.transform(design.map((values) => ({ values }))));
  } catch {
    return null;
  }
  if (predictions.length !== design.length) return null;

  const z: number[][] = xValues.map(() => new Array<number>(yValues.length).fill(Number.NaN));
  const support: number[][] = xValues.map(() => new Array<number>(yValues.length).fill(0));
  const inHull: boolean[][] = xValues.map(() => new Array<boolean>(yValues.length).fill(false));
  const extrapolated: boolean[][] = xValues.map(() => new Array<boolean>(yValues.length).fill(false));

  for (let xi = 0; xi < xValues.length; xi += 1) {
    for (let yi = 0; yi < yValues.length; yi += 1) {
      z[xi][yi] = predictions[xi * yValues.length + yi];
    }
  }

  const hull = convexHull(xs.map((x, index) => ({ x, y: ys[index] })));

  for (let xi = 0; xi < xValues.length; xi += 1) {
    for (let yi = 0; yi < yValues.length; yi += 1) {
      const point = { x: xValues[xi], y: yValues[yi] };
      extrapolated[xi][yi] =
        point.x < xMin - 1e-9 || point.x > xMax + 1e-9 || point.y < yMin - 1e-9 || point.y > yMax + 1e-9;
      inHull[xi][yi] = pointInConvexPolygon(hull, point);
    }
  }

  // Support: bin every row to the nearest cell (edge cells absorb the tails), so
  // the counts add up to the rows actually scored.
  const binOf = (value: number, min: number, step: number, count: number) => {
    const raw = step > 0 ? Math.round((value - min) / step) : 0;
    return Math.min(count - 1, Math.max(0, raw));
  };
  for (let index = 0; index < usable.length; index += 1) {
    const xi = binOf(xs[index], xRange.min, xStep, xValues.length);
    const yi = binOf(ys[index], yRange.min, yStep, yValues.length);
    support[xi][yi] += 1;
  }

  const flat = z.flat().filter((value) => Number.isFinite(value));
  if (flat.length === 0) return null;

  const hidden = project.features
    .filter((spec) => spec.id !== xId && spec.id !== yId)
    .map((spec) => spec.name);

  return {
    xId,
    yId,
    xName: xSpec.name,
    yName: ySpec.name,
    xUnit: xSpec.unit,
    yUnit: ySpec.unit,
    xValues,
    yValues,
    z,
    support,
    inHull,
    extrapolated,
    observed: { xMin, xMax, yMin, yMax },
    hull,
    fixed,
    hidden,
    zMin: Math.min(...flat),
    zMax: Math.max(...flat),
    rows: usable.length,
    cellSize: { x: xStep, y: yStep },
  };
}

function roundLike(value: number, step: number): number {
  const decimals = step >= 10 ? 0 : step >= 1 ? 1 : step >= 0.1 ? 2 : 3;
  return Number(value.toFixed(decimals));
}

/** One prediction for an arbitrary specification, for the what-if simulator. */
export function predictOne(
  champion: FittedChampion,
  values: Record<string, string | number>,
): number | null {
  try {
    const [value] = champion.model.predict(champion.encoder.transform([{ values }]));
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/* ------------------------- residual / category diagnostics ------------------ */

export interface HistogramBin {
  from: number;
  to: number;
  count: number;
}

export function residualHistogram(residuals: number[], binCount = 14): { bins: HistogramBin[]; min: number; max: number; n: number } | null {
  const usable = residuals.filter((value) => Number.isFinite(value));
  if (usable.length < 2) return null;
  const min = Math.min(...usable);
  const max = Math.max(...usable);
  const bins = Math.max(4, Math.min(40, Math.floor(binCount)));
  if (max === min) {
    return { bins: [{ from: min - 0.5, to: max + 0.5, count: usable.length }], min, max, n: usable.length };
  }
  const width = (max - min) / bins;
  const result: HistogramBin[] = Array.from({ length: bins }, (_, index) => ({
    from: min + width * index,
    to: min + width * (index + 1),
    count: 0,
  }));
  for (const value of usable) {
    const slot = Math.min(bins - 1, Math.floor((value - min) / width));
    result[slot].count += 1;
  }
  return { bins: result, min, max, n: usable.length };
}

export interface CategoryErrorStat {
  category: string;
  count: number;
  mae: number;
  rmse: number;
  meanResidual: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  residuals: number[];
}

export interface CategoryErrorResult {
  featureId: string;
  name: string;
  unit: string;
  targetUnit: string;
  stats: CategoryErrorStat[];
  overall: { mae: number; rmse: number };
  n: number;
}

/** Holdout residuals grouped by a categorical column's level. */
export function errorsByCategory(
  project: MlProject,
  run: TrainingRun | null,
  featureId: string,
): CategoryErrorResult | null {
  if (!run?.operational) return null;
  const spec = featureOf(project, featureId);
  if (!spec || spec.type !== 'categorical') return null;
  const predictions = run.operational.predictions;
  if (predictions.length === 0 || predictions.length !== run.actual.length) return null;

  const groups = new Map<string, { residuals: number[]; actual: number[] }>();
  for (const [index, actual] of run.actual.entries()) {
    const rowIndex = run.split.testIndices[index];
    const row = rowIndex !== undefined ? project.rows[rowIndex] : undefined;
    if (!row) continue;
    const level = String(row.values[spec.id] ?? '(未設定)');
    const bucket = groups.get(level) ?? { residuals: [], actual: [] };
    bucket.residuals.push(actual - predictions[index]);
    bucket.actual.push(actual);
    groups.set(level, bucket);
  }
  if (groups.size === 0) return null;

  const allResiduals = [...groups.values()].flatMap((group) => group.residuals);
  const stats: CategoryErrorStat[] = [...groups.entries()]
    .map(([category, group]) => {
      const median = quantile(group.residuals, 0.5);
      return {
        category,
        count: group.residuals.length,
        mae: mean(group.residuals.map((value) => Math.abs(value))),
        rmse: Math.sqrt(mean(group.residuals.map((value) => value * value))),
        meanResidual: mean(group.residuals),
        min: Math.min(...group.residuals),
        q1: quantile(group.residuals, 0.25),
        median,
        q3: quantile(group.residuals, 0.75),
        max: Math.max(...group.residuals),
        residuals: group.residuals,
      };
    })
    .sort((a, b) => b.mae - a.mae);

  return {
    featureId: spec.id,
    name: spec.name,
    unit: spec.unit,
    targetUnit: project.target.unit,
    stats,
    overall: {
      mae: mean(allResiduals.map((value) => Math.abs(value))),
      rmse: Math.sqrt(mean(allResiduals.map((value) => value * value))),
    },
    n: allResiduals.length,
  };
}

/** Flat residual list for the histogram (holdout, operational champion). */
export function operationalResiduals(run: TrainingRun | null): number[] {
  if (!run?.operational) return [];
  const predictions = run.operational.predictions;
  if (predictions.length !== run.actual.length) return [];
  return run.actual.map((actual, index) => actual - predictions[index]);
}
