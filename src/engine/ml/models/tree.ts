/**
 * CART regression tree.
 *
 * Splits are chosen by the exact variance reduction (parent SSE − left SSE −
 * right SSE) over sorted candidate thresholds. Candidate thresholds are thinned
 * to at most 64 quantiles per node: on a few hundred rows that is both fast and
 * a faithful CART split search, not a guessed cut.
 */

import { randomInt, type Rng } from '../prng';
import type { Regressor } from '../types';

export interface TreeOptions {
  maxDepth: number;
  minSamplesSplit: number;
  minSamplesLeaf: number;
  /** Number of features considered per split; 0 = all. */
  maxFeatures: number;
  rng: Rng;
}

interface TreeNode {
  value: number;
  feature: number;
  threshold: number;
  left: TreeNode | null;
  right: TreeNode | null;
}

export interface TreeFit extends Regressor {
  /** Variance reduction contributed by each column. */
  importance: number[];
  leaves: number;
}

interface Candidate {
  feature: number;
  threshold: number;
  gain: number;
  left: number[];
  right: number[];
}

function leaf(value: number): TreeNode {
  return { value, feature: -1, threshold: 0, left: null, right: null };
}

function squaredSum(values: number[]): number {
  let sum = 0;
  for (const value of values) sum += value * value;
  return sum;
}

function build(
  X: number[][],
  y: number[],
  indices: number[],
  depth: number,
  options: TreeOptions,
  importance: number[],
  counter: { leaves: number },
): TreeNode {
  let total = 0;
  for (const index of indices) total += y[index];
  const meanValue = total / indices.length;
  if (depth >= options.maxDepth || indices.length < options.minSamplesSplit) {
    counter.leaves += 1;
    return leaf(meanValue);
  }

  const width = X[0]?.length ?? 0;
  const featureOrder: number[] = [];
  for (let feature = 0; feature < width; feature += 1) featureOrder.push(feature);
  if (options.maxFeatures > 0 && options.maxFeatures < width) {
    // Partial Fisher–Yates: the first `maxFeatures` entries are the sample.
    for (let slot = 0; slot < options.maxFeatures; slot += 1) {
      const swap = slot + randomInt(options.rng, width - slot);
      const tmp = featureOrder[slot];
      featureOrder[slot] = featureOrder[swap];
      featureOrder[swap] = tmp;
    }
    featureOrder.length = options.maxFeatures;
  }

  const parentSse = squaredSum(indices.map((index) => y[index])) - (total * total) / indices.length;
  let best: Candidate | null = null;

  for (const feature of featureOrder) {
    const pairs = indices
      .map((index) => ({ value: X[index][feature], y: y[index], index }))
      .sort((a, b) => a.value - b.value);
    const count = pairs.length;
    let sumLeft = 0;
    let sqLeft = 0;
    let sumAll = 0;
    let sqAll = 0;
    for (const pair of pairs) {
      sumAll += pair.y;
      sqAll += pair.y * pair.y;
    }
    let sumRight = sumAll;
    let sqRight = sqAll;
    const step = Math.max(1, Math.floor(count / 64));
    for (let position = 0; position < count - 1; position += 1) {
      // Accumulate every row: a skipped candidate still belongs to the prefix.
      sumLeft += pairs[position].y;
      sqLeft += pairs[position].y * pairs[position].y;
      sumRight -= pairs[position].y;
      sqRight -= pairs[position].y * pairs[position].y;
      if (position % step !== 0) continue;
      const leftCount = position + 1;
      const rightCount = count - leftCount;
      if (leftCount < options.minSamplesLeaf || rightCount < options.minSamplesLeaf) continue;
      if (pairs[position].value === pairs[position + 1].value) continue;
      const sseLeft = sqLeft - (sumLeft * sumLeft) / leftCount;
      const sseRight = sqRight - (sumRight * sumRight) / rightCount;
      const gain = parentSse - sseLeft - sseRight;
      if (gain > (best?.gain ?? 0) + 1e-12) {
        const threshold = (pairs[position].value + pairs[position + 1].value) / 2;
        const left: number[] = [];
        const right: number[] = [];
        for (const pair of pairs) {
          if (pair.value <= threshold) left.push(pair.index);
          else right.push(pair.index);
        }
        best = { feature, threshold, gain, left, right };
      }
    }
  }

  if (!best || best.left.length < options.minSamplesLeaf || best.right.length < options.minSamplesLeaf) {
    counter.leaves += 1;
    return leaf(meanValue);
  }
  importance[best.feature] += best.gain;

  const node: TreeNode = {
    value: meanValue,
    feature: best.feature,
    threshold: best.threshold,
    left: null,
    right: null,
  };
  node.left = build(X, y, best.left, depth + 1, options, importance, counter);
  node.right = build(X, y, best.right, depth + 1, options, importance, counter);
  return node;
}

function predictNode(node: TreeNode, row: number[]): number {
  let current = node;
  while (current.feature >= 0) {
    current = row[current.feature] <= current.threshold ? current.left! : current.right!;
  }
  return current.value;
}

export function fitTree(X: number[][], y: number[], options: Partial<TreeOptions> = {}): TreeFit {
  const resolved: TreeOptions = {
    maxDepth: options.maxDepth ?? 7,
    minSamplesSplit: options.minSamplesSplit ?? 8,
    minSamplesLeaf: options.minSamplesLeaf ?? 3,
    maxFeatures: options.maxFeatures ?? 0,
    rng: options.rng ?? Math.random,
  };
  const width = X[0]?.length ?? 0;
  const importance = new Array<number>(width).fill(0);
  const counter = { leaves: 0 };
  const indices = X.map((_, index) => index);
  const root = build(X, y, indices, 0, resolved, importance, counter);
  return {
    importance,
    leaves: counter.leaves,
    predict(rows: number[][]): number[] {
      return rows.map((row) => predictNode(root, row));
    },
  };
}
