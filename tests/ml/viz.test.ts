/**
 * Phase 2 visualization engine (VIS-01 ~ VIS-06).
 *
 * These tests hold the visual layer to the same standard as the trainer: every
 * number a chart draws must be a real re-scoring of the real model on real rows.
 */

import { describe, expect, it } from 'vitest';
import { createSampleProject, generateMeasuredRows, SAMPLE_FEATURE_IDS } from '../../src/engine/ml/sample';
import { runBenchmark } from '../../src/engine/ml/trainer';
import { retrainProject } from '../../src/engine/ml/retrain';
import { rmse } from '../../src/engine/ml/metrics';
import {
  categoricalPartialDependence,
  championOf,
  convexHull,
  errorsByCategory,
  holdoutRows,
  numericPartialDependence,
  operationalResiduals,
  permutationImportance,
  pointInConvexPolygon,
  predictOne,
  quantile,
  residualHistogram,
  responseSurface,
} from '../../src/engine/ml/viz';
import type { DataRow, MlProject } from '../../src/engine/ml/types';

function sampleWithRows(count = 200, seed = 424242): MlProject {
  const project = createSampleProject(seed);
  const rows = generateMeasuredRows(project, { count, batch: 1, seed });
  return { ...project, rows };
}

function withNoiseFeature(project: MlProject, seed = 99): MlProject {
  let state = seed;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const rows: DataRow[] = project.rows.map((row) => ({
    ...row,
    values: { ...row.values, noise_column: Number((random() * 100).toFixed(2)) },
  }));
  return {
    ...project,
    features: [
      ...project.features,
      { id: 'noise_column', name: 'noise_column', type: 'numeric', unit: '', min: 0, max: 100, categories: [] },
    ],
    rows,
  };
}

describe('quantile helpers', () => {
  it('interpolates between order statistics', () => {
    expect(quantile([3, 1, 2, 4], 0.5)).toBeCloseTo(2.5, 10);
    expect(quantile([1, 2, 3, 4, 5], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4, 5], 1)).toBe(5);
    expect(quantile([7], 0.9)).toBe(7);
    expect(Number.isNaN(quantile([], 0.5))).toBe(true);
  });
});

describe('VIS-03 permutation importance', () => {
  const project = sampleWithRows();
  const run = runBenchmark(project, { seed: project.seed, folds: 5, holdout: 0.2 });
  const champion = run.champions[run.championId!]!;
  const rows = holdoutRows(project, run);

  it('re-scores the champion on the holdout and grows the error when a real signal is shuffled', () => {
    const result = permutationImportance(project, champion, rows, { repeats: 4, seed: project.seed });
    expect(result).not.toBeNull();
    expect(result!.baseline.n).toBe(rows.length);
    expect(result!.baseline.rmse).toBeCloseTo(rmse(rows.map((row) => row.y), champion.model.predict(champion.encoder.transform(rows))), 8);

    const byId = new Map(result!.entries.map((entry) => [entry.featureId, entry]));
    // Volume drives the cost the most in the sample DGP; shuffling it must hurt.
    expect(byId.get(SAMPLE_FEATURE_IDS.volume)!.delta).toBeGreaterThan(0);
    expect(byId.get(SAMPLE_FEATURE_IDS.volume)!.deltaPercent).toBeGreaterThan(1);
    expect(byId.get(SAMPLE_FEATURE_IDS.part)!.delta).toBeGreaterThan(0);
    // Sorted by measured contribution, largest first.
    const deltas = result!.entries.map((entry) => entry.delta);
    expect([...deltas].sort((a, b) => b - a)).toEqual(deltas);
    // Shares of the positive contribution add up to 1 (or 0 when nothing moves).
    const share = result!.entries.reduce((sum, entry) => sum + entry.share, 0);
    expect(share === 0 || Math.abs(share - 1) < 1e-9).toBe(true);
    expect(result!.entries.every((entry) => entry.repeats === 4)).toBe(true);
    expect(result!.entries.every((entry) => entry.sd >= 0)).toBe(true);
  });

  it('is deterministic for a fixed seed and supports the MAE metric', () => {
    const a = permutationImportance(project, champion, rows, { repeats: 3, seed: 7 });
    const b = permutationImportance(project, champion, rows, { repeats: 3, seed: 7 });
    expect(a!.entries.map((entry) => entry.delta)).toEqual(b!.entries.map((entry) => entry.delta));
    const maeResult = permutationImportance(project, champion, rows, { repeats: 3, seed: 7, metric: 'mae' });
    expect(maeResult!.metric).toBe('mae');
    expect(maeResult!.baseline).toHaveProperty('mae');
  });

  it('finds almost no signal in a pure-noise column', () => {
    const noisy = withNoiseFeature(project);
    const noisyRun = runBenchmark(noisy, { seed: noisy.seed });
    const noisyChampion = noisyRun.champions[noisyRun.championId!]!;
    const noisyRows = holdoutRows(noisy, noisyRun);
    const result = permutationImportance(noisy, noisyChampion, noisyRows, { repeats: 4, seed: noisy.seed });
    const noise = result!.entries.find((entry) => entry.featureId === 'noise_column')!;
    const volume = result!.entries.find((entry) => entry.featureId === SAMPLE_FEATURE_IDS.volume)!;
    expect(noise).toBeDefined();
    expect(Math.abs(noise.delta)).toBeLessThan(Math.abs(volume.delta));
    expect(noise.delta).toBeLessThan(result!.baseline.rmse * 0.25);
  });

  it('returns null when it has nothing to score', () => {
    expect(permutationImportance(project, champion, [], {})).toBeNull();
    expect(permutationImportance(project, champion, [{ values: {}, y: 1 }, { values: {}, y: 2 }], {})).not.toBeNull();
  });
});

