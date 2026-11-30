/**
 * Random Forest: bagging over CART trees.
 *
 * Each tree sees a bootstrap sample of the training rows and, at every split,
 * only a random subset of features. Averaging many decorrelated trees is what
 * lets the forest capture interactions a single tree would overfit.
 */

import { mulberry32, randomInt, type Rng } from '../prng';
import type { Regressor } from '../types';
import { fitTree } from './tree';

export interface ForestOptions {
  trees: number;
  maxDepth: number;
  minSamplesSplit: number;
  minSamplesLeaf: number;
  /** Share of features considered per split. */
  featureShare: number;
  seed: number;
}

export interface ForestFit extends Regressor {
  importance: number[];
}

export function fitForest(X: number[][], y: number[], options: Partial<ForestOptions> = {}): ForestFit {
  const n = X.length;
  const width = X[0]?.length ?? 0;
  const trees = options.trees ?? 40;
  const featureShare = options.featureShare ?? 1 / 3;
  const rng: Rng = mulberry32(options.seed ?? 20261130);
  const maxFeatures = Math.max(1, Math.min(width, Math.round(width * featureShare)));
  const fitTrees: Array<Regressor> = [];
  const importance = new Array<number>(width).fill(0);

  for (let tree = 0; tree < trees; tree += 1) {
    const sample = new Array<number>(n);
    for (let index = 0; index < n; index += 1) sample[index] = randomInt(rng, n);
    const sampleX = sample.map((index) => X[index]);
    const sampleY = sample.map((index) => y[index]);
    const fitted = fitTree(sampleX, sampleY, {
      maxDepth: options.maxDepth ?? 9,
      minSamplesSplit: options.minSamplesSplit ?? 10,
      minSamplesLeaf: options.minSamplesLeaf ?? 3,
      maxFeatures,
      rng,
    });
    fitTrees.push(fitted);
    for (let feature = 0; feature < width; feature += 1) importance[feature] += fitted.importance[feature];
  }

  return {
    importance,
    predict(rows: number[][]): number[] {
      const totals = new Array<number>(rows.length).fill(0);
      for (const tree of fitTrees) {
        const values = tree.predict(rows);
        for (let index = 0; index < rows.length; index += 1) totals[index] += values[index];
      }
      return totals.map((total) => total / Math.max(1, fitTrees.length));
    },
  };
}
