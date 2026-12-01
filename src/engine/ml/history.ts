/**
 * Phase 2 (VIS-02) — the data-accumulation record behind "Model Evolution".
 *
 * The evolution log already stores one entry per retraining round, but only for
 * the candidate and the champion. The evolution chart needs *every* algorithm's
 * score at each round, so each round also appends a compact `HistoryPoint`
 * (rows + per-algorithm metrics, no models). It is persisted beside the run
 * summary, and derived from the evolution log for projects that were trained
 * before this record existed.
 */

import type {
  AlgorithmId,
  EvolutionEntry,
  Family,
  PromotionDecision,
  TrainingRun,
} from './types';

export type EvolutionMetric = 'cvRmse' | 'rmse' | 'mae' | 'r2';

export interface HistoryAlgorithmPoint {
  id: AlgorithmId;
  label: string;
  family: Family;
  rmse: number | null;
  mae: number | null;
  r2: number | null;
  cvRmse: number | null;
}

export interface HistoryPoint {
  round: number;
  at: string;
  /** Measured rows the round was trained on — the chart's x axis. */
  rows: number;
  championId: AlgorithmId | null;
  decision: PromotionDecision | null;
  algorithms: HistoryAlgorithmPoint[];
}

function finite(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) ? value : null;
}

/** One round's per-algorithm record, taken from the run the engine produced. */
export function historyPointFromRun(run: TrainingRun, decision: PromotionDecision | null = null): HistoryPoint {
  return {
    round: run.round,
    at: run.at,
    rows: run.rows,
    championId: run.championId,
    decision,
    algorithms: run.results
      .filter((result) => result.status === 'ok')
      .map((result) => ({
        id: result.id,
        label: result.label,
        family: result.family,
        rmse: finite(result.test.rmse),
        mae: finite(result.test.mae),
        r2: finite(result.test.r2),
        cvRmse: finite(result.cv.meanRmse),
      })),
  };
}

/**
 * A best-effort history for projects trained before the record existed: the
 * champion's own score each round and, when the round promoted something, the
 * candidate's score. Points are marked by the algorithms they actually carry.
 */
export function historyFromEvolution(entries: EvolutionEntry[]): HistoryPoint[] {
  return [...entries]
    .sort((a, b) => a.round - b.round)
    .map((entry) => {
      const algorithms: HistoryAlgorithmPoint[] = [];
      const push = (id: AlgorithmId | null, label: string, rmse: number | null, r2: number | null) => {
        if (!id || rmse === null) return;
        const existing = algorithms.find((algorithm) => algorithm.id === id);
        if (existing) {
          existing.rmse = existing.rmse ?? finite(rmse);
          existing.r2 = existing.r2 ?? finite(r2);
          return;
        }
        algorithms.push({
          id,
          label,
          family: familyGuess(id),
          rmse: finite(rmse),
          mae: null,
          r2: finite(r2),
          cvRmse: null,
        });
      };
      push(entry.candidateAlgorithm, entry.candidateLabel, entry.candidateRmse, entry.candidateR2);
      push(entry.championAlgorithm, entry.championLabel, entry.championRmse, entry.championR2);
      return {
        round: entry.round,
        at: entry.at,
        rows: entry.rows,
        championId: entry.championAlgorithm,
        decision: entry.decision,
        algorithms,
      };
    })
    .filter((point) => point.algorithms.length > 0);
}

function familyGuess(id: AlgorithmId): Family {
  if (id === 'linear' || id === 'ridge' || id === 'lasso') return 'linear';
  if (id === 'tree') return 'tree';
  if (id === 'forest' || id === 'boosting') return 'ensemble';
  return 'instance';
}

/** Append a point, replacing an entry that carries the same round. */
export function upsertHistory(history: HistoryPoint[], point: HistoryPoint): HistoryPoint[] {
  const without = history.filter((entry) => entry.round !== point.round);
  return [...without, point].sort((a, b) => a.round - b.round);
}

export interface EvolutionSeries {
  id: AlgorithmId;
  label: string;
  family: Family;
  points: Array<{ x: number; y: number; round: number; at: string }>;
}