describe('VIS-03 partial dependence', () => {
  const project = sampleWithRows();
  const run = runBenchmark(project, { seed: project.seed });
  const champion = run.champions[run.championId!]!;
  const rows = holdoutRows(project, run);

  it('sweeps a numeric column inside the observed range with an ordered band', () => {
    const pdp = numericPartialDependence(project, champion, rows, SAMPLE_FEATURE_IDS.volume, { gridSize: 16 });
    expect(pdp).not.toBeNull();
    expect(pdp!.points).toHaveLength(16);
    expect(pdp!.points[0].value).toBeCloseTo(pdp!.observed.min, 6);
    expect(pdp!.points[15].value).toBeCloseTo(pdp!.observed.max, 6);
    for (const point of pdp!.points) {
      expect(Number.isFinite(point.mean)).toBe(true);
      expect(point.low).toBeLessThanOrEqual(point.high + 1e-9);
      expect(point.support).toBeGreaterThanOrEqual(0);
    }
    // More volume costs more: the last grid point sits above the first.
    expect(pdp!.points[15].mean).toBeGreaterThan(pdp!.points[0].mean);
    // Every holdout row lands in at least one grid slice.
    expect(pdp!.points.reduce((sum, point) => sum + point.support, 0)).toBeGreaterThanOrEqual(rows.length);
  });

  it('produces one point per categorical level with the observed support', () => {
    const pdp = categoricalPartialDependence(project, champion, rows, SAMPLE_FEATURE_IDS.material);
    expect(pdp).not.toBeNull();
    const spec = project.features.find((feature) => feature.id === SAMPLE_FEATURE_IDS.material)!;
    expect(pdp!.points).toHaveLength(spec.categories.length);
    expect(pdp!.points.map((point) => point.label)).toEqual(spec.categories);
    expect(pdp!.points.reduce((sum, point) => sum + point.support, 0)).toBe(rows.length);
    // Titanium is the most expensive material in the true process.
    const titanium = pdp!.points.find((point) => point.label === 'Ti6Al4V')!;
    const aluminium = pdp!.points.find((point) => point.label === 'AL6061')!;
    expect(titanium.mean).toBeGreaterThan(aluminium.mean);
  });

  it('rejects mismatched feature types', () => {
    expect(numericPartialDependence(project, champion, rows, SAMPLE_FEATURE_IDS.part)).toBeNull();
    expect(categoricalPartialDependence(project, champion, rows, SAMPLE_FEATURE_IDS.volume)).toBeNull();
  });
});

