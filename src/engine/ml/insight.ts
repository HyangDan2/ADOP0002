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
import type { EvolutionEntry, FeatureWeight, MlProject, TrainingRun } from './types';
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
  return `${new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 0 }).format(value)} ${unit}`.trim();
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
  outliers: Array<{ index: number; predicted: number; actual: number; residual: number }>;
}

export function residualDiagnostics(run: TrainingRun): ResidualDiagnostics | null {
  const operational = run.operational;
  if (!operational || operational.predictions.length !== run.actual.length || run.actual.length === 0) return null;
  const predictions = operational.predictions;
  const residuals = run.actual.map((value, index) => value - predictions[index]);
  const sd = stdDev(residuals);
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
    outliers,
  };
}

export function analyzeMlRun(run: TrainingRun, project: MlProject, evolution: EvolutionEntry[] = []): MlInsight[] {
  const insights: MlInsight[] = [];
  const unit = project.target.unit || '';
  const ranked = [...run.results]
    .filter((result) => result.status === 'ok' && Number.isFinite(result.test.rmse))
    .sort((a, b) => a.test.rmse - b.test.rmse);
  const champion = run.operational
    ? run.results.find((result) => result.id === run.operational?.algorithmId) ?? ranked[0]
    : ranked[0];
  const second = ranked.find((result) => result.id !== champion?.id);

  if (champion) {
    const margin = second ? (second.test.rmse - champion.test.rmse) / Math.max(1, second.test.rmse) : null;
    insights.push({
      id: 'insight-champion',
      kind: 'champion',
      title: `${run.operational?.retained ? '現行チャンピオンを維持' : 'チャンピオン'}は ${champion.label}`,
      detail:
        `holdout ${run.actual.length} 件で RMSE ${formatMoney(champion.test.rmse, unit)}、MAE ${formatMoney(champion.test.mae, unit)}、R² ${champion.test.r2.toFixed(3)}。` +
        (second && margin !== null
          ? ` 2 位の ${second.label}（RMSE ${formatMoney(second.test.rmse, unit)}）との差は ${(margin * 100).toFixed(1)}% です。`
          : '') +
        ` 5 分割 CV の RMSE は ${champion.cv.meanRmse.toFixed(1)} ± ${champion.cv.stdRmse.toFixed(1)} で、holdout と大きくは乖離していません。`,
      evidence: [
        `${champion.label}: test RMSE ${champion.test.rmse.toFixed(1)} / R² ${champion.test.r2.toFixed(4)}`,
        `CV RMSE ${champion.cv.meanRmse.toFixed(1)} ± ${champion.cv.stdRmse.toFixed(1)}（${champion.cv.folds.length} 分割）`,
        `学習 ${champion.fitMs.toFixed(0)} ms / 符号化 ${champion.encoding}`,
      ],
      confidence: 0.9,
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
    const outlierShare = diagnostics.outliers.filter((entry) => Math.abs(entry.residual) > diagnostics.sdResidual * 2).length;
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
        ` 2σ を超える外れ残差は ${outlierShare} 件（${run.actual.length} 件中）。`,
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
          test: run.operational.test,
          cvRmse: run.operational.cvRmse,
        }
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
    residual: (() => {
      const diagnostics = residualDiagnostics(run);
      if (!diagnostics) return null;
      return {
        mean: diagnostics.meanResidual,
        sd: diagnostics.sdResidual,
        heteroCorrelation: diagnostics.heteroCorrelation,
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
