/**
 * Continuous retraining and champion promotion.
 *
 * A retraining round is not just "fit again": the new best candidate has to earn
 * the operational slot. It is compared against the current champion *on this
 * round's holdout* (the old champion is re-scored on rows it has never seen), and
 * only a real improvement promotes it. If the round's models all fail, the
 * previous champion stays in service and the round is recorded as FAILED rather
 * than silently producing a worse predictor.
 */

import { metricsFor, rmse } from './metrics';
import { runBenchmark, type BenchmarkOptions } from './trainer';
import type {
  EvolutionEntry,
  FittedChampion,
  MlProject,
  PromotionDecision,
  TrainingRun,
} from './types';
import { nowIso } from './schema';

/** A candidate must beat the incumbent by this relative margin to take over. */
export const PROMOTION_MARGIN = 0.0005;

export interface PromotionInput {
  candidateRmse: number | null;
  candidateLabel: string;
  /** Previous champion re-evaluated on the current holdout, when its model exists. */
  previousRmseOnNewData: number | null;
  /** Previous champion's recorded holdout RMSE (a different holdout). */
  previousRmse: number | null;
}

export interface PromotionOutcome {
  decision: PromotionDecision;
  reason: string;
  baselineRmse: number | null;
}

export function decidePromotion(input: PromotionInput): PromotionOutcome {
  const { candidateRmse, previousRmseOnNewData, previousRmse, candidateLabel } = input;
  if (candidateRmse === null || !Number.isFinite(candidateRmse)) {
    return {
      decision: 'FAILED',
      reason: '今回の学習で有効なモデルが 1 つも得られませんでした。現行チャンピオンを維持します。',
      baselineRmse: previousRmseOnNewData ?? previousRmse,
    };
  }
  const baseline = previousRmseOnNewData ?? previousRmse;
  if (baseline === null || !Number.isFinite(baseline)) {
    return {
      decision: 'PROMOTED',
      reason: `初回の運用チャンピオンとして ${candidateLabel} を採用しました（holdout RMSE ${candidateRmse.toFixed(1)}）。`,
      baselineRmse: null,
    };
  }
  if (candidateRmse < baseline * (1 - PROMOTION_MARGIN)) {
    return {
      decision: 'PROMOTED',
      reason: `${candidateLabel} が現行チャンピオンを同一 holdout で上回ったため昇格しました（RMSE ${baseline.toFixed(1)} → ${candidateRmse.toFixed(1)}）。`,
      baselineRmse: baseline,
    };
  }
  return {
    decision: 'RETAINED_PREVIOUS',
    reason: `今回の最良候補 ${candidateLabel} は現行チャンピオンを上回りませんでした（RMSE ${baseline.toFixed(1)} → ${candidateRmse.toFixed(1)}）。現行チャンピオンを維持します。`,
    baselineRmse: baseline,
  };
}

export interface RetrainOutcome {
  run: TrainingRun;
  entry: EvolutionEntry;
  decision: PromotionDecision;
  /** Model now in operation (null when nothing could be fitted at all). */
  champion: FittedChampion | null;
}

function bestCandidate(run: TrainingRun) {
  return (
    [...run.results]
      .filter((result) => result.status === 'ok' && Number.isFinite(result.test.rmse))
      .sort((a, b) => a.test.rmse - b.test.rmse)[0] ?? null
  );
}

/**
 * Apply the promotion rule to a finished benchmark run. Split from the fitting
 * so the UI can run algorithms one per turn and still make the same decision the
 * synchronous `retrainProject` makes.
 */