describe('VIS-04 response surface', () => {
  const project = sampleWithRows();
  const run = runBenchmark(project, { seed: project.seed });
  const champion = run.champions[run.championId!]!;
  const rows = holdoutRows(project, run);
  const fixed = {
    [SAMPLE_FEATURE_IDS.part]: project.features.find((feature) => feature.id === SAMPLE_FEATURE_IDS.part)!.categories[0],
    [SAMPLE_FEATURE_IDS.material]: 'SUS304',
    [SAMPLE_FEATURE_IDS.tolerance]: 'Standard',
    [SAMPLE_FEATURE_IDS.batch]: 300,
  };

  it('builds a square grid of real predictions from one transform', () => {
    const surface = responseSurface(project, champion, rows, SAMPLE_FEATURE_IDS.volume, SAMPLE_FEATURE_IDS.hours, fixed, {
      gridSize: 9,
    });
    expect(surface).not.toBeNull();
    expect(surface!.xValues).toHaveLength(9);
    expect(surface!.yValues).toHaveLength(9);
    expect(surface!.z).toHaveLength(9);
    expect(surface!.z.every((column) => column.length === 9)).toBe(true);
    expect(surface!.z.flat().every((value) => Number.isFinite(value))).toBe(true);
    expect(surface!.zMax).toBeGreaterThan(surface!.zMin);
    expect(surface!.hidden).toContain('part_type');
    expect(surface!.hidden).not.toContain('volume_cm3');

    // The corners of the observed grid are inside the observed range, not extrapolated.
    expect(surface!.extrapolated[0][0]).toBe(false);
    expect(surface!.extrapolated[8][8]).toBe(false);
    // A prediction at a known point should move with machining hours.
    expect(surface!.z[4][8]).toBeGreaterThan(surface!.z[4][0]);
  });

  it('marks extrapolation beyond the observed range and support by cell', () => {
    const surface = responseSurface(project, champion, rows, SAMPLE_FEATURE_IDS.volume, SAMPLE_FEATURE_IDS.hours, fixed, {
      gridSize: 9,
      useSpecRange: true,
    });
    expect(surface).not.toBeNull();
    expect(surface!.xValues[0]).toBeLessThanOrEqual(surface!.observed.xMin + 1e-9);
    const outside = surface!.extrapolated.flat().filter(Boolean).length;
    expect(outside).toBeGreaterThan(0);
    const supportTotal = surface!.support.flat().reduce((sum, count) => sum + count, 0);
    expect(supportTotal).toBeGreaterThanOrEqual(rows.length);
    // Some cell must carry observations, and the hull must exclude at least one corner.
    expect(surface!.support.flat().some((count) => count > 0)).toBe(true);
    expect(surface!.hull.length).toBeGreaterThanOrEqual(3);
    expect(surface!.inHull.flat().some((inside) => !inside)).toBe(true);
  });

  it('rejects identical axes and single-axis input', () => {
    expect(responseSurface(project, champion, rows, SAMPLE_FEATURE_IDS.volume, SAMPLE_FEATURE_IDS.volume, fixed)).toBeNull();
    expect(responseSurface(project, champion, rows, SAMPLE_FEATURE_IDS.part, SAMPLE_FEATURE_IDS.hours, fixed)).toBeNull();
  });

  it('computes a convex hull and inside tests', () => {
    const square = convexHull([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
      { x: 0.5, y: 0.5 },
    ]);
    expect(square).toHaveLength(4);
    expect(pointInConvexPolygon(square, { x: 0.5, y: 0.5 })).toBe(true);
    expect(pointInConvexPolygon(square, { x: 1.5, y: 0.5 })).toBe(false);
  });
});

