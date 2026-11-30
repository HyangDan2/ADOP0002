import { describe, expect, it } from 'vitest';
import { createSampleProject, generateMeasuredRows, SAMPLE_MATERIALS, SAMPLE_PARTS, SAMPLE_TOLERANCES, trueCost } from '../../src/engine/ml/sample';
import { decidePromotion, retrainProject, PROMOTION_MARGIN } from '../../src/engine/ml/retrain';
import { metricsFor } from '../../src/engine/ml/metrics';
import type { MlProject } from '../../src/engine/ml/types';

describe('promotion rule', () => {
  it('adopts the first champion', () => {
    const outcome = decidePromotion({
      candidateRmse: 120,
      candidateLabel: '勾配ブースティング',
      previousRmseOnNewData: null,
      previousRmse: null,
    });
    expect(outcome.decision).toBe('PROMOTED');
    expect(outcome.reason).toContain('初回');
  });

  it('promotes a candidate that beats the incumbent on the same holdout', () => {
    const outcome = decidePromotion({
      candidateRmse: 90,
      candidateLabel: 'ランダムフォレスト',
      previousRmseOnNewData: 120,
      previousRmse: 110,
    });
    expect(outcome.decision).toBe('PROMOTED');
    expect(outcome.baselineRmse).toBe(120);
  });

  it('retains the incumbent when the candidate is worse', () => {
    const outcome = decidePromotion({
      candidateRmse: 140,
      candidateLabel: '決定木',
      previousRmseOnNewData: 120,
      previousRmse: 110,
    });
    expect(outcome.decision).toBe('RETAINED_PREVIOUS');
    expect(outcome.reason).toContain('上回りません');
  });

  it('does not churn the champion for a change inside the promotion margin', () => {
    const baseline = 100;
    const outcome = decidePromotion({
      candidateRmse: baseline * (1 - PROMOTION_MARGIN / 2),
      candidateLabel: 'リッジ回帰',
      previousRmseOnNewData: baseline,
      previousRmse: baseline,
    });
    expect(outcome.decision).toBe('RETAINED_PREVIOUS');
  });

  it('reports FAILED and keeps the incumbent when no candidate was produced', () => {
    const outcome = decidePromotion({
      candidateRmse: null,
      candidateLabel: '候補なし',
      previousRmseOnNewData: 120,
      previousRmse: 130,
    });
    expect(outcome.decision).toBe('FAILED');
    expect(outcome.reason).toContain('維持');
  });
});

describe('continuous retraining cycle', () => {
  const build = (rows: number): MlProject => {
    const project = createSampleProject(777);
    project.rows = generateMeasuredRows(project, { count: rows, batch: 0, seed: 777 });
    return project;
  };

  it('records the metadata of a first training round', () => {
    const project = build(200);
    const outcome = retrainProject(project, { seed: 4242 });
    expect(outcome.decision).toBe('PROMOTED');
    expect(outcome.run.round).toBe(1);
    expect(outcome.champion).not.toBeNull();
    expect(outcome.entry.round).toBe(1);
    expect(outcome.entry.rows).toBe(200);
    expect(outcome.entry.decision).toBe('PROMOTED');
    expect(outcome.entry.algorithmsEvaluated).toBe(7);
    expect(outcome.entry.championLabel).toBe(outcome.champion?.label);
    expect(outcome.entry.championRmse).toBeCloseTo(outcome.run.operational!.test.rmse, 8);
  });

  it('appends measured rows, retrains, and keeps the evaluation on one split', () => {
    const project = build(200);
    const first = retrainProject(project, { seed: 4242 });
    const extra = generateMeasuredRows(project, { count: 50, batch: 1, seed: 5150 });
    const grown: MlProject = { ...project, rows: [...project.rows, ...extra] };
    const second = retrainProject(grown, { previous: first.run, seed: 4242 });

    expect(grown.rows).toHaveLength(250);
    expect(second.run.round).toBe(2);
    expect(second.run.rows).toBe(250);
    expect(second.entry.rows).toBe(250);
    expect(['PROMOTED', 'RETAINED_PREVIOUS']).toContain(second.decision);
    expect(second.entry.previousRmseOnNewData).not.toBeNull();
    expect(Number.isFinite(second.entry.previousRmseOnNewData!)).toBe(true);
    expect(second.run.operational?.predictions).toHaveLength(second.run.actual.length);
    // The operational champion is always the model that is actually in service.
    expect(second.run.championId).not.toBeNull();
    expect(second.run.champions[second.run.championId!]).toBeDefined();
    expect(second.entry.championRmse).toBeCloseTo(second.run.operational!.test.rmse, 8);
  });

  it('retains the previous champion when the new data is too thin to beat it', () => {
    const project = build(250);
    const first = retrainProject(project, { seed: 9090 });
    expect(first.decision).toBe('PROMOTED');

    const thin: MlProject = { ...project, rows: project.rows.slice(0, 30) };
    const second = retrainProject(thin, { previous: first.run, seed: 9090 });
    expect(second.decision).toBe('RETAINED_PREVIOUS');
    expect(second.run.championId).toBe(first.run.championId);
    expect(second.entry.previousRmseOnNewData).not.toBeNull();
    expect(second.entry.candidateRmse).not.toBeNull();
    expect(second.entry.candidateRmse!).toBeGreaterThan(second.entry.previousRmseOnNewData!);
    // The retained champion remains callable for inference.
    expect(second.run.champions[second.run.championId!]).toBeDefined();
    expect(second.run.operational?.retained).toBe(true);
  });

  it('retains the champion when the only new candidates are weaker models', () => {
    const project = build(200);
    const first = retrainProject(project, { seed: 606 });
    expect(first.run.championId).toBe('boosting');
    // Restrict this round to the linear family: on this data it cannot beat the
    // incumbent ensemble, so the champion must not change hands.
    const second = retrainProject(project, { previous: first.run, seed: 606, algorithms: ['linear', 'ridge', 'lasso'] });
    expect(second.decision).toBe('RETAINED_PREVIOUS');
    expect(second.run.championId).toBe('boosting');
    expect(second.entry.candidateRmse!).toBeGreaterThan(second.entry.previousRmseOnNewData!);
  });

  it('reports FAILED and keeps the champion in service when training cannot run', () => {
    const project = build(120);
    const first = retrainProject(project, { seed: 31 });
    const empty: MlProject = { ...project, rows: project.rows.slice(0, 4) };
    const second = retrainProject(empty, { previous: first.run });
    expect(second.decision).toBe('FAILED');
    expect(second.entry.championLabel).toBe(first.entry.championLabel);
    expect(second.run.championId).toBe(first.run.championId);
    expect(second.run.champions[second.run.championId!]).toBeDefined();
    expect(second.run.operational?.retained).toBe(true);
  });
});

