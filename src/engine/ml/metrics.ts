/**
 * Regression metrics. Nothing here estimates or smooths: every number is the
 * direct definition over the arrays the models actually produced, so a metric
 * that looks good is a model that predicted well on the rows it was scored on.
 */

import type { CvSummary, FoldMetrics, Metrics } from './types';

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Sample standard deviation (n−1); 0 for fewer than two values. */
export function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const average = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

export function mae(actual: number[], predicted: number[]): number {
  if (actual.length === 0) return Number.NaN;
  let sum = 0;
  for (let index = 0; index < actual.length; index += 1) sum += Math.abs(actual[index] - predicted[index]);
  return sum / actual.length;
}

export function rmse(actual: number[], predicted: number[]): number {
  if (actual.length === 0) return Number.NaN;
  let sum = 0;
  for (let index = 0; index < actual.length; index += 1) sum += (actual[index] - predicted[index]) ** 2;
  return Math.sqrt(sum / actual.length);
}

export function r2(actual: number[], predicted: number[]): number {
  if (actual.length === 0) return Number.NaN;
  const average = mean(actual);
  let ssRes = 0;
  let ssTot = 0;
  for (let index = 0; index < actual.length; index += 1) {
    ssRes += (actual[index] - predicted[index]) ** 2;
    ssTot += (actual[index] - average) ** 2;
  }
  if (ssTot === 0) return ssRes === 0 ? 1 : 0;
  return 1 - ssRes / ssTot;
}

export function metricsFor(actual: number[], predicted: number[]): Metrics {
  return {
    n: actual.length,
    mae: mae(actual, predicted),
    rmse: rmse(actual, predicted),
    r2: r2(actual, predicted),
  };
}

/** Aggregate per-fold scores into the mean ± std the leaderboard shows. */
export function summarizeCv(folds: FoldMetrics[]): CvSummary {
  const usable = folds.filter((fold) => Number.isFinite(fold.rmse));
  return {
    folds,
    meanRmse: mean(usable.map((fold) => fold.rmse)),
    stdRmse: stdDev(usable.map((fold) => fold.rmse)),
    meanMae: mean(usable.map((fold) => fold.mae)),
    meanR2: mean(usable.map((fold) => fold.r2)),
    stdR2: stdDev(usable.map((fold) => fold.r2)),
  };
}

export function isFiniteMetrics(metrics: Metrics): boolean {
  return Number.isFinite(metrics.mae) && Number.isFinite(metrics.rmse) && Number.isFinite(metrics.r2);
}
