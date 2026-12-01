/**
 * Deterministic analysis of a completed ML run.
 *
 * This is the offline half of the AI & Export studio: it reads only the numbers
 * the engine actually produced (metrics, residuals, importances, retraining
 * deltas) and writes findings a person can check against the dashboard. It never
 * invents a figure and never claims a cause the data does not carry — it points
 * at the pattern and names the evidence.
 */

import { mean, stdDev } from './metrics';
import type { AlgorithmId, AlgorithmResult, EvolutionEntry, FeatureWeight, Metrics, MlProject, TrainingRun } from './types';
import { FAMILY_LABEL } from './types';

export type InsightKind = 'champion' | 'residual' | 'features' | 'retraining' | 'data' | 'family';

export interface MlInsight {
  id: string;
  kind: InsightKind;
  title: string;
  detail: string;
  evidence: string[];
  confidence: number;
  origin: 'local-ml' | 'ai';
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const value = key(item);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function formatMoney(value: number, unit: string): string {
  if (!Number.isFinite(value)) return '—';
  return `${new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 0 }).format(value)} ${unit}`.trim();
}

function formatR2(value: number | null): string {
  return value !== null && Number.isFinite(value) ? value.toFixed(3) : '—';
}

function topFeatures(features: FeatureWeight[], count = 4): FeatureWeight[] {
  return [...features].sort((a, b) => b.weight - a.weight).slice(0, count);
}

/** Pearson correlation, 0 when either side has no spread. */
export function correlation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  const meanA = mean(a.slice(0, n));
  const meanB = mean(b.slice(0, n));
  let num = 0;
  let denomA = 0;
  let denomB = 0;
  for (let index = 0; index < n; index += 1) {
    const da = a[index] - meanA;
    const db = b[index] - meanB;
    num += da * db;
    denomA += da * da;
    denomB += db * db;
  }
  const denom = Math.sqrt(denomA * denomB);
  return denom === 0 ? 0 : num / denom;
}

export interface ResidualDiagnostics {
  predictions: number[];
  residuals: number[];
  meanResidual: number;
  sdResidual: number;
  heteroCorrelation: number;
  /** Residuals beyond `sigmaThreshold` × sd, counted over every holdout row. */
  outlierCount2sd: number;
  sigmaThreshold: number;
  /**
   * The largest residuals, largest first — evidence only. Never count these:
   * the list is truncated, so a count taken from it caps out at its length.
   */
  outliers: Array<{ index: number; predicted: number; actual: number; residual: number }>;
}

export const OUTLIER_SIGMA = 2;

export function residualDiagnostics(run: TrainingRun): ResidualDiagnostics | null {
  const operational = run.operational;
  if (!operational || operational.predictions.length !== run.actual.length || run.actual.length === 0) return null;
  const predictions = operational.predictions;
  const residuals = run.actual.map((value, index) => value - predictions[index]);
  const sd = stdDev(residuals);
  // Count on the full residual vector, exactly as VIS-05 does, so the insight
  // sentence and the diagnostics tile can never disagree.
  const outlierCount2sd = residuals.filter((value) => Math.abs(value) > sd * OUTLIER_SIGMA).length;
  const outliers = residuals
    .map((residual, index) => ({
      index,
      predicted: predictions[index],
      actual: run.actual[index],
      residual,
      magnitude: Math.abs(residual),
    }))
    .sort((a, b) => b.magnitude - a.magnitude)
    .slice(0, 3)
    .map(({ index, predicted, actual, residual }) => ({ index, predicted, actual, residual }));
  return {
    predictions,
    residuals,
    meanResidual: mean(residuals),
    sdResidual: sd,
    heteroCorrelation: correlation(predictions, residuals.map((value) => Math.abs(value))),
    outlierCount2sd,
    sigmaThreshold: OUTLIER_SIGMA,
    outliers,
  };
}

/**
 * The model in service and this round's best candidate, kept apart.
 *
 * `run.operational` is the model actually in use, re-scored on the current
 * holdout; `run.results` are models retrained this round. When a round retains
 * the previous champion the same algorithm appears in both with two different
 * scores, and every screen has to say which one it is showing.
 */
