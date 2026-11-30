/**
 * Deterministic split planning.
 *
 * One shuffle decides the holdout, and a second (derived) shuffle decides the
 * fold assignment, so every algorithm in a benchmark sees *exactly* the same
 * rows in the same order. The seed travels with the run, which is what makes a
 * leaderboard comparison meaningful and a rerun reproducible.
 */

import { mulberry32, shuffled } from './prng';
import type { TrainingSplit } from './types';

export interface SplitOptions {
  seed: number;
  /** Share reserved for the holdout, e.g. 0.2. */
  holdout: number;
  folds: number;
}

export const MIN_ROWS_FOR_TRAINING = 12;

export function splitIndices(count: number, options: SplitOptions): TrainingSplit {
  const folds = Math.max(2, Math.floor(options.folds));
  const shuffleSeed = (options.seed ^ 0x9e3779b9) >>> 0;
  const order = shuffled(
    Array.from({ length: count }, (_, index) => index),
    mulberry32(shuffleSeed),
  );

  let testCount = Math.max(3, Math.round(count * Math.min(0.5, Math.max(0.1, options.holdout))));
  testCount = Math.min(testCount, count - folds * 2);
  if (testCount < 1) testCount = 1;
  const testIndices = order.slice(0, testCount).sort((a, b) => a - b);
  const trainIndices = order.slice(testCount).sort((a, b) => a - b);

  return {
    seed: options.seed,
    folds: Math.min(folds, Math.max(2, Math.floor(trainIndices.length / 2))),
    holdout: options.holdout,
    trainIndices,
    testIndices,
  };
}

/** Partition the training indices into k contiguous folds (deterministic). */
export function foldPartitions(trainIndices: number[], folds: number, seed: number): number[][] {
  const order = shuffled(trainIndices, mulberry32((seed ^ 0x85ebca6b) >>> 0));
  const count = Math.max(2, Math.min(folds, order.length));
  const buckets: number[][] = Array.from({ length: count }, () => []);
  order.forEach((index, position) => {
    buckets[position % count].push(index);
  });
  return buckets;
}
