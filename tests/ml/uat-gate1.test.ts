/**
 * Revised UAT Gate 1 — the eight-step acceptance path, driven through the real
 * engine (no mocks): create the sample project, check the schema, generate 200
 * measured rows, train seven algorithms, verify the metrics and ranking, append
 * 50 rows, verify automatic retraining and the champion decision, then predict a
 * new specification.
 */

import { describe, expect, it } from 'vitest';
import {
  SAMPLE_MATERIALS,
  SAMPLE_PARTS,
  SAMPLE_TOLERANCES,
  SAMPLE_FEATURE_IDS,
  createSampleProject,
  generateMeasuredRows,
  trueCost,
} from '../../src/engine/ml/sample';
import { retrainProject } from '../../src/engine/ml/retrain';
import { runBenchmark } from '../../src/engine/ml/trainer';
import { metricsFor } from '../../src/engine/ml/metrics';
import { ALGORITHM_ORDER } from '../../src/engine/ml/types';
import type { MlProject } from '../../src/engine/ml/types';

describe('Revised UAT Gate 1 (engine level)', () => {
  it('walks the eight acceptance steps end to end', () => {
    // ── 1. Create the sample project (20 parts × 5 specifications) ──────────
    const project = createSampleProject(20261130);
    expect(project.name).toContain('部品原価モデリング');
    expect(project.domain).toBe('parts-cost');
    expect(project.rows).toHaveLength(0);

    // ── 2. X(n) and Y schema ───────────────────────────────────────────────
    expect(project.features).toHaveLength(6);
    expect(project.features.filter((feature) => feature.type === 'categorical')).toHaveLength(3);
    expect(project.features.filter((feature) => feature.type === 'numeric')).toHaveLength(3);
    const partType = project.features.find((feature) => feature.id === SAMPLE_FEATURE_IDS.part)!;
    expect(partType.categories).toHaveLength(20);
    expect(project.features.find((feature) => feature.id === SAMPLE_FEATURE_IDS.material)?.categories).toEqual(
      SAMPLE_MATERIALS.map((material) => material.name),
    );
    expect(project.target).toEqual({ name: 'Cost', unit: 'JPY' });

    // ── 3. Generate 200 virtual measured rows ──────────────────────────────
    const firstBatch = generateMeasuredRows(project, { count: 200, batch: 1, seed: 20261130 + 7919 });
    expect(firstBatch).toHaveLength(200);
    expect(new Set(firstBatch.map((row) => row.values.part_type)).size).toBe(20);
    let data: MlProject = { ...project, rows: firstBatch };

    // ── 4. Train every algorithm ───────────────────────────────────────────
    const first = retrainProject(data, { seed: 20261130, folds: 5, holdout: 0.2 });
    expect(first.run.results).toHaveLength(ALGORITHM_ORDER.length);
    expect(first.run.results.every((result) => result.status === 'ok')).toBe(true);
    expect(first.decision).toBe('PROMOTED');
    expect(first.entry.round).toBe(1);

    // ── 5. Real MAE/RMSE/R² and leaderboard ranking ────────────────────────
    for (const result of first.run.results) {
      expect(result.test.n).toBe(first.run.actual.length);
      expect(result.test.rmse).toBeCloseTo(
        Math.sqrt(
          result.testPredictions.reduce((sum, value, index) => sum + (value - first.run.actual[index]) ** 2, 0) /
            first.run.actual.length,
        ),
        6,
      );
      expect(result.test.r2).toBeGreaterThan(0.5);
      expect(result.cv.folds).toHaveLength(5);
    }
    const ranked = [...first.run.results].sort((a, b) => a.test.rmse - b.test.rmse);
    expect(first.run.championId).toBe(ranked[0].id);
    // The non-linear data must reward a non-linear learner over plain OLS — the
    // 5-fold CV is the stable place to see it (the 40-row holdout is noisy).
    const linear = first.run.results.find((result) => result.id === 'linear')!;
    const boosting = first.run.results.find((result) => result.id === 'boosting')!;
    expect(boosting.cv.meanRmse).toBeLessThan(linear.cv.meanRmse * 0.95);
    expect(boosting.test.r2).toBeGreaterThan(0.9);

    // ── 6. Append 50 new measured rows ─────────────────────────────────────
    const secondBatch = generateMeasuredRows(data, { count: 50, batch: 2, seed: 20261130 + 2 * 7919 });
    data = { ...data, rows: [...data.rows, ...secondBatch] };
    expect(data.rows).toHaveLength(250);
    expect(new Set(secondBatch.map((row) => row.batch))).toEqual(new Set([2]));

    // ── 7. Automatic retraining, evolution curve, champion comparison ──────
    const second = retrainProject(data, { previous: first.run, seed: 20261130, folds: 5, holdout: 0.2 });
    expect(second.run.round).toBe(2);
    expect(second.entry.round).toBe(2);
    expect(second.entry.rows).toBe(250);
    expect(['PROMOTED', 'RETAINED_PREVIOUS']).toContain(second.decision);
    expect(second.entry.previousRmseOnNewData).not.toBeNull();
    expect(second.run.operational?.predictions).toHaveLength(second.run.actual.length);
    expect(second.entry.championRmse).toBeCloseTo(second.run.operational!.test.rmse, 8);
    // The champion-in-service has a callable model for inference.
    const champion = second.run.champions[second.run.championId!]!;
    expect(champion).toBeDefined();

    // ── 8. Predict Cost for a new specification ────────────────────────────
    const values = {
      [SAMPLE_FEATURE_IDS.part]: SAMPLE_PARTS[4].label,
      [SAMPLE_FEATURE_IDS.material]: 'SUS304',
      [SAMPLE_FEATURE_IDS.tolerance]: 'Precision',
      [SAMPLE_FEATURE_IDS.volume]: 85,
      [SAMPLE_FEATURE_IDS.hours]: 2.4,
      [SAMPLE_FEATURE_IDS.batch]: 300,
    };
    const predicted = champion.model.predict(champion.encoder.transform([{ values }]))[0];
    const expected = trueCost({
      part: SAMPLE_PARTS[4],
      material: SAMPLE_MATERIALS[0],
      tolerance: SAMPLE_TOLERANCES[1],
      volume: 85,
      hours: 2.4,
      batch: 300,
    });
    expect(Number.isFinite(predicted)).toBe(true);
    expect(predicted).toBeGreaterThan(0);
    expect(Math.abs(predicted - expected) / expected).toBeLessThan(0.35);
    const interval = 1.96 * champion.residualSd;
    expect(interval).toBeGreaterThan(0);
    expect(predicted - interval).toBeLessThan(predicted);
    expect(predicted + interval).toBeGreaterThan(predicted);
  }, 180_000);
});

describe('UAT Gate 1 (data volume effect)', () => {
  it('improves the holdout score as measured rows accumulate', () => {
    const project = createSampleProject(5150);
    const rows = generateMeasuredRows(project, { count: 200, batch: 0, seed: 5150 });
    const small = runBenchmark({ ...project, rows: rows.slice(0, 60) }, { seed: 5150 });
    const large = runBenchmark({ ...project, rows }, { seed: 5150 });
    const smallChampion = small.results.find((result) => result.id === small.championId)!;
    const largeChampion = large.results.find((result) => result.id === large.championId)!;
    expect(largeChampion.cv.meanRmse).toBeLessThan(smallChampion.cv.meanRmse);
    const smallCore = small.results.find((result) => result.id === 'boosting')!;
    const largeCore = large.results.find((result) => result.id === 'boosting')!;
    expect(largeCore.cv.meanRmse).toBeLessThan(smallCore.cv.meanRmse);
    expect(metricsFor(large.actual, largeCore.testPredictions).r2).toBeGreaterThan(0.85);
  }, 180_000);
});