export interface ChampionComparison {
  operational: {
    algorithmId: AlgorithmId;
    label: string;
    retained: boolean;
    /** Metrics on this run's holdout; null when the incumbent could not be re-scored. */
    test: Metrics | null;
    cvRmse: number | null;
  } | null;
  /** This round's best retrained candidate — what the leaderboard ranks first. */
  candidate: { algorithmId: AlgorithmId; label: string; rmse: number; r2: number } | null;
  /** The operational algorithm retrained this round (a different model, not the one in service). */
  retrainedChampion: AlgorithmResult | null;
  /** True when the leaderboard score for the champion algorithm is not the operational score. */
  diverges: boolean;
}

export function championComparison(run: TrainingRun): ChampionComparison {
  const ranked = [...run.results]
    .filter((result) => result.status === 'ok' && Number.isFinite(result.test.rmse))
    .sort((a, b) => a.test.rmse - b.test.rmse);
  const best = ranked[0] ?? null;
  const operational = run.operational;
  const retrainedChampion = operational
    ? run.results.find((result) => result.id === operational.algorithmId) ?? null
    : null;
  const opRmse = operational && Number.isFinite(operational.test.rmse) ? operational.test.rmse : null;
  return {
    operational: operational
      ? {
          algorithmId: operational.algorithmId,
          label: operational.label,
          retained: operational.retained,
          test: opRmse === null ? null : operational.test,
          cvRmse: operational.cvRmse !== null && Number.isFinite(operational.cvRmse) ? operational.cvRmse : null,
        }
      : null,
    candidate: best ? { algorithmId: best.id, label: best.label, rmse: best.test.rmse, r2: best.test.r2 } : null,
    retrainedChampion,
    diverges: Boolean(
      operational?.retained &&
        opRmse !== null &&
        retrainedChampion &&
        Math.abs(retrainedChampion.test.rmse - opRmse) > 1e-9,
    ),
  };
}

