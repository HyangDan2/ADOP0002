/**
 * The benchmark: fit every selected algorithm on the same split, score it on the
 * holdout and across identical k-folds, and rank the results.
 *
 * The pipeline is split into `prepare → trainAlgorithm (once per model) →
 * finalize` so a UI can run one algorithm per event-loop turn and paint the
 * progress it reports. `runBenchmark` is the synchronous composition of the three
 * and is what the tests drive.
 *
 * Leakage is prevented structurally: each fit — the holdout fit and every fold
 * fit — calls `fitEncoder` with only the rows that fit may see.
 */

import { metricsFor, summarizeCv } from './metrics';
import { encodingFor, encodedWidth as widthFor, fitEncoder } from './preprocess';
import { mulberry32 } from './prng';
import { foldPartitions, MIN_ROWS_FOR_TRAINING, splitIndices } from './split';
import { fitBoosting } from './models/boosting';
import { fitForest } from './models/forest';
import { fitKnn } from './models/knn';
import { fitLasso, fitLinear, fitRidge } from './models/linear';
import { fitTree } from './models/tree';
import type {
  AlgorithmId,
  AlgorithmResult,
  Family,
  FeatureWeight,
  FittedChampion,
  FoldMetrics,
  MlProject,
  Regressor,
  TrainingRun,
  TrainingSplit,
} from './types';
import { ALGORITHM_META, ALGORITHM_ORDER } from './types';
import { nowIso } from './schema';

export interface BenchmarkOptions {
  seed?: number;
  folds?: number;
  holdout?: number;
  algorithms?: AlgorithmId[];
  round?: number;
  onProgress?: (info: {
    index: number;
    total: number;
    algorithm: AlgorithmId;
    label: string;
    phase: 'fit' | 'cv' | 'done';
  }) => void;
}