/** One line per algorithm, x = measured rows, y = the chosen metric. */
export function evolutionSeries(history: HistoryPoint[], metric: EvolutionMetric = 'cvRmse'): EvolutionSeries[] {
  const series = new Map<AlgorithmId, EvolutionSeries>();
  for (const point of [...history].sort((a, b) => a.round - b.round)) {
    for (const algorithm of point.algorithms) {
      const value = algorithm[metric];
      if (value === null || !Number.isFinite(value)) continue;
      const entry =
        series.get(algorithm.id) ??
        ({ id: algorithm.id, label: algorithm.label, family: algorithm.family, points: [] } satisfies EvolutionSeries);
      const duplicate = entry.points.find((existing) => existing.round === point.round);
      if (duplicate) duplicate.y = value;
      else entry.points.push({ x: point.rows, y: value, round: point.round, at: point.at });
      series.set(algorithm.id, entry);
    }
  }
  return [...series.values()].map((entry) => ({
    ...entry,
    points: entry.points.sort((a, b) => a.round - b.round),
  }));
}

export interface ImprovementRow {
  id: AlgorithmId;
  label: string;
  family: Family;
  first: number | null;
  firstRound: number | null;
  last: number | null;
  lastRound: number | null;
  /** last − first (negative = improved for error metrics). */
  delta: number | null;
  /** Relative change in percent, signed. */
  changePercent: number | null;
  rounds: number;
}

/**
 * First-to-latest change on one metric. CV RMSE is the default because it is the
 * same definition every round (out-of-fold on that round's training rows), while
 * a holdout RMSE comes from a different set of rows each time and is only shown
 * as a secondary number.
 */
export function improvementSummary(history: HistoryPoint[], metric: EvolutionMetric = 'cvRmse'): ImprovementRow[] {
  const series = evolutionSeries(history, metric);
  return series
    .map((entry) => {
      const first = entry.points[0] ?? null;
      const last = entry.points[entry.points.length - 1] ?? null;
      const delta = first && last ? last.y - first.y : null;
      return {
        id: entry.id,
        label: entry.label,
        family: entry.family,
        first: first?.y ?? null,
        firstRound: first?.round ?? null,
        last: last?.y ?? null,
        lastRound: last?.round ?? null,
        delta,
        changePercent: first && last && first.y !== 0 ? ((last.y - first.y) / Math.abs(first.y)) * 100 : null,
        rounds: entry.points.length,
      };
    })
    .sort((a, b) => (a.last ?? Number.POSITIVE_INFINITY) - (b.last ?? Number.POSITIVE_INFINITY));
}

export interface ChampionSwap {
  round: number;
  rows: number;
  at: string;
  decision: PromotionDecision | null;
  from: AlgorithmId | null;
  to: AlgorithmId | null;
  fromLabel: string;
  toLabel: string;
}

/** Rounds where the algorithm in service actually changed. */
export function championSwaps(history: HistoryPoint[]): ChampionSwap[] {
  const ordered = [...history].sort((a, b) => a.round - b.round);
  const swaps: ChampionSwap[] = [];
  let previous: HistoryPoint | null = null;
  for (const point of ordered) {
    if (previous && point.championId && point.championId !== previous.championId) {
      swaps.push({
        round: point.round,
        rows: point.rows,
        at: point.at,
        decision: point.decision,
        from: previous.championId,
        to: point.championId,
        fromLabel: labelOf(previous, previous.championId),
        toLabel: labelOf(point, point.championId),
      });
    }
    previous = point;
  }
  return swaps;
}

function labelOf(point: HistoryPoint, id: AlgorithmId | null): string {
  if (!id) return '—';
  return point.algorithms.find((algorithm) => algorithm.id === id)?.label ?? id;
}

/** Distinct rows values in order, for the chart's x ticks. */
export function rowTicks(history: HistoryPoint[]): number[] {
  const values = [...new Set([...history].sort((a, b) => a.round - b.round).map((point) => point.rows))];
  return values;
}
