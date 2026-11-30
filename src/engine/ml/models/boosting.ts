/**
 * Gradient Boosting Regressor.
 *
 * Stage-wise additive model: each shallow tree is fitted to the current residual
 * and added with a learning rate. Squared loss (the default for regression)
 * makes the residual the negative gradient, so this is real gradient descent in
 * function space rather than a reweighted linear fit.
 */

import { mulberry32 } from '../prng';
import type { Regressor } from '../types';
import { fitTree } from './tree';

export interface BoostingOptions {
  estimators: number;
  learningRate: number;
  maxDepth: number;
  minSamplesLeaf: number;
  /** Row share drawn for each stage; 1 = no subsampling. */
  subsample: number;
  seed: number;
}

export interface BoostingFit extends Regressor {
  importance: number[];
  initial: number;
}

export function fitBoosting(X: number[][], y: number[], options: Partial<BoostingOptions> = {}): BoostingFit {
  const n = X.length;
  const width = X[0]?.length ?? 0;
  const estimators = options.estimators ?? 120;
  const learningRate = options.learningRate ?? 0.08;
  const subsample = Math.min(1, Math.max(0.2, options.subsample ?? 0.9));
  const rng = mulberry32(options.seed ?? 20261130);
  const initial = n > 0 ? y.reduce((sum, value) => sum + value, 0) / n : 0;
  const predictions = new Array<number>(n).fill(initial);
  const stages: Regressor[] = [];
  const importance = new Array<number>(width).fill(0);

  for (let stage = 0; stage < estimators; stage += 1) {
    const residuals = y.map((value, index) => value - predictions[index]);
    let subsetX = X;
    let subsetResidual = residuals;
    if (subsample < 1) {
      const picks: number[] = [];
      const size = Math.max(8, Math.round(n * subsample));
      for (let index = 0; index < size; index += 1) picks.push(Math.floor(rng() * n));
      subsetX = picks.map((index) => X[index]);
      subsetResidual = picks.map((index) => residuals[index]);
    }
    const tree = fitTree(subsetX, subsetResidual, {
      maxDepth: options.maxDepth ?? 3,
      minSamplesSplit: 10,
      minSamplesLeaf: options.minSamplesLeaf ?? 4,
      maxFeatures: 0,
      rng,
    });
    const delta = tree.predict(X);
    for (let index = 0; index < n; index += 1) predictions[index] += learningRate * delta[index];
    stages.push(tree);
    for (let feature = 0; feature < width; feature += 1) importance[feature] += tree.importance[feature];
  }

  return {
    importance,
    initial,
    predict(rows: number[][]): number[] {
      const totals = new Array<number>(rows.length).fill(initial);
      for (const stage of stages) {
        const values = stage.predict(rows);
        for (let index = 0; index < rows.length; index += 1) totals[index] += learningRate * values[index];
      }
      return totals;
    },
  };
}