describe('VIS-05 diagnostics', () => {
  const project = sampleWithRows();
  const run = runBenchmark(project, { seed: project.seed });

  it('builds the error histogram from the holdout residuals', () => {
    const residuals = operationalResiduals(run);
    expect(residuals).toHaveLength(run.actual.length);
    const histogram = residualHistogram(residuals, 12)!;
    expect(histogram.bins).toHaveLength(12);
    expect(histogram.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(residuals.length);
    expect(histogram.min).toBeCloseTo(Math.min(...residuals), 8);
    expect(histogram.max).toBeCloseTo(Math.max(...residuals), 8);
  });

  it('groups residuals by a categorical level with quartiles', () => {
    const grouped = errorsByCategory(project, run, SAMPLE_FEATURE_IDS.tolerance)!;
    expect(grouped).not.toBeNull();
    expect(grouped.stats.reduce((sum, stat) => sum + stat.count, 0)).toBe(run.actual.length);
    const spec = project.features.find((feature) => feature.id === SAMPLE_FEATURE_IDS.tolerance)!;
    expect(grouped.stats.every((stat) => spec.categories.includes(stat.category))).toBe(true);
    for (const stat of grouped.stats) {
      expect(stat.q1).toBeLessThanOrEqual(stat.median + 1e-9);
      expect(stat.median).toBeLessThanOrEqual(stat.q3 + 1e-9);
      expect(stat.min).toBeLessThanOrEqual(stat.q1 + 1e-9);
      expect(stat.max).toBeGreaterThanOrEqual(stat.q3 - 1e-9);
      // MAE by definition over this level's residuals.
      const manual = stat.residuals.reduce((sum, value) => sum + Math.abs(value), 0) / stat.residuals.length;
      expect(stat.mae).toBeCloseTo(manual, 8);
    }
    expect(grouped.overall.mae).toBeGreaterThan(0);
  });

  it('returns null when there is no categorical feature or no predictions', () => {
    expect(errorsByCategory(project, run, SAMPLE_FEATURE_IDS.volume)).toBeNull();
    expect(errorsByCategory(project, null, SAMPLE_FEATURE_IDS.tolerance)).toBeNull();
  });
});

describe('VIS-06 what-if primitives', () => {
  const project = sampleWithRows();
  const run = runBenchmark(project, { seed: project.seed });
  const champion = run.champions[run.championId!]!;

  it('scores one specification with the champion and moves with the inputs', () => {
    const base = {
      [SAMPLE_FEATURE_IDS.part]: 'ギアシャフト',
      [SAMPLE_FEATURE_IDS.material]: 'SUS304',
      [SAMPLE_FEATURE_IDS.tolerance]: 'Standard',
      [SAMPLE_FEATURE_IDS.volume]: 60,
      [SAMPLE_FEATURE_IDS.hours]: 1.8,
      [SAMPLE_FEATURE_IDS.batch]: 400,
    };
    const cheap = predictOne(champion, base);
    const expensive = predictOne(champion, { ...base, [SAMPLE_FEATURE_IDS.volume]: 260, [SAMPLE_FEATURE_IDS.hours]: 5.2 });
    expect(cheap).not.toBeNull();
    expect(expensive).not.toBeNull();
    expect(expensive!).toBeGreaterThan(cheap!);
    expect(predictOne(champion, { ...base, [SAMPLE_FEATURE_IDS.material]: 'not-a-level' })).not.toBeNull();
  });

  it('exposes the fitted champion only while the session holds it', () => {
    expect(championOf(run)).not.toBeNull();
    expect(championOf({ ...run, champions: {} })).toBeNull();
    expect(championOf(null)).toBeNull();
  });

  it('keeps the promotion history usable across two rounds', () => {
    const first = retrainProject(project);
    const more = generateMeasuredRows(project, { count: 60, batch: 2, seed: 55 });
    const grown = { ...project, rows: [...project.rows, ...more] };
    const second = retrainProject(grown, { previous: first.run });
    expect(second.entry.round).toBe(2);
    expect(second.entry.rows).toBe(grown.rows.length);
  }, 120_000);
});