export interface PreparedBenchmark {
  seed: number;
  folds: number;
  holdout: number;
  split: TrainingSplit;
  trainRows: MlProject['rows'];
  testRows: MlProject['rows'];
  actual: number[];
  trainY: number[];
  encodedWidth: number;
  startedAt: number;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function prepareBenchmark(project: MlProject, options: BenchmarkOptions = {}): PreparedBenchmark | null {
  if (project.rows.length < MIN_ROWS_FOR_TRAINING) return null;
  const seed = options.seed ?? project.seed;
  const folds = options.folds ?? 5;
  const holdout = options.holdout ?? 0.2;
  const split = splitIndices(project.rows.length, { seed, holdout, folds });
  const trainRows = split.trainIndices.map((index) => project.rows[index]);
  const testRows = split.testIndices.map((index) => project.rows[index]);
  return {
    seed,
    folds,
    holdout,
    split,
    trainRows,
    testRows,
    actual: testRows.map((row) => row.y),
    trainY: trainRows.map((row) => row.y),
    encodedWidth: widthFor(project.features, 'onehot'),
    startedAt: now(),
  };
}

interface BuiltModel {
  model: Regressor;
  importance: number[];
  coefficients?: number[];
  intercept?: number;
  params: Record<string, number | string>;
}

function buildModel(id: AlgorithmId, X: number[][], y: number[], seed: number): BuiltModel {
  switch (id) {
    case 'linear': {
      const fit = fitLinear(X, y);
      return {
        model: fit,
        importance: fit.importance,
        coefficients: fit.coefficients,
        intercept: fit.intercept,
        params: { solver: 'normal-equations' },
      };
    }
    case 'ridge': {
      const fit = fitRidge(X, y, 0.1);
      return {
        model: fit,
        importance: fit.importance,
        coefficients: fit.coefficients,
        intercept: fit.intercept,
        params: { lambda: 0.1, solver: 'normal-equations+L2' },
      };
    }
    case 'lasso': {
      const fit = fitLasso(X, y, 0.01);
      const zeroed = fit.coefficients.filter((value) => Math.abs(value) < 1e-9).length;
      return {
        model: fit,
        importance: fit.importance,
        coefficients: fit.coefficients,
        intercept: fit.intercept,
        params: { alpha: 0.01, zeroed, solver: 'coordinate-descent' },
      };
    }
    case 'tree': {
      const fit = fitTree(X, y, {
        maxDepth: 8,
        minSamplesSplit: 8,
        minSamplesLeaf: 3,
        maxFeatures: 0,
        rng: mulberry32(seed),
      });
      return { model: fit, importance: fit.importance, params: { maxDepth: 8, minSamplesLeaf: 3, leaves: fit.leaves } };
    }
    case 'forest': {
      const fit = fitForest(X, y, {
        trees: 48,
        maxDepth: 12,
        minSamplesSplit: 8,
        minSamplesLeaf: 2,
        featureShare: 0.4,
        seed,
      });
      return {
        model: fit,
        importance: fit.importance,
        params: { trees: 48, maxDepth: 12, featureShare: 0.4 },
      };
    }
    case 'boosting': {
      const fit = fitBoosting(X, y, {
        estimators: 200,
        learningRate: 0.07,
        maxDepth: 4,
        minSamplesLeaf: 3,
        subsample: 0.9,
        seed,
      });
      return {
        model: fit,
        importance: fit.importance,
        params: { estimators: 200, learningRate: 0.07, maxDepth: 4, subsample: 0.9 },
      };
    }
    case 'knn': {
      const fit = fitKnn(X, y, { neighbours: 5, weighted: true });
      return {
        model: fit,
        importance: new Array<number>(X[0]?.length ?? 0).fill(0),
        params: { k: 5, distance: 'euclidean', weighting: 'inverse-distance' },
      };
    }
    default: {
      const exhaustive: never = id;
      throw new Error(`未知のアルゴリズム: ${String(exhaustive)}`);
    }
  }
}

function normalise(weights: number[]): number[] {
  const total = weights.reduce((sum, value) => sum + Math.abs(value), 0);
  if (total <= 0) return weights.map(() => 0);
  return weights.map((value) => Math.abs(value) / total);
}

function weightsToFeatures(labels: string[], weights: number[], signed = false): FeatureWeight[] {
  const normalised = normalise(weights);
  return labels
    .map((label, index) => ({
      label,
      weight: normalised[index],
      ...(signed ? { signed: weights[index] } : {}),
    }))
    .filter((entry) => Number.isFinite(entry.weight))
    .sort((a, b) => b.weight - a.weight);
}

function failedResult(id: AlgorithmId, error: string, fitMs: number): AlgorithmResult {
  const meta = ALGORITHM_META[id];
  return {
    id,
    label: meta.label,
    family: meta.family,
    status: 'failed',
    encoding: encodingFor(id),
    params: {},
    test: { n: 0, mae: Number.NaN, rmse: Number.NaN, r2: Number.NaN },
    cv: summarizeCv([]),
    fitMs,
    importance: [],
    coefficients: [],
    testPredictions: [],
    error,
  };
}

export interface TrainedAlgorithm {
  result: AlgorithmResult;
  champion: FittedChampion | null;
}

/** Fit one algorithm on the prepared split (holdout + k-fold CV). */
export function trainAlgorithm(
  project: MlProject,
  prepared: PreparedBenchmark,
  id: AlgorithmId,
  salt = 0,
  onPhase?: (phase: 'fit' | 'cv') => void,
): TrainedAlgorithm {
  const meta = ALGORITHM_META[id];
  const started = now();
  try {
    const encoding = encodingFor(id);
    const encoder = fitEncoder(project.features, prepared.trainRows, encoding);
    const Xtrain = encoder.transform(prepared.trainRows);
    const Xtest = encoder.transform(prepared.testRows);
    if (Xtrain.length === 0 || (Xtrain[0]?.length ?? 0) === 0) throw new Error('設計行列が空です');
    onPhase?.('fit');
    const seed = (prepared.seed ^ (salt + 1) * 7919) >>> 0;
    const built = buildModel(id, Xtrain, prepared.trainY, seed);
    const predictions = built.model.predict(Xtest);
    const test = metricsFor(prepared.actual, predictions);

    // K-fold CV on the training portion only: the holdout is never touched.
    onPhase?.('cv');
    const buckets = foldPartitions(prepared.split.trainIndices, prepared.split.folds, prepared.seed);
    const foldMetrics: FoldMetrics[] = [];
    buckets.forEach((validationIndices, fold) => {
      const validationSet = new Set(validationIndices);
      const foldTrainIndices = prepared.split.trainIndices.filter((index) => !validationSet.has(index));
      const foldTrainRows = foldTrainIndices.map((index) => project.rows[index]);
      const foldValidationRows = validationIndices.map((index) => project.rows[index]);
      if (foldTrainRows.length < 6 || foldValidationRows.length < 1) return;
      try {
        const foldEncoder = fitEncoder(project.features, foldTrainRows, encoding);
        const foldModel = buildModel(
          id,
          foldEncoder.transform(foldTrainRows),
          foldTrainRows.map((row) => row.y),
          (seed ^ ((fold + 1) * 104729)) >>> 0,
        );
        const foldPredictions = foldModel.model.predict(foldEncoder.transform(foldValidationRows));
        foldMetrics.push({
          fold: fold + 1,
          trainCount: foldTrainRows.length,
          ...metricsFor(
            foldValidationRows.map((row) => row.y),
            foldPredictions,
          ),
        });
      } catch {
        /* a fold that cannot fit is left out of the aggregate, not scored as 0 */
      }
    });

    const result: AlgorithmResult = {
      id,
      label: meta.label,
      family: meta.family,
      status: 'ok',
      encoding,
      params: built.params,
      test,
      cv: summarizeCv(foldMetrics),
      fitMs: now() - started,
      importance: weightsToFeatures(encoder.labels, built.importance),
      coefficients: built.coefficients !== undefined ? weightsToFeatures(encoder.labels, built.coefficients, true) : [],
      testPredictions: predictions,
    };
    return {
      result,
      champion: {
        algorithmId: id,
        label: meta.label,
        encoder,
        model: built.model,
        residualSd: Number.isFinite(test.rmse) ? test.rmse : 0,
        trainedAt: nowIso(),
        rows: prepared.trainRows.length,
      },
    };
  } catch (error) {
    return {
      result: failedResult(id, error instanceof Error ? error.message : String(error), now() - started),
      champion: null,
    };
  }
}

function familyOf(id: AlgorithmId): Family {
  return ALGORITHM_META[id].family;
}

/** Rank the results and assemble the run document. */
export function finalizeRun(
  project: MlProject,
  prepared: PreparedBenchmark | null,
  results: AlgorithmResult[],
  champions: Partial<Record<AlgorithmId, FittedChampion>>,
  options: { round?: number; algorithms?: AlgorithmId[]; startedAt?: number; warnings?: string[] } = {},
): TrainingRun {
  const warnings = [...(options.warnings ?? [])];
  const usable = results.filter((result) => result.status === 'ok' && Number.isFinite(result.test.rmse));
  const ranked = [...usable].sort((a, b) => {
    if (a.test.rmse !== b.test.rmse) return a.test.rmse - b.test.rmse;
    return a.cv.meanRmse - b.cv.meanRmse;
  });
  const champion = ranked[0] ?? null;
  const familyChampions: Partial<Record<Family, AlgorithmId>> = {};
  for (const result of ranked) {
    const family = familyOf(result.id);
    if (!familyChampions[family]) familyChampions[family] = result.id;
  }
  if (usable.length === 0) warnings.push('すべてのアルゴリズムで学習に失敗しました。');
  if (project.rows.length < 40) warnings.push('行数が 40 未満です。評価指標は不安定になります。');
  if (prepared && prepared.split.folds < 5) warnings.push(`データ量のため CV は ${prepared.split.folds} 分割に縮小されました。`);

  const startedAt = options.startedAt ?? prepared?.startedAt ?? now();
  return {
    id: `run_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`,
    at: nowIso(),
    round: options.round ?? 1,
    rows: project.rows.length,
    featureCount: project.features.length,
    encodedWidth: prepared?.encodedWidth ?? 0,
    split: prepared
      ? {
          seed: prepared.seed,
          folds: prepared.folds,
          holdout: prepared.holdout,
          trainIndices: prepared.split.trainIndices,
          testIndices: prepared.split.testIndices,
        }
      : { seed: project.seed, folds: 0, holdout: 0, trainIndices: [], testIndices: [] },
    results,
    championId: champion?.id ?? null,
    operational: champion
      ? {
          algorithmId: champion.id,
          label: champion.label,
          predictions: champion.testPredictions,
          test: champion.test,
          cvRmse: champion.cv.meanRmse,
          retained: false,
        }
      : null,
    familyChampions,
    actual: prepared?.actual ?? [],
    elapsedMs: now() - startedAt,
    warnings,
    champions,
  };
}

export function runBenchmark(project: MlProject, options: BenchmarkOptions = {}): TrainingRun {
  const startedAt = now();
  const algorithms = options.algorithms && options.algorithms.length > 0 ? options.algorithms : ALGORITHM_ORDER;
  const prepared = prepareBenchmark(project, options);
  if (!prepared) {
    return finalizeRun(
      project,
      null,
      algorithms.map((id) => failedResult(id, 'データ不足', 0)),
      {},
      {
        round: options.round,
        startedAt,
        warnings: [`学習には最低 ${MIN_ROWS_FOR_TRAINING} 行が必要です（現在 ${project.rows.length} 行）。`],
      },
    );
  }
  const results: AlgorithmResult[] = [];
  const champions: Partial<Record<AlgorithmId, FittedChampion>> = {};
  algorithms.forEach((id, index) => {
    options.onProgress?.({ index, total: algorithms.length, algorithm: id, label: ALGORITHM_META[id].label, phase: 'fit' });
    const trained = trainAlgorithm(project, prepared, id, index);
    results.push(trained.result);
    if (trained.champion) champions[id] = trained.champion;
    options.onProgress?.({ index, total: algorithms.length, algorithm: id, label: ALGORITHM_META[id].label, phase: 'done' });
  });
  return finalizeRun(project, prepared, results, champions, { round: options.round, startedAt });
}
