import { describe, expect, it } from 'vitest';
import { fitEncoder } from '../../src/engine/ml/preprocess';
import { foldPartitions, splitIndices } from '../../src/engine/ml/split';
import type { FeatureSpec } from '../../src/engine/ml/types';

const features: FeatureSpec[] = [
  { id: 'a', name: 'a', type: 'numeric', unit: '', min: 0, max: 10, categories: [] },
  { id: 'b', name: 'b', type: 'categorical', unit: '', categories: ['x', 'y', 'z'] },
];

const trainRows = [
  { values: { a: 1, b: 'x' } },
  { values: { a: 3, b: 'y' } },
  { values: { a: 2, b: 'y' } },
];

describe('feature encoder', () => {
  it('standardises with the mean and sd of the rows it was fitted on', () => {
    const encoder = fitEncoder(features, trainRows, 'onehot');
    const numeric = encoder.stats.find((stat) => stat.featureId === 'a');
    expect(numeric?.mean).toBeCloseTo(2, 10);
    expect(numeric?.sd).toBeCloseTo(1, 10);
    expect(encoder.labels).toEqual(['a', 'b=y', 'b=z']);
    expect(encoder.transform([{ values: { a: 2, b: 'x' } }])[0]).toEqual([0, 0, 0]);
  });

  it('encodes an unseen validation row with the training statistics, not its own', () => {
    const encoder = fitEncoder(features, trainRows, 'onehot');
    const [row] = encoder.transform([{ values: { a: 400, b: 'z' } }]);
    expect(row[0]).toBeCloseTo((400 - 2) / 1, 10);
    expect(row[1]).toBe(0);
    expect(row[2]).toBe(1);
    // The extreme validation row must not move the fitted statistics.
    expect(encoder.stats[0].mean).toBeCloseTo(2, 10);
  });

  it('drops the first category as the reference level', () => {
    const encoder = fitEncoder(features, trainRows, 'onehot');
    expect(encoder.transform([{ values: { a: 2, b: 'y' } }])[0]).toEqual([0, 1, 0]);
    expect(encoder.transform([{ values: { a: 2, b: 'z' } }])[0]).toEqual([0, 0, 1]);
  });

  it('offers an ordinal encoding for models that split on codes', () => {
    const encoder = fitEncoder(features, trainRows, 'ordinal');
    expect(encoder.labels).toEqual(['a', 'b (ordinal)']);
    expect(encoder.transform([{ values: { a: 2, b: 'z' } }])[0]).toEqual([0, 2]);
  });

  it('is deterministic: refitting on the same rows yields the same statistics', () => {
    const first = fitEncoder(features, trainRows, 'onehot');
    const second = fitEncoder(features, trainRows, 'onehot');
    expect(first.stats).toEqual(second.stats);
    expect(first.transform(trainRows)).toEqual(second.transform(trainRows));
  });
});

describe('deterministic splitting', () => {
  const rows = 200;

  it('produces the same split for the same seed', () => {
    const a = splitIndices(rows, { seed: 42, holdout: 0.2, folds: 5 });
    const b = splitIndices(rows, { seed: 42, holdout: 0.2, folds: 5 });
    expect(a.testIndices).toEqual(b.testIndices);
    expect(a.trainIndices).toEqual(b.trainIndices);
  });

  it('produces a different split for a different seed', () => {
    const a = splitIndices(rows, { seed: 42, holdout: 0.2, folds: 5 });
    const b = splitIndices(rows, { seed: 43, holdout: 0.2, folds: 5 });
    expect(a.testIndices).not.toEqual(b.testIndices);
  });

  it('keeps train and holdout disjoint and complete', () => {
    const split = splitIndices(rows, { seed: 7, holdout: 0.2, folds: 5 });
    const union = new Set([...split.trainIndices, ...split.testIndices]);
    expect(union.size).toBe(rows);
    expect(split.testIndices).toHaveLength(40);
    expect(split.trainIndices.filter((index) => split.testIndices.includes(index))).toHaveLength(0);
  });

  it('deals training rows into exactly k folds without losing a row', () => {
    const split = splitIndices(rows, { seed: 7, holdout: 0.2, folds: 5 });
    const folds = foldPartitions(split.trainIndices, 5, 7);
    expect(folds).toHaveLength(5);
    const flattened = folds.flat().sort((a, b) => a - b);
    expect(flattened).toEqual([...split.trainIndices].sort((a, b) => a - b));
  });

  it('shrinks the fold count instead of producing an empty fold', () => {
    const split = splitIndices(20, { seed: 3, holdout: 0.2, folds: 10 });
    expect(split.folds).toBeLessThanOrEqual(Math.floor(split.trainIndices.length / 2));
    expect(split.testIndices.length).toBeGreaterThan(0);
    expect(split.trainIndices.length).toBeGreaterThan(0);
  });
});
