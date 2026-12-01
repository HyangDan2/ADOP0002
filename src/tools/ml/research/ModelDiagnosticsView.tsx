import { useMemo, useState } from 'react';
import { useMl } from '../../../state/MlProvider';
import { EmptyHint } from '../../../components/ui';
import { ResidualPlot, ScatterPlot } from '../charts';
import { Panel, formatMetric } from '../shared';
import { residualDiagnostics } from '../../../engine/ml/insight';
import {
  errorsByCategory,
  operationalResiduals,
  quantile,
  residualHistogram,
} from '../../../engine/ml/viz';
import { BoxPlotChart, ChartFrame, Glossary, HelpTip, HistogramChart, fmt } from './vizKit';

/**
 * VIS-05 Model Diagnostics — where the champion is wrong, and by how much.
 * The scatter, the residual plot, the error histogram and per-level error boxes
 * are all built from the same holdout residuals.
 */
export function ModelDiagnosticsView() {
  const { project, run } = useMl();
  const [categoryFeature, setCategoryFeature] = useState<string | null>(null);

  const residuals = useMemo(() => operationalResiduals(run), [run]);
  const diagnostics = useMemo(() => (run ? residualDiagnostics(run) : null), [run]);
  const histogram = useMemo(() => residualHistogram(residuals, 15), [residuals]);

  const categoricalFeatures = useMemo(
    () => (project?.features ?? []).filter((spec) => spec.type === 'categorical'),
    [project],
  );
  const activeCategory = categoryFeature ?? categoricalFeatures[0]?.id ?? null;
  const categoryErrors = useMemo(
    () => (project && activeCategory ? errorsByCategory(project, run, activeCategory) : null),
    [project, run, activeCategory],
  );

  const worst = useMemo(() => {
    if (!run?.operational || residuals.length === 0) return [];
    return run.actual
      .map((actual, index) => ({
        index,
        actual,
        predicted: run.operational?.predictions[index] ?? Number.NaN,
        residual: residuals[index],
      }))
      .sort((a, b) => Math.abs(b.residual) - Math.abs(a.residual))
      .slice(0, 6);
  }, [run, residuals]);

  if (!project) return null;
  if (!run || !run.operational) {
    return <EmptyHint title="診断できる予測がありません">学習を実行すると、holdout の残差から診断を作ります。</EmptyHint>;
  }
  if (residuals.length === 0) {
    return <EmptyHint title="残差が保存されていません">このラウンドは前回チャンピオンを維持し、holdout 予測が記録されていません。再学習してください。</EmptyHint>;
  }

  const unit = project.target.unit;
  const sd = diagnostics?.sdResidual ?? 0;

  return (
    <>
      <Glossary
        items={[
          { term: 'Actual vs Predicted', body: '横軸に実測、縦軸に予測。y = x の線に近いほど当たっている。' },
          { term: '残差', body: '実測 − 予測。0 線のまわりに均等に散るほど良い。予測値と残差に相関があると異分散。' },
          { term: '誤差ヒストグラム', body: '残差の分布。中心が 0 からずれると系統誤差、裾が長いと外れが多い。' },
          { term: 'カテゴリ別誤差', body: 'カテゴリ水準ごとの残差の箱。特定の水準だけ誤差が大きいと、データ不足や水準固有の効果が疑われる。' },
        ]}
      />

      <Panel title="誤差の要約" subtitle={`holdout ${residuals.length} 行 · ${run.operational.label}`} testId="vis-diagnostics-summary">
        <div className="viz-stat-row">
          <div>
            <span>RMSE</span>
            <b>{formatMetric(run.operational.test.rmse)}</b>
          </div>
          <div>
            <span>MAE</span>
            <b>{formatMetric(run.operational.test.mae)}</b>
          </div>
          <div>
            <span>R²</span>
            <b>{formatMetric(run.operational.test.r2, 3)}</b>
          </div>
          <div>
            <span>残差平均</span>
            <b>{formatMetric(diagnostics?.meanResidual ?? null)}</b>
          </div>
          <div>
            <span>残差 σ</span>
            <b>{formatMetric(diagnostics?.sdResidual ?? null)}</b>
          </div>
          <div>
            <span>
              |残差| 最大 <HelpTip term="2σ 超">残差の標準偏差の 2 倍を超える件数。外れとして個別に確認します。</HelpTip>
            </span>
            <b>{formatMetric(Math.max(...residuals.map((value) => Math.abs(value))))}</b>
          </div>
          <div>
            <span>2σ 超</span>
            <b>{residuals.filter((value) => Math.abs(value) > 2 * sd).length} 件</b>
          </div>
          <div>
            <span>中央値</span>
            <b>{formatMetric(quantile(residuals, 0.5))}</b>
          </div>
        </div>
      </Panel>

      <div className="ml-chart-grid">
        <Panel title="実測 vs 予測" subtitle="点線が y = x（完全一致）。">
          <ChartFrame title="実測 vs 予測" testId="vis-diag-scatter">
            <ScatterPlot
              points={residuals.map((residual, index) => ({
                x: run.actual[index],
                y: run.actual[index] - residual,
              }))}
              xLabel={`実測 ${project.target.name}${unit ? ` (${unit})` : ''}`}
              yLabel={`予測 ${project.target.name}`}
              diagonal
              testId="vis-diag-scatter-svg"
              caption={`${run.operational.label} · RMSE ${formatMetric(run.operational.test.rmse)}`}
            />
          </ChartFrame>
        </Panel>
        <Panel title="残差プロット" subtitle="帯は ±1.96σ。予測値に対する残差の形を見ます。">
          <ChartFrame title="残差プロット" testId="vis-diag-residual">
            <ResidualPlot
              points={residuals.map((residual, index) => ({
                predicted: run.actual[index] - residual,
                residual,
              }))}
              band={1.96 * sd}
              testId="vis-diag-residual-svg"
              caption={`残差平均 ${formatMetric(diagnostics?.meanResidual ?? null)} · σ ${formatMetric(sd)}`}
            />
          </ChartFrame>
        </Panel>
      </div>

      <div className="ml-chart-grid">
        <Panel title="誤差ヒストグラム" subtitle="残差の分布。0 を中心に左右対称に近いほど素直な誤差です。">
          {histogram ? (
            <ChartFrame title="残差のヒストグラム" testId="vis-diag-histogram">
              <HistogramChart
                bins={histogram.bins}
                xLabel={`残差${unit ? ` (${unit})` : ''}`}
                testId="vis-diag-histogram-svg"
              />
            </ChartFrame>
          ) : (
            <EmptyHint title="ヒストグラムを作れません">残差が不足しています。</EmptyHint>
          )}
        </Panel>

        <Panel
          title="カテゴリ別の誤差分布"
          subtitle="水準ごとの残差。0 から離れた箱は、その水準の予測が偏っていることを示します。"
          actions={
            categoricalFeatures.length > 0 ? (
              <select
                value={activeCategory ?? ''}
                onChange={(event) => setCategoryFeature(event.target.value)}
                data-testid="vis-diag-category"
                aria-label="カテゴリ変数"
              >
                {categoricalFeatures.map((spec) => (
                  <option key={spec.id} value={spec.id}>
                    {spec.name}
                  </option>
                ))}
              </select>
            ) : null
          }
          testId="vis-diag-category-panel"
        >
          {categoryErrors ? (
            <ChartFrame title={`${categoryErrors.name} 別の残差`} testId="vis-diag-catbox">
              <BoxPlotChart
                items={categoryErrors.stats.map((stat) => ({
                  label: stat.category,
                  count: stat.count,
                  min: stat.min,
                  q1: stat.q1,
                  median: stat.median,
                  q3: stat.q3,
                  max: stat.max,
                  points: stat.residuals,
                  emphasis: Math.abs(stat.meanResidual) > Math.abs(categoryErrors.overall.mae) * 0.5,
                }))}
                xLabel={`残差${unit ? ` (${unit})` : ''} · 全体 MAE ${formatMetric(categoryErrors.overall.mae)}`}
                testId="vis-diag-catbox-svg"
                format={(value) => fmt(value, 0)}
              />
            </ChartFrame>
          ) : (
            <EmptyHint title="カテゴリ別誤差を作れません">カテゴリ変数と holdout 予測が必要です。</EmptyHint>
          )}
        </Panel>
      </div>

      {categoryErrors ? (
        <Panel title={`${categoryErrors.name} の水準別スコア`} testId="vis-diag-cat-table">
          <div className="ml-table-scroll">
            <table className="ml-table">
              <thead>
                <tr>
                  <th>水準</th>
                  <th className="num">件数</th>
                  <th className="num">MAE</th>
                  <th className="num">RMSE</th>
                  <th className="num">平均残差</th>
                  <th className="num">中央値</th>
                  <th className="num">範囲</th>
                </tr>
              </thead>
              <tbody>
                {categoryErrors.stats.map((stat) => (
                  <tr key={stat.category}>
                    <td>
                      <b>{stat.category}</b>
                    </td>
                    <td className="num">{stat.count}</td>
                    <td className="num">{formatMetric(stat.mae)}</td>
                    <td className="num">{formatMetric(stat.rmse)}</td>
                    <td className={`num ${Math.abs(stat.meanResidual) > categoryErrors.overall.mae ? 'good' : ''}`}>
                      {formatMetric(stat.meanResidual)}
                    </td>
                    <td className="num">{formatMetric(stat.median)}</td>
                    <td className="num">
                      {formatMetric(stat.min)} … {formatMetric(stat.max)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}

      <Panel title="外れ残差（上位 6 件）" subtitle="個別に確認すべき行。実測の測り間違いか、モデルが捉えていない仕様です。">
        <div className="ml-table-scroll">
          <table className="ml-table">
            <thead>
              <tr>
                <th>#</th>
                <th className="num">実測</th>
                <th className="num">予測</th>
                <th className="num">残差</th>
                <th className="num">|残差| / σ</th>
              </tr>
            </thead>
            <tbody>
              {worst.map((entry) => (
                <tr key={entry.index}>
                  <td className="num">{entry.index + 1}</td>
                  <td className="num">{formatMetric(entry.actual)}</td>
                  <td className="num">{formatMetric(entry.predicted)}</td>
                  <td className="num">{formatMetric(entry.residual)}</td>
                  <td className="num">{sd > 0 ? fmt(Math.abs(entry.residual) / sd, 2) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
