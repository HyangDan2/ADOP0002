import { beforeAll, describe, expect, it } from 'vitest';
import { createSampleProject, generateMeasuredRows } from '../../src/engine/ml/sample';
import { runBenchmark } from '../../src/engine/ml/trainer';
import { mae, mean, rmse, r2, stdDev } from '../../src/engine/ml/metrics';
import type { MlProject, TrainingRun } from '../../src/engine/ml/types';

let project: MlProject;
let run: TrainingRun;

beforeAll(() => {
  project = createSampleProject(20261130);
  project.rows = generateMeasuredRows(project, { count: 200, batch: 0 });
  run = runBenchmark(project, { seed: 9001, folds: 5, holdout: 0.2 });
});

describe('benchmark on the sample project', () => {
  it('fits all seven algorithms and ranks them by real holdout RMSE', () => {
    expect(run.results).toHaveLength(7);
    expect(run.results.every((result) => result.status === 'ok')).toBe(true);
    expect(run.championId).not.toBeNull();
    const champion = run.results.find((result) => result.id === run.championId)!;
    const others = run.results.filter((result) => result.id !== run.championId);
    expect(others.every((result) => result.test.rmse >= champion.test.rmse)).toBe(true);
    expect(champion.test.r2).toBeGreaterThan(0.85);
  });

  it('recomputes the reported metrics from the predictions it stored', () => {
    for (const result of run.results) {
      expect(result.testPredictions).toHaveLength(run.actual.length);
      expect(result.test.rmse).toBeCloseTo(rmse(run.actual, result.testPredictions), 8);
      expect(result.test.mae).toBeCloseTo(mae(run.actual, result.testPredictions), 8);
      expect(result.test.r2).toBeCloseTo(r2(run.actual, result.testPredictions), 8);
    }
  });

  it('evaluates every algorithm on the identical holdout and fold count', () => {
    const sizes = new Set(run.results.map((result) => result.test.n));
    expect(sizes.size).toBe(1);
    expect([...sizes][0]).toBe(run.actual.length);
    expect(run.split.testIndices).toHaveLength(run.actual.length);
    for (const result of run.results) {
      expect(result.cv.folds).toHaveLength(run.split.folds);
      expect(result.cv.meanRmse).toBeCloseTo(mean(result.cv.folds.map((fold) => fold.rmse)), 8);
      expect(result.cv.stdRmse).toBeCloseTo(stdDev(result.cv.folds.map((fold) => fold.rmse)), 8);
    }
  });

  it('fits the champion’s encoder on training rows only (no leakage)', () => {
    const champion = run.champions[run.championId!]!;
    const trainRows = run.split.trainIndices.map((index) => project.rows[index]);
    const testRows = run.split.testIndices.map((index) => project.rows[index]);
    const volume = trainRows.map((row) => Number(row.values.volume_cm3));
    const testVolume = testRows.map((row) => Number(row.values.volume_cm3));
    const trainMean = mean(volume);
    const allMean = mean([...volume, ...testVolume]);
    const stat = champion.encoder.stats.find((entry) => entry.featureId === 'volume_cm3')!;
    expect(stat.mean!).toBeCloseTo(trainMean, 8);
    expect(Math.abs(stat.mean! - allMean)).toBeGreaterThan(0.5);
    expect(champion.rows).toBe(trainRows.length);
  });

  it('is reproducible for a fixed seed', () => {
    const again = runBenchmark(project, { seed: 9001, folds: 5, holdout: 0.2 });
    for (const result of run.results) {
      const match = again.results.find((entry) => entry.id === result.id)!;
      expect(match.test.rmse).toBeCloseTo(result.test.rmse, 6);
      expect(match.cv.meanRmse).toBeCloseTo(result.cv.meanRmse, 6);
    }
    expect(again.split.testIndices).toEqual(run.split.testIndices);
  });

  it('records feature importance that sums to one', () => {
    const champion = run.results.find((result) => result.id === run.championId)!;
    expect(champion.importance.length).toBeGreaterThan(0);
    const total = champion.importance.reduce((sum, entry) => sum + entry.weight, 0);
    expect(total).toBeCloseTo(1, 6);
    expect(champion.importance[0].label).toMatch(/(machining_hours|volume_cm3)/);
  });

  it('fails every model, without throwing, when there is too little data', () => {
    const tiny = { ...project, rows: project.rows.slice(0, 5) };
    const failed = runBenchmark(tiny, { seed: 1 });
    expect(failed.results.every((result) => result.status === 'failed')).toBe(true);
    expect(failed.championId).toBeNull();
    expect(failed.warnings.join(' ')).toContain('最低');
  });
});
