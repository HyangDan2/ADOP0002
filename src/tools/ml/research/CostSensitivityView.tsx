import { useMemo, useState } from 'react';
import { useMl } from '../../../state/MlProvider';
import { EmptyHint } from '../../../components/ui';
import { Panel, formatMetric } from '../shared';
import {
  categoricalPartialDependence,
  championOf,
  holdoutRows,
  numericPartialDependence,
  permutationImportance,
  quantile,
} from '../../../engine/ml/viz';
import type { FeatureSpec } from '../../../engine/ml/types';
import {
  BoxPlotChart,
  CategoryPdpChart,
  ChartFrame,
  Glossary,
  HBarChart,
  MetricSeg,
  PdpChart,
  colorForAlgorithm,
  fmt,
} from './vizKit';

type ImportanceMode = 'rmse' | 'mae';

/**
 * VIS-03 Cost Sensitivity — what the champion actually reacts to.
 *
 * Permutation importance is measured by re-scoring the champion on holdout rows
 * with one column shuffled; PDP sweeps a single column and averages the real
 * predictions. Both are model-agnostic and computed here, not estimated.
 */
export function CostSensitivityView() {
  const { project, run, train, training } = useMl();
  const [mode, setMode] = useState<ImportanceMode>('rmse');
  const [repeats, setRepeats] = useState(5);
  const [pdpFeature, setPdpFeature] = useState<string | null>(null);
  const [catFeature, setCatFeature] = useState<string | null>(null);

  const champion = useMemo(() => championOf(run), [run]);
  const rows = useMemo(() => (project && run ? holdoutRows(project, run) : []), [project, run]);

  const permutation = useMemo(() => {
    if (!project || !champion || rows.length < 2) return null;
    return permutationImportance(project, champion, rows, { repeats, seed: project.seed, metric: mode });
  }, [project, champion, rows, repeats, mode]);

  const numericFeatures = useMemo<FeatureSpec[]>(
    () => (project?.features ?? []).filter((spec) => spec.type === 'numeric'),
    [project],
  );
  const categoricalFeatures = useMemo<FeatureSpec[]>(
    () => (project?.features ?? []).filter((spec) => spec.type === 'categorical'),
    [project],
  );

  const activePdpFeature = pdpFeature ?? numericFeatures[0]?.id ?? null;
  const activeCatFeature = catFeature ?? categoricalFeatures[0]?.id ?? null;

  const pdp = useMemo(() => {
    if (!project || !champion || !activePdpFeature) return null;
    return numericPartialDependence(project, champion, rows, activePdpFeature, { gridSize: 24 });
  }, [project, champion, rows, activePdpFeature]);

  const categoricalPdp = useMemo(() => {
    if (!project || !champion || !activeCatFeature) return null;
    return categoricalPartialDependence(project, champion, rows, activeCatFeature);
  }, [project, champion, rows, activeCatFeature]);

  const categoryDistribution = useMemo(() => {
    if (!project || !activeCatFeature) return null;
    const spec = project.features.find((entry) => entry.id === activeCatFeature);
    if (!spec) return null;
    const source = rows.length > 0 ? rows : project.rows;
    const groups = new Map<string, number[]>();
    for (const row of source) {
      const level = String(row.values[spec.id] ?? '(未設定)');
      const bucket = groups.get(level) ?? [];
      bucket.push(row.y);
      groups.set(level, bucket);
    }
    const items = [...groups.entries()]
      .map(([label, values]) => ({
        label,
        count: values.length,
        min: Math.min(...values),
        q1: quantile(values, 0.25),
        median: quantile(values, 0.5),
        q3: quantile(values, 0.75),
        max: Math.max(...values),
        points: values,
      }))
      .sort((a, b) => b.median - a.median);
    return { spec, items, source: rows.length > 0 ? 'holdout' : 'project' };
  }, [project, activeCatFeature, rows]);

  const native = useMemo(() => {
    if (!run?.championId) return [];
    const result = run.results.find((entry) => entry.id === run.championId);
    return result?.importance ?? [];
  }, [run]);

  if (!project) return null;
  if (!run) return <EmptyHint title="学習がまだです">学習後に、モデルがどの変数に反応しているかを実測します。</EmptyHint>;

  if (!champion) {
    return (
      <Panel title="感度分析には再学習が必要です" subtitle="保存済みの評価サマリーだけでは、モデルを再採点できません。">
        <p className="ml-hint">
          Permutation Importance と PDP は、このセッションに読み込まれたモデルで holdout 行を再予測して測ります。再学習すると利用できます。
        </p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void train()}
          disabled={training.active || project.rows.length < 12}
          data-testid="vis-sensitivity-retrain"
        >
          {training.active ? '学習中…' : '再学習して分析する'}
        </button>
      </Panel>
    );
  }

  const unit = project.target.unit;

  return (
    <>
      <Glossary
        items={[
          {
            term: 'Permutation Importance',
            body: '1 列だけ値をシャッフルして holdout を再予測し、誤差の増加量を測る。増加が大きい列ほどモデルが依存している。',
          },
          {
            term: 'PDP（偏依存）',
            body: '1 変数だけを動かし、他の変数は実測のままにして平均予測を描く。曲線の傾きが大きい区間ほどコストへの影響が大きい。',
          },
          { term: '帯', body: '行ごとの予測の 10–90 パーセンタイル。ばらつきが大きい区間は、その仕様の推定が不安定です。' },
          { term: '外挿', body: '観測した範囲の外側。モデルの答えは根拠が薄いので、VIS-04 では斜線で示します。' },
        ]}
      />

      <Panel
        title="Permutation Importance（実測）"
        subtitle={`${run.operational?.label ?? 'チャンピオン'} を holdout ${rows.length} 行で再採点し、1 列ずつシャッフルして誤差増加を測りました。`}
        actions={
          <>
            <MetricSeg
              value={mode}
              ariaLabel="誤差指標"
              onChange={(next) => setMode(next)}
              options={[
                { value: 'rmse', label: 'RMSE' },
                { value: 'mae', label: 'MAE' },
              ]}
            />
            <div className="seg" role="group" aria-label="試行回数">
              {[3, 5, 10].map((count) => (
                <button
                  key={count}
                  type="button"
                  aria-pressed={repeats === count}
                  onClick={() => setRepeats(count)}
                  data-testid={`vis-perm-repeats-${count}`}
                >
                  ×{count}
                </button>
              ))}
            </div>
          </>
        }
        testId="vis-sensitivity-importance"
      >
        {permutation ? (
          <>
            <ChartFrame title="変数別の誤差増加" testId="vis-perm-chart">
              <HBarChart
                bars={permutation.entries.map((entry) => ({
                  id: entry.featureId,
                  label: entry.name,
                  value: entry.delta,
                  color: colorForAlgorithm(run.championId ?? 'boosting'),
                  note: `${entry.type === 'numeric' ? '数値' : 'カテゴリ'} · ${entry.deltaPercent.toFixed(1)}%`,
                }))}
                valueLabel={`シャッフル時の ${mode === 'mae' ? 'MAE' : 'RMSE'} 増加${unit ? ` (${unit})` : ''}`}
                format={(value) => fmt(value)}
                testId="vis-perm-bars"
                labelWidth={170}
              />
            </ChartFrame>
            <div className="ml-table-scroll">
              <table className="ml-table">
                <thead>
                  <tr>
                    <th>変数</th>
                    <th>型</th>
                    <th className="num">基準 {mode.toUpperCase()}</th>
                    <th className="num">シャッフル後</th>
                    <th className="num">増加</th>
                    <th className="num">増加率</th>
                    <th className="num">ばらつき σ</th>
                    <th className="num">試行</th>
                    <th className="num">モデル内部重要度</th>
                  </tr>
                </thead>
                <tbody>
                  {permutation.entries.map((entry) => {
                    const nativeWeight = native.find((item) => item.label.startsWith(entry.name))?.weight ?? null;
                    return (
                      <tr key={entry.featureId} data-testid={`vis-perm-row-${entry.featureId}`}>
                        <td>
                          <b>{entry.name}</b>
                          {entry.unit ? <span className="ml-sub"> ({entry.unit})</span> : null}
                        </td>
                        <td>{entry.type === 'numeric' ? '数値' : 'カテゴリ'}</td>
                        <td className="num">{formatMetric(entry.baseline)}</td>
                        <td className="num">{formatMetric(entry.shuffled)}</td>
                        <td className="num">{formatMetric(entry.delta)}</td>
                        <td className="num">{entry.deltaPercent >= 0 ? '+' : '−'}{Math.abs(entry.deltaPercent).toFixed(1)}%</td>
                        <td className="num">{formatMetric(entry.sd)}</td>
                        <td className="num">{entry.repeats}</td>
                        <td className="num">{nativeWeight === null ? '—' : `${(nativeWeight * 100).toFixed(1)}%`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="ml-hint">
              基準 {mode.toUpperCase()} {formatMetric(permutation.baseline.rmse)} · 試行 {permutation.repeats} 回 · seed {permutation.seed}。
              増加が 0 付近の変数は、このモデルではほぼ使われていません（モデル内部重要度と食い違う場合、その重要度は分割の副産物です）。
            </p>
          </>
        ) : (
          <EmptyHint title="重要度を計算できません">holdout 行が不足しています。データを追加して再学習してください。</EmptyHint>
        )}
      </Panel>

      {numericFeatures.length > 0 ? (
        <Panel
          title="Partial Dependence（数値変数）"
          subtitle="1 変数だけを動かし、他の変数は実測のままにして平均予測を描きます。"
          actions={
            <select
              value={activePdpFeature ?? ''}
              onChange={(event) => setPdpFeature(event.target.value)}
              data-testid="vis-pdp-feature"
              aria-label="PDP の変数"
            >
              {numericFeatures.map((spec) => (
                <option key={spec.id} value={spec.id}>
                  {spec.name}
                </option>
              ))}
            </select>
          }
          testId="vis-sensitivity-pdp"
        >
          {pdp ? (
            <>
              <ChartFrame
                title={`${pdp.name} の偏依存${unit ? ` (${unit})` : ''}`}
                testId="vis-pdp-chart"
                caption={`グリッドは観測範囲 ${fmt(pdp.observed.min, 1)}–${fmt(pdp.observed.max, 1)}。平均予測の変化幅は ${fmt(
                  Math.max(...pdp.points.map((point) => point.mean)) - Math.min(...pdp.points.map((point) => point.mean)),
                )} ${unit}。`}
              >
                <PdpChart
                  points={pdp.points}
                  baselineMean={pdp.baselineMean}
                  xLabel={`${pdp.name}${pdp.unit ? ` (${pdp.unit})` : ''}`}
                  yLabel={`平均予測 ${project.target.name}`}
                  testId="vis-pdp-plot"
                />
              </ChartFrame>
              <div className="viz-legend-row">
                <span className="viz-key">
                  <i className="viz-key-line" aria-hidden="true" /> 平均予測
                </span>
                <span className="viz-key">
                  <i className="viz-key-band" aria-hidden="true" /> 10–90 パーセンタイル
                </span>
                <span className="viz-key">
                  <i className="viz-key-rug" aria-hidden="true" /> 実測の分布
                </span>
                <span className="viz-key">
                  <i className="viz-key-threshold" aria-hidden="true" /> 全体平均 {formatMetric(pdp.baselineMean)}
                </span>
              </div>
            </>
          ) : (
            <EmptyHint title="PDP を計算できません">数値変数と holdout 行が必要です。</EmptyHint>
          )}
        </Panel>
      ) : null}

      {categoricalFeatures.length > 0 ? (
        <div className="ml-chart-grid">
          <Panel
            title="カテゴリ別コスト分布"
            subtitle="実測コストのばらつき。箱は IQR、太線は中央値、ひげは最小–最大。"
            actions={
              <select
                value={activeCatFeature ?? ''}
                onChange={(event) => setCatFeature(event.target.value)}
                data-testid="vis-cat-feature"
                aria-label="カテゴリ変数"
              >
                {categoricalFeatures.map((spec) => (
                  <option key={spec.id} value={spec.id}>
                    {spec.name}
                  </option>
                ))}
              </select>
            }
            testId="vis-cat-distribution"
          >
            {categoryDistribution ? (
              <ChartFrame title={`${categoryDistribution.spec.name} 別の実測 ${project.target.name}`} testId="vis-cat-box">
                <BoxPlotChart
                  items={categoryDistribution.items}
                  xLabel={`実測 ${project.target.name}${unit ? ` (${unit})` : ''} · ${categoryDistribution.source === 'holdout' ? 'holdout' : '全行'}`}
                  testId="vis-cat-boxplot"
                  format={(value) => fmt(value, 0)}
                />
              </ChartFrame>
            ) : (
              <EmptyHint title="分布を作れません">データが不足しています。</EmptyHint>
            )}
          </Panel>

          <Panel
            title="カテゴリ別の平均予測"
            subtitle="other の変数は実測のまま。予測のひげは行ごとの 10–90 パーセンタイル。"
            testId="vis-cat-pdp"
          >
            {categoricalPdp ? (
              <ChartFrame title={`${categoricalPdp.name} 水準別の平均予測`} testId="vis-cat-pdp-chart">
                <CategoryPdpChart
                  points={categoricalPdp.points}
                  baselineMean={categoricalPdp.baselineMean}
                  yLabel={`平均予測 ${project.target.name}`}
                  testId="vis-cat-pdp-plot"
                />
              </ChartFrame>
            ) : (
              <EmptyHint title="水準別予測を作れません">データが不足しています。</EmptyHint>
            )}
          </Panel>
        </div>
      ) : null}
    </>
  );
}