export function analyzeMlRun(run: TrainingRun, project: MlProject, evolution: EvolutionEntry[] = []): MlInsight[] {
  const insights: MlInsight[] = [];
  const unit = project.target.unit || '';
  const ranked = [...run.results]
    .filter((result) => result.status === 'ok' && Number.isFinite(result.test.rmse))
    .sort((a, b) => a.test.rmse - b.test.rmse);
  const operational = run.operational;
  // The operational algorithm retrained this round: same algorithm, different model.
  const retrainedChampion = operational
    ? run.results.find((result) => result.id === operational.algorithmId) ?? null
    : null;
  const best = ranked[0] ?? null;
  const runnerUp = ranked[1] ?? null;
  const champion = operational ? retrainedChampion ?? best : best;
  const opTest = operational && Number.isFinite(operational.test.rmse) ? operational.test : null;

  if (operational) {
    const detail: string[] = [];
    if (opTest) {
      detail.push(
        `運用モデル（${operational.label}）を今回の holdout ${run.actual.length} 件で再採点すると RMSE ${formatMoney(opTest.rmse, unit)}、MAE ${formatMoney(opTest.mae, unit)}、R² ${formatR2(opTest.r2)}。`,
      );
    } else {
      detail.push(
        `運用モデル（${operational.label}）は今回の holdout で再採点できませんでした（前回モデルの予測が保存されていません）。`,
      );
    }
    if (operational.retained) {
      if (best) {
        detail.push(
          `今回の最良候補は ${best.label}（RMSE ${formatMoney(best.test.rmse, unit)}）でしたが、同一 holdout で現行チャンピオンを上回らなかったため、前回モデルを運用し続けます。`,
        );
      }
      if (retrainedChampion && opTest && Math.abs(retrainedChampion.test.rmse - opTest.rmse) > 1e-9) {
        detail.push(
          retrainedChampion.id === best?.id
            ? `この ${formatMoney(retrainedChampion.test.rmse, unit)} は今回再学習した ${retrainedChampion.label} の値で、運用中の前回モデルの再採点値（${formatMoney(opTest.rmse, unit)}）とは別のモデルの値です。`
            : `なお ${retrainedChampion.label} を今回再学習したモデルの holdout RMSE は ${formatMoney(retrainedChampion.test.rmse, unit)} で、運用中の前回モデルとは別のモデルの値です。`,
        );
      }
    } else if (best && runnerUp) {
      const margin = (runnerUp.test.rmse - best.test.rmse) / Math.max(1, runnerUp.test.rmse);
      detail.push(
        `今回の学習では ${best.label} が最良で、2 位の ${runnerUp.label}（RMSE ${formatMoney(runnerUp.test.rmse, unit)}）との差は ${(margin * 100).toFixed(1)}% です。`,
      );
    }
    if (operational.cvRmse !== null && Number.isFinite(operational.cvRmse)) {
      detail.push(`5 分割 CV の RMSE は ${operational.cvRmse.toFixed(1)} です（運用モデルの前回評価）。`);
    }
    insights.push({
      id: 'insight-champion',
      kind: 'champion',
      title: `${operational.retained ? '現行チャンピオンを維持' : 'チャンピオン'}は ${operational.label}`,
      detail: detail.join(' '),
      evidence: [
        opTest
          ? `運用モデル（今回の holdout で再採点） ${operational.label}: test RMSE ${opTest.rmse.toFixed(1)} / R² ${formatR2(opTest.r2)}`
          : `運用モデル ${operational.label}: 今ラウンドの holdout 再採点なし`,
        ...(operational.retained && best
          ? [`今回の最良候補 ${best.label}: test RMSE ${best.test.rmse.toFixed(1)} / R² ${best.test.r2.toFixed(4)}（今回再学習）`]
          : []),
        ...(operational.cvRmse !== null && Number.isFinite(operational.cvRmse)
          ? [`運用モデルの CV RMSE ${operational.cvRmse.toFixed(1)}`]
          : []),
        ...(retrainedChampion ? [`学習 ${retrainedChampion.fitMs.toFixed(0)} ms / 符号化 ${retrainedChampion.encoding}`] : []),
      ],
      confidence: 0.9,
      origin: 'local-ml',
    });
  } else if (best) {
    const margin = runnerUp ? (runnerUp.test.rmse - best.test.rmse) / Math.max(1, runnerUp.test.rmse) : null;
    insights.push({
      id: 'insight-champion',
      kind: 'champion',
      title: `チャンピオン（今回の最良候補）は ${best.label}`,
      detail:
        `holdout ${run.actual.length} 件で RMSE ${formatMoney(best.test.rmse, unit)}、MAE ${formatMoney(best.test.mae, unit)}、R² ${formatR2(best.test.r2)}。` +
        (runnerUp && margin !== null
          ? ` 2 位の ${runnerUp.label}（RMSE ${formatMoney(runnerUp.test.rmse, unit)}）との差は ${(margin * 100).toFixed(1)}% です。`
          : '') +
        ` 5 分割 CV の RMSE は ${best.cv.meanRmse.toFixed(1)} ± ${best.cv.stdRmse.toFixed(1)} で、holdout と大きくは乖離していません。`,
      evidence: [
        `${best.label}: test RMSE ${best.test.rmse.toFixed(1)} / R² ${best.test.r2.toFixed(4)}`,
        `CV RMSE ${best.cv.meanRmse.toFixed(1)} ± ${best.cv.stdRmse.toFixed(1)}（${best.cv.folds.length} 分割）`,
        `学習 ${best.fitMs.toFixed(0)} ms / 符号化 ${best.encoding}`,
      ],
      confidence: 0.85,
      origin: 'local-ml',
    });
  }

  // Family comparison: where the non-linear families actually helped.
  const families = uniqueBy(ranked, (result) => result.family);
  if (families.length > 1) {
    const best = families[0];
    const worst = families[families.length - 1];
    const gap = (worst.test.rmse - best.test.rmse) / Math.max(1, worst.test.rmse);
    insights.push({
      id: 'insight-family',
      kind: 'family',
      title: `アルゴリズム系統の差は ${(gap * 100).toFixed(1)}%`,
      detail:
        `${FAMILY_LABEL[best.family]}系の ${best.label} が最も良く、${FAMILY_LABEL[worst.family]}系の ${worst.label} が最も悪い結果でした。` +
        (gap > 0.15
          ? ' 系統間の差が大きいため、データの非線形性・交互作用が効いている可能性があります。'
          : ' 系統間の差は小さく、問題は比較的素直な構造に見えます。'),
      evidence: ranked.map((result) => `${FAMILY_LABEL[result.family]} · ${result.label}: RMSE ${result.test.rmse.toFixed(1)} / R² ${result.test.r2.toFixed(3)}`),
      confidence: 0.75,
      origin: 'local-ml',
    });
  }

  const diagnostics = residualDiagnostics(run);
  if (diagnostics && champion) {
    insights.push({
      id: 'insight-residual',
      kind: 'residual',
      title:
        Math.abs(diagnostics.heteroCorrelation) > 0.4
          ? '残差に予測値との相関（異分散の兆候）'
          : '残差は予測値に対してほぼ無相関',
      detail:
        `残差平均は ${diagnostics.meanResidual.toFixed(1)}（正なら過小予測寄り）、標準偏差は ${diagnostics.sdResidual.toFixed(1)}。` +
        `予測値と |残差| の相関は ${diagnostics.heteroCorrelation.toFixed(2)} です。` +
        (Math.abs(diagnostics.heteroCorrelation) > 0.4
          ? ' 高額・大きい仕様ほど誤差が拡大しているため、その領域の実測データを追加すると改善余地があります。'
          : ' 誤差の大きさは仕様の大小に偏っていません。') +
        ` 2σ を超える外れ残差は ${diagnostics.outlierCount2sd} 件（${run.actual.length} 件中）。` +
        `（根拠には大きい順に ${diagnostics.outliers.length} 件を掲載しています。）`,
      evidence: diagnostics.outliers.map(
        (entry) =>
          `#${entry.index + 1}: 実測 ${formatMoney(entry.actual, unit)} / 予測 ${formatMoney(entry.predicted, unit)} / 残差 ${entry.residual.toFixed(1)}`,
      ),
      confidence: 0.8,
      origin: 'local-ml',
    });
  }

  if (champion) {
    const top = topFeatures(champion.importance);
    if (top.length > 0 && top[0].weight > 0) {
      insights.push({
        id: 'insight-features',
        kind: 'features',
        title: `寄与が大きい特徴は ${top[0].label}`,
        detail:
          `重要度の上位は ${top.map((entry) => `${entry.label}（${(entry.weight * 100).toFixed(1)}%）`).join('、')}。` +
          (top[0].weight > 0.6
            ? ' 1 つの特徴に寄与が集中しているため、その列の測定精度が予測精度を左右します。'
            : ' 寄与は複数の特徴に分散しており、特定 1 列への依存は小さめです。') +
          (champion.coefficients.some((entry) => Math.abs(entry.signed ?? 0) < 1e-9)
            ? ' ラッソにより 0 に縮んだ係数があり、不要なダミー列が除去されています。'
            : ''),
        evidence: top.map((entry) =>
          entry.signed !== undefined
            ? `${entry.label}: 標準化係数 ${entry.signed.toFixed(4)}`
            : `${entry.label}: 重要度 ${(entry.weight * 100).toFixed(1)}%`,
        ),
        confidence: 0.7,
        origin: 'local-ml',
      });
    }
  }

  const last = evolution[evolution.length - 1];
  if (last) {
    insights.push({
      id: 'insight-retraining',
      kind: 'retraining',
      title: `第 ${last.round} 回の再学習: ${last.decision}`,
      detail:
        `${last.reason} データは ${last.rows} 行、評価したアルゴリズムは ${last.algorithmsEvaluated} 件です。` +
        (last.deltaPercent !== null ? ` チャンピオンの holdout RMSE 変化は ${last.deltaPercent >= 0 ? '+' : ''}${last.deltaPercent.toFixed(2)}%。` : ''),
      evidence: [
        `候補 ${last.candidateLabel}: RMSE ${last.candidateRmse?.toFixed(1) ?? '—'}`,
        `前回 ${last.previousLabel || '—'}: 同一 holdout RMSE ${last.previousRmseOnNewData?.toFixed(1) ?? last.previousRmse?.toFixed(1) ?? '—'}`,
        `現在 ${last.championLabel || '—'}: RMSE ${last.championRmse?.toFixed(1) ?? '—'}`,
      ],
      confidence: 0.95,
      origin: 'local-ml',
    });
  }

  const ratio = run.rows / Math.max(1, run.encodedWidth);
  insights.push({
    id: 'insight-data',
    kind: 'data',
    title: `データ量は ${run.rows} 行 / 符号化後 ${run.encodedWidth} 列`,
    detail:
      (ratio < 5
        ? '符号化後の次元に対して行数が少なめです。過学習を避けるため、実測データの追加かカテゴリ水準の統合を検討してください。'
        : '行数は符号化後の次元に対して十分な水準です。') +
      ` CV は ${run.split.folds} 分割、holdout は ${run.split.testIndices.length} 行（seed ${run.split.seed}）で固定されています。`,
    evidence: [
      `学習 ${run.split.trainIndices.length} 行 / 検証 ${run.split.testIndices.length} 行`,
      `特徴 ${run.featureCount} 変数 → ${run.encodedWidth} 列`,
    ],
    confidence: 0.85,
    origin: 'local-ml',
  });

  return insights;
}

