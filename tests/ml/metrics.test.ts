import { describe, expect, it } from 'vitest';
import { mae, mean, metricsFor, r2, rmse, stdDev, summarizeCv } from '../../src/engine/ml/metrics';
import type { FoldMetrics } from '../../src/engine/ml/types';

describe('regression metrics', () => {
  const actual = [3, -0.5, 2, 7];
  const predicted = [2.5, 0, 2, 8];

  it('computes MAE from the definition', () => {
    expect(mae(actual, predicted)).toBeCloseTo(0.5, 10);
  });

  it('computes RMSE from the definition', () => {
    expect(rmse(actual, predicted)).toBeCloseTo(Math.sqrt(1.5 / 4), 10);
  });

  it('computes R² against the actual mean', () => {
    // SST = 29.1875, SSE = 1.5 → R² = 1 − 1.5 / 29.1875
    expect(r2(actual, predicted)).toBeCloseTo(1 - 1.5 / 29.1875, 10);
  });

  it('returns 1 for a perfect fit and 0 for a constant-with-error fit', () => {
    expect(r2(actual, actual)).toBe(1);
    expect(r2([1, 1, 1], [1, 1, 1])).toBe(1);
    expect(r2([1, 1, 1], [0, 0, 0])).toBe(0);
  });

  it('reports the holdout size with the metrics', () => {
    const metrics = metricsFor(actual, predicted);
    expect(metrics.n).toBe(4);
    expect(metrics.mae).toBeCloseTo(0.5, 10);
  });

  it('aggregates k-fold scores as mean ± sample standard deviation', () => {
    const folds: FoldMetrics[] = [
      { fold: 1, trainCount: 40, n: 10, mae: 1, rmse: 1, r2: 0.9 },
      { fold: 2, trainCount: 40, n: 10, mae: 2, rmse: 3, r2: 0.7 },
    ];
    const summary = summarizeCv(folds);
    expect(summary.meanRmse).toBeCloseTo(2, 10);
    expect(summary.stdRmse).toBeCloseTo(Math.SQRT2, 10);
    expect(summary.meanMae).toBeCloseTo(1.5, 10);
    expect(summary.meanR2).toBeCloseTo(0.8, 10);
    expect(summary.folds).toHaveLength(2);
  });

  it('computes mean and sample standard deviation', () => {
    expect(mean([2, 4, 6])).toBe(4);
    expect(stdDev([2, 4, 6])).toBeCloseTo(2, 10);
    expect(stdDev([5])).toBe(0);
  });

  it('never reports a finite score for an empty comparison', () => {
    expect(Number.isNaN(rmse([], []))).toBe(true);
    expect(Number.isNaN(mae([], []))).toBe(true);
  });
});