export function finalizeRetraining(project: MlProject, run: TrainingRun, previous: TrainingRun | null): RetrainOutcome {
  const candidate = bestCandidate(run);
  const previousId = previous?.championId ?? null;
  const previousResult = previousId ? previous?.results.find((result) => result.id === previousId) ?? null : null;
  const previousModel = previousId ? previous?.champions?.[previousId] ?? null : null;

  let previousRmseOnNewData: number | null = null;
  let previousPredictions: number[] | null = null;
  if (previousModel && previousId) {
    // The incumbent must stay reachable for inference even when this round
    // produced no holdout to re-score it on.
    run.champions = { ...run.champions, [previousId]: previousModel };
  }
  if (previousModel && run.actual.length > 0 && run.split.testIndices.length > 0) {
    try {
      const testRows = run.split.testIndices.map((index) => project.rows[index]);
      previousPredictions = previousModel.model.predict(previousModel.encoder.transform(testRows));
      if (previousPredictions.length === run.actual.length) {
        previousRmseOnNewData = rmse(run.actual, previousPredictions);
      }
    } catch {
      previousRmseOnNewData = null;
      previousPredictions = null;
    }
  }

  const outcome = decidePromotion({
    candidateRmse: candidate ? candidate.test.rmse : null,
    candidateLabel: candidate?.label ?? '候補なし',
    previousRmseOnNewData,
    // A stored summary carries an RMSE from a *different* holdout. Comparing
    // against it would be apples to oranges, so it only counts when the fitted
    // incumbent is still in memory to be re-scored above.
    previousRmse: previousModel && previousResult ? previousResult.test.rmse : null,
  });

  let championModel: FittedChampion | null = null;

  if (outcome.decision === 'PROMOTED' && candidate) {
    championModel = run.champions[candidate.id] ?? null;
    run.championId = candidate.id;
    run.operational = {
      algorithmId: candidate.id,
      label: candidate.label,
      predictions: candidate.testPredictions,
      test: candidate.test,
      cvRmse: candidate.cv.meanRmse,
      retained: false,
    };
  } else if (previousModel && previousId) {
    championModel = previousModel;
    run.championId = previousId;
    run.operational = {
      algorithmId: previousId,
      label: previousModel.label,
      predictions: previousPredictions ?? [],
      test:
        previousPredictions && previousPredictions.length === run.actual.length
          ? metricsFor(run.actual, previousPredictions)
          : { n: run.actual.length, mae: Number.NaN, rmse: previousRmseOnNewData ?? Number.NaN, r2: Number.NaN },
      cvRmse: previousResult?.cv.meanRmse ?? null,
      retained: true,
    };
  } else if (candidate) {
    // No incumbent model object survives a reload; the new best is adopted.
    championModel = run.champions[candidate.id] ?? null;
    run.championId = candidate.id;
    run.operational = {
      algorithmId: candidate.id,
      label: candidate.label,
      predictions: candidate.testPredictions,
      test: candidate.test,
      cvRmse: candidate.cv.meanRmse,
      retained: false,
    };
  }

  const championMetrics = run.operational?.test ?? null;
  const championResult = run.championId ? run.results.find((result) => result.id === run.championId) ?? null : null;
  const baseline = outcome.baselineRmse;
  const finalRmse = championMetrics && Number.isFinite(championMetrics.rmse) ? championMetrics.rmse : null;
  const deltaRmse =
    outcome.decision === 'PROMOTED' && baseline !== null && finalRmse !== null ? finalRmse - baseline : 0;
  const deltaPercent = baseline && baseline !== 0 && finalRmse !== null ? ((finalRmse - baseline) / baseline) * 100 : null;

  const entry: EvolutionEntry = {
    id: `evo_${run.round}_${Date.now().toString(36)}`,
    round: run.round,
    at: nowIso(),
    rows: project.rows.length,
    decision: outcome.decision,
    candidateAlgorithm: candidate?.id ?? null,
    candidateLabel: candidate?.label ?? '候補なし',
    candidateRmse: candidate ? candidate.test.rmse : null,
    candidateR2: candidate ? candidate.test.r2 : null,
    previousAlgorithm: previousId,
    previousLabel: previousModel?.label ?? previousResult?.label ?? '',
    previousRmse: previousResult ? previousResult.test.rmse : null,
    previousRmseOnNewData,
    deltaRmse: Number.isFinite(deltaRmse) ? deltaRmse : null,
    deltaPercent: deltaPercent !== null && Number.isFinite(deltaPercent) ? deltaPercent : null,
    championAlgorithm: run.championId,
    championLabel: championResult?.label ?? championModel?.label ?? '',
    championRmse: finalRmse,
    championR2: championMetrics && Number.isFinite(championMetrics.r2) ? championMetrics.r2 : null,
    championCvRmse: run.operational?.cvRmse ?? null,
    algorithmsEvaluated: run.results.filter((result) => result.status === 'ok').length,
    reason: outcome.reason,
  };

  return { run, entry, decision: outcome.decision, champion: championModel };
}

export interface RetrainOptions extends BenchmarkOptions {
  previous?: TrainingRun | null;
}

/** Synchronous retraining: fit everything, then apply the promotion rule. */
export function retrainProject(project: MlProject, options: RetrainOptions = {}): RetrainOutcome {
  const previous = options.previous ?? null;
  const round = (previous?.round ?? 0) + 1;
  const run = runBenchmark(project, { ...options, round });
  return finalizeRetraining(project, run, previous);
}
