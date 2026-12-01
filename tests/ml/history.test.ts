/**
 * VIS-02 evolution history — the per-round, per-algorithm record.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { createSampleProject, generateMeasuredRows } from '../../src/engine/ml/sample';
import { retrainProject } from '../../src/engine/ml/retrain';
import { runBenchmark } from '../../src/engine/ml/trainer';
import {
  championSwaps,
  evolutionSeries,
  historyFromEvolution,
  historyPointFromRun,
  improvementSummary,
  rowTicks,
  upsertHistory,
  type HistoryPoint,
} from '../../src/engine/ml/history';
import { mlStore, resetDriverForTests } from '../../src/lib/mlStore';
import type { EvolutionEntry, MlProject } from '../../src/engine/ml/types';

function projectWithRows(count: number, seed = 20261201): MlProject {
  const project = createSampleProject(seed);
  return { ...project, rows: generateMeasuredRows(project, { count, batch: 1, seed }) };
}

function fakeHistory(): HistoryPoint[] {
  return [
    {
      round: 1,
      at: '2026-12-01T00:00:00.000Z',
      rows: 100,
      championId: 'linear',
      decision: 'PROMOTED',
      algorithms: [
        { id: 'linear', label: '線形回帰 (OLS)', family: 'linear', rmse: 900, mae: 700, r2: 0.7, cvRmse: 920 },
        { id: 'boosting', label: '勾配ブースティング', family: 'ensemble', rmse: 800, mae: 600, r2: 0.8, cvRmse: 810 },
      ],
    },
    {
      round: 2,
      at: '2026-12-01T00:10:00.000Z',
      rows: 200,
      championId: 'boosting',
      decision: 'PROMOTED',
      algorithms: [
        { id: 'linear', label: '線形回帰 (OLS)', family: 'linear', rmse: 880, mae: 690, r2: 0.72, cvRmse: 890 },
        { id: 'boosting', label: '勾配ブースティング', family: 'ensemble', rmse: 600, mae: 450, r2: 0.9, cvRmse: 610 },
      ],
    },
  ];
}

describe('history points from a run', () => {
  it('records every successful algorithm with its holdout and CV scores', () => {
    const project = projectWithRows(140);
    const run = runBenchmark(project, { seed: project.seed });
    const point = historyPointFromRun(run, 'PROMOTED');
    expect(point.round).toBe(run.round);
    expect(point.rows).toBe(140);
    expect(point.championId).toBe(run.championId);
    expect(point.decision).toBe('PROMOTED');
    expect(point.algorithms).toHaveLength(run.results.filter((result) => result.status === 'ok').length);
    const champion = point.algorithms.find((algorithm) => algorithm.id === run.championId)!;
    const source = run.results.find((result) => result.id === run.championId)!;
    expect(champion.cvRmse).toBeCloseTo(source.cv.meanRmse, 8);
    expect(champion.rmse).toBeCloseTo(source.test.rmse, 8);
  });

  it('replaces a round instead of duplicating it', () => {
    const history = fakeHistory();
    const replaced = upsertHistory(history, { ...history[1], rows: 210 });
    expect(replaced).toHaveLength(2);
    expect(replaced.find((point) => point.round === 2)!.rows).toBe(210);
    expect(replaced.map((point) => point.round)).toEqual([1, 2]);
  });
});

describe('series, improvement and champion swaps', () => {
  it('builds one series per algorithm on the rows axis', () => {
    const series = evolutionSeries(fakeHistory(), 'cvRmse');
    expect(series).toHaveLength(2);
    const boosting = series.find((entry) => entry.id === 'boosting')!;
    expect(boosting.points.map((point) => point.x)).toEqual([100, 200]);
    expect(boosting.points.map((point) => point.y)).toEqual([810, 610]);
  });

  it('reports the first-to-last change per algorithm', () => {
    const rows = improvementSummary(fakeHistory(), 'cvRmse');
    const boosting = rows.find((row) => row.id === 'boosting')!;
    expect(boosting.first).toBe(810);
    expect(boosting.last).toBe(610);
    expect(boosting.delta).toBe(-200);
    expect(boosting.changePercent).toBeCloseTo((-200 / 810) * 100, 6);
    // Best latest score first.
    expect(rows[0].id).toBe('boosting');
  });

  it('marks a champion swap only when the algorithm in service changes', () => {
    const swaps = championSwaps(fakeHistory());
    expect(swaps).toHaveLength(1);
    expect(swaps[0]).toMatchObject({ round: 2, rows: 200, from: 'linear', to: 'boosting' });
    const stable: HistoryPoint[] = [...fakeHistory(), { ...fakeHistory()[1], round: 3, rows: 260 }];
    expect(championSwaps(stable)).toHaveLength(1);
  });

  it('lists the distinct rows values in round order', () => {
    expect(rowTicks(fakeHistory())).toEqual([100, 200]);
  });

  it('derives a partial history from an evolution log', () => {
    const entries: EvolutionEntry[] = [
      {
        id: 'e1',
        round: 1,
        at: '2026-12-01T00:00:00.000Z',
        rows: 100,
        decision: 'PROMOTED',
        candidateAlgorithm: 'linear',
        candidateLabel: '線形回帰 (OLS)',
        candidateRmse: 900,
        candidateR2: 0.7,
        previousAlgorithm: null,
        previousLabel: '',
        previousRmse: null,
        previousRmseOnNewData: null,
        deltaRmse: null,
        deltaPercent: null,
        championAlgorithm: 'linear',
        championLabel: '線形回帰 (OLS)',
        championRmse: 900,
        championR2: 0.7,
        championCvRmse: 920,
        algorithmsEvaluated: 7,
        reason: 'first',
      },
    ];
    const derived = historyFromEvolution(entries);
    expect(derived).toHaveLength(1);
    expect(derived[0].round).toBe(1);
    expect(derived[0].algorithms[0].id).toBe('linear');
    expect(derived[0].algorithms[0].cvRmse).toBeNull();
  });

  it('keeps two real rounds in order when retraining twice', () => {
    const project = projectWithRows(120);
    const first = retrainProject(project);
    const grown: MlProject = {
      ...project,
      rows: [...project.rows, ...generateMeasuredRows(project, { count: 60, batch: 2, seed: 9 })],
    };
    const second = retrainProject(grown, { previous: first.run });
    const history = upsertHistory(
      upsertHistory([], historyPointFromRun(first.run, first.decision)),
      historyPointFromRun(second.run, second.decision),
    );
    expect(history.map((point) => point.rows)).toEqual([120, 180]);
    expect(evolutionSeries(history, 'cvRmse').length).toBeGreaterThan(0);
  }, 120_000);
});

describe('history persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    resetDriverForTests();
  });

  it('round-trips through the store and clears with the project history', async () => {
    const points = fakeHistory();
    await mlStore.saveHistory('prj_test', points);
    const loaded = await mlStore.loadHistory('prj_test');
    expect(loaded).toHaveLength(2);
    expect(loaded[1].algorithms.map((entry) => entry.id)).toEqual(['linear', 'boosting']);
    await mlStore.clearHistory('prj_test');
    expect(await mlStore.loadHistory('prj_test')).toEqual([]);
  });
});