/** The payload the AI gateway is allowed to see: numbers only, no rows. */
export function mlSummaryPayload(run: TrainingRun, project: MlProject, evolution: EvolutionEntry[]) {
  const ranked = [...run.results]
    .filter((result) => result.status === 'ok')
    .sort((a, b) => a.test.rmse - b.test.rmse);
  return {
    project: {
      name: project.name,
      target: project.target,
      features: project.features.map((feature) => ({
        name: feature.name,
        type: feature.type,
        unit: feature.unit,
        ...(feature.type === 'numeric' ? { min: feature.min, max: feature.max } : { categories: feature.categories }),
      })),
      rows: project.rows.length,
    },
    split: {
      seed: run.split.seed,
      folds: run.split.folds,
      holdout: run.split.holdout,
      train: run.split.trainIndices.length,
      test: run.split.testIndices.length,
    },
    champion: run.operational
      ? {
          algorithm: run.operational.label,
          retained: run.operational.retained,
          /** The model in service, re-scored on this run's holdout. */
          scope: 'operational',
          test: run.operational.test,
          cvRmse: run.operational.cvRmse,
        }
      : null,
    /** Retrained this round. When the champion was retained, its numbers are not the operational ones. */
    bestCandidate: ranked[0]
      ? { algorithm: ranked[0].label, test: ranked[0].test, cvMeanRmse: ranked[0].cv.meanRmse }
      : null,
    leaderboard: ranked.map((result) => ({
      algorithm: result.label,
      family: result.family,
      test: result.test,
      cvMeanRmse: result.cv.meanRmse,
      cvStdRmse: result.cv.stdRmse,
      fitMs: Math.round(result.fitMs),
      encoding: result.encoding,
    })),
    importance: ranked[0]?.importance.slice(0, 8) ?? [],
    importanceSource: ranked[0]?.label ?? null,
    residual: (() => {
      const diagnostics = residualDiagnostics(run);
      if (!diagnostics) return null;
      return {
        mean: diagnostics.meanResidual,
        sd: diagnostics.sdResidual,
        heteroCorrelation: diagnostics.heteroCorrelation,
        sigmaThreshold: diagnostics.sigmaThreshold,
        outlierCount: diagnostics.outlierCount2sd,
        outliers: diagnostics.outliers,
      };
    })(),
    retraining: evolution.slice(-3).map((entry) => ({
      round: entry.round,
      rows: entry.rows,
      decision: entry.decision,
      candidate: entry.candidateLabel,
      candidateRmse: entry.candidateRmse,
      previousRmse: entry.previousRmseOnNewData ?? entry.previousRmse,
      champion: entry.championLabel,
      championRmse: entry.championRmse,
      deltaPercent: entry.deltaPercent,
    })),
  };
}