describe('sample data generating process', () => {
  it('covers 20 part types and five specification variables at 200 rows', () => {
    const project = createSampleProject();
    const rows = generateMeasuredRows(project, { count: 200, batch: 0 });
    const parts = new Set(rows.map((row) => row.values.part_type));
    expect(parts.size).toBe(20);
    expect(new Set(rows.map((row) => row.values.material_grade)).size).toBe(SAMPLE_MATERIALS.length);
    expect(new Set(rows.map((row) => row.values.tolerance_class)).size).toBe(SAMPLE_TOLERANCES.length);
    expect(project.features.map((feature) => feature.name)).toEqual([
      'part_type',
      'material_grade',
      'tolerance_class',
      'volume_cm3',
      'machining_hours',
      'batch_qty',
    ]);
  });

  it('produces a target that is non-linear in its inputs', () => {
    const project = createSampleProject();
    const rows = generateMeasuredRows(project, { count: 120, batch: 0 });
    // The true process is a power law in machining hours and a log law in volume:
    // a straight line through hours alone must leave most of the variance.
    const hours = rows.map((row) => Number(row.values.machining_hours));
    const meanHours = hours.reduce((sum, value) => sum + value, 0) / hours.length;
    const meanY = rows.reduce((sum, row) => sum + row.y, 0) / rows.length;
    let cov = 0;
    let varHours = 0;
    let varY = 0;
    for (const row of rows) {
      const dh = Number(row.values.machining_hours) - meanHours;
      const dy = row.y - meanY;
      cov += dh * dy;
      varHours += dh * dh;
      varY += dy * dy;
    }
    const correlation = cov / Math.sqrt(varHours * varY);
    expect(correlation).toBeGreaterThan(0.5);
    expect(correlation).toBeLessThan(0.99);
  });

  it('matches the documented cost process for a known specification', () => {
    const cost = trueCost({
      part: SAMPLE_PARTS[0],
      material: SAMPLE_MATERIALS[0],
      tolerance: SAMPLE_TOLERANCES[0],
      volume: 120,
      hours: 3,
      batch: 100,
    });
    expect(cost).toBeGreaterThan(20000);
    expect(cost).toBeLessThan(80000);
  });

  it('adds a rounded, positive measurement for every generated row', () => {
    const project = createSampleProject();
    const rows = generateMeasuredRows(project, { count: 60, batch: 2, seed: 88 });
    expect(rows).toHaveLength(60);
    for (const row of rows) {
      expect(row.y).toBeGreaterThan(0);
      expect(row.batch).toBe(2);
      expect(row.source).toBe('virtual');
      const predicted = trueCost({
        part: SAMPLE_PARTS.find((part) => part.label === row.values.part_type)!,
        material: SAMPLE_MATERIALS.find((material) => material.name === row.values.material_grade)!,
        tolerance: SAMPLE_TOLERANCES.find((tolerance) => tolerance.name === row.values.tolerance_class)!,
        volume: Number(row.values.volume_cm3),
        hours: Number(row.values.machining_hours),
        batch: Number(row.values.batch_qty),
      });
      // Measurement noise is ±3σ ≈ ±10%; anything beyond 40% is a broken stream.
      expect(Math.abs(row.y - predicted) / predicted).toBeLessThan(0.4);
    }
  });

  it('marks a corrupted stream so retraining tests can see degradation', () => {
    const project = createSampleProject();
    const clean = generateMeasuredRows(project, { count: 20, batch: 0, seed: 5 });
    const corrupted = generateMeasuredRows(project, { count: 20, batch: 1, seed: 5, regime: 'corrupted' });
    const cleanError = metricsFor(clean.map((row) => row.y), clean.map((row) => row.y * 1)).rmse;
    expect(cleanError).toBe(0);
    const corruptedMean = corrupted.reduce((sum, row) => sum + row.y, 0) / corrupted.length;
    const cleanMean = clean.reduce((sum, row) => sum + row.y, 0) / clean.length;
    expect(Math.abs(corruptedMean - cleanMean)).toBeGreaterThan(1);
  });
});
