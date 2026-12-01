/**
 * Fixtures for the display-consistency tests (UAT P3 F-01, F-02, F-05).
 *
 * A training run with two deliberately different scores for the "same"
 * champion: the operational model is the previous round's fit re-scored on the
 * current holdout (retained), while `results` holds this round's retrained
 * candidates. Real engine runs are used elsewhere; these fixtures pin the
 * display contract without spending a minute fitting seven models.
 */

import { metricsFor } from '../../src/engine/ml/metrics';
import type {
  AlgorithmId,
  AlgorithmResult,
  CvSummary,
  Family,
  Metrics,
  TrainingRun,
} from '../../src/engine/ml/types';

const FAMILY: Record<AlgorithmId, Family> = {
  linear: 'linear',
  ridge: 'linear',
  lasso: 'linear',
  tree: 'tree',
  forest: 'ensemble',
  boosting: 'ensemble',
  knn: 'instance',
};

const LABEL: Record<AlgorithmId, string> = {
  linear: '線形回帰 (OLS)',
  ridge: 'リッジ回帰 (L2)',
  lasso: 'ラッソ回帰 (L1)',
  tree: '決定木 (CART)',
  forest: 'ランダムフォレスト',
  boosting: '勾配ブースティング',
  knn: 'k 近傍法 (KNN)',
};

export function makeResult(id: AlgorithmId, test: Metrics, fitMs = 40): AlgorithmResult {
  const cv: CvSummary = {
    folds: [0, 1, 2, 3, 4].map((fold) => ({
      fold,
      trainCount: 80,
      n: 20,
      rmse: test.rmse,
      mae: test.mae,
      r2: test.r2,
    })),
    meanRmse: test.rmse,
    stdRmse: Math.max(0.1, test.rmse * 0.02),
    meanMae: test.mae,
    meanR2: test.r2,
    stdR2: 0.01,
  };
  return {
    id,
    label: LABEL[id],
    family: FAMILY[id],
    status: 'ok',
    encoding: 'onehot',
    params: {},
    test,
    cv,
    fitMs,
    importance: [
      { label: 'volume_cm3', weight: 0.55 },
      { label: 'machining_hours', weight: 0.3 },
      { label: 'part_type', weight: 0.15 },
    ],
    coefficients: [],
    testPredictions: [],
  };
}

export interface RunFixtureOptions {
  /** `actual − predicted` for every holdout row. */
  residuals: number[];
  /** Metrics of the model in service, re-scored on this holdout. */
  operationalTest?: Metrics;
  /** True when the previous champion was kept instead of this round's best. */
  retained?: boolean;
  /** This round's best candidate score. */
  candidateRmse?: number;
  candidateR2?: number;
}

export function makeRun(options: RunFixtureOptions): TrainingRun {
  const { residuals, retained = true, candidateRmse = 2442, candidateR2 = 0.971 } = options;
  const count = residuals.length;
  const actual = residuals.map((_, index) => 8000 + index * 150);
  const predictions = actual.map((value, index) => value - residuals[index]);
  const operationalTest = options.operationalTest ?? metricsFor(actual, predictions);
  const indices = actual.map((_, index) => index);

  const candidate = makeResult('boosting', {
    n: count,
    mae: candidateRmse * 0.72,
    rmse: candidateRmse,
    r2: candidateR2,
  });
  const forest = makeResult('forest', { n: count, mae: candidateRmse * 0.95, rmse: candidateRmse * 1.3, r2: 0.94 });
  const linear = makeResult('linear', { n: count, mae: candidateRmse * 1.2, rmse: candidateRmse * 1.6, r2: 0.88 }, 8);

  return {
    id: 'run_fixture',
    at: '2026-12-01T01:33:00.000Z',
    round: 2,
    rows: count * 15,
    featureCount: 6,
    encodedWidth: 24,
    split: {
      seed: 20261130,
      folds: 5,
      holdout: 0.2,
      trainIndices: indices.map((index) => index + count),
      testIndices: indices,
    },
    results: [candidate, forest, linear],
    championId: 'boosting',
    operational: {
      algorithmId: 'boosting',
      label: LABEL.boosting,
      predictions,
      test: operationalTest,
      cvRmse: 3310,
      retained,
    },
    familyChampions: { ensemble: 'boosting', tree: 'forest', linear: 'linear' },
    actual,
    elapsedMs: 1562,
    warnings: [],
    champions: {},
  };
}
