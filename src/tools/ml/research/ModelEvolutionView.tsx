import { useMemo, useState } from 'react';
import { useMl } from '../../../state/MlProvider';
import { Badge, EmptyHint } from '../../../components/ui';
import { Panel, formatMetric, formatSigned } from '../shared';
import { ALGORITHM_ORDER, FAMILY_LABEL, type AlgorithmId } from '../../../engine/ml/types';
import {
  championSwaps,
  evolutionSeries,
  improvementSummary,
  rowTicks,
  type EvolutionMetric,
} from '../../../engine/ml/history';
import { ChartFrame, Glossary, LegendToggle, MetricSeg, RowsLineChart, colorForAlgorithm } from './vizKit';

const METRIC_INFO: Record<EvolutionMetric, { label: string; axis: string; hint: string; lower: boolean }> = {
  cvRmse: { label: 'CV RMSE', axis: 'CV RMSE', hint: '全ラウンドで同じ定義（学習側の k 分割 out-of-fold）', lower: true },
  rmse: { label: 'holdout RMSE', axis: 'holdout RMSE', hint: '各ラウンドの holdout（行が増えると検証行も変わる）', lower: true },
  mae: { label: 'holdout MAE', axis: 'holdout MAE', hint: '各ラウンドの holdout の絶対誤差平均', lower: true },
  r2: { label: 'holdout R²', axis: 'holdout R²', hint: '各ラウンドの holdout 決定係数', lower: false },
};

/**
 * VIS-02 Model Evolution — how each algorithm's score moved as measured rows
 * accumulated, where the champion changed hands, and how much each model gained
 * from the first round to the latest.
 */
export function ModelEvolutionView() {
  const { project, run, history } = useMl();
  const [metric, setMetric] = useState<EvolutionMetric>('cvRmse');
  const [hidden, setHidden] = useState<Set<AlgorithmId>>(new Set());

  const series = useMemo(() => evolutionSeries(history, metric), [history, metric]);
  const swaps = useMemo(() => championSwaps(history), [history]);
  const improvement = useMemo(() => improvementSummary(history, metric), [history, metric]);
  const ticks = useMemo(() => rowTicks(history), [history]);

  if (!project) return null;
  if (!run || history.length === 0) {
    return <EmptyHint title="進化の履歴がまだありません">学習を実行し、データを追加して再学習すると、行数に対する性能の動きが描かれます。</EmptyHint>;
  }

  const visible = series.filter((entry) => !hidden.has(entry.id));
  const unitLabel = project.target.unit ? ` (${project.target.unit})` : '';
  // When no round added rows, every point would land on the same x; fall back to
  // the round number and say so, instead of stacking all series on one line.
  const sameRows = ticks.length < 2;
  const chartSeries = visible.map((entry) => ({
    ...entry,
    points: sameRows ? entry.points.map((point) => ({ ...point, x: point.round })) : entry.points,
  }));
  const markers = swaps.map((swap) => ({
    x: sameRows ? swap.round : swap.rows,
    label: `${swap.fromLabel} → ${swap.toLabel}`,
    tone: swap.decision === 'PROMOTED' ? ('accent' as const) : ('warn' as const),
  }));

  const toggle = (id: AlgorithmId) => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <>
      <Glossary
        items={[
          { term: 'Model Evolution', body: 'データが増えるたびに各アルゴリズムのスコアがどう動いたか。横軸は累積の実測行数。' },
          { term: '共通の評価基準', body: 'ラウンドごとに holdout は変わるため、既定は全ラウンド同一定義の CV RMSE（out-of-fold）で比較します。' },
          { term: 'チャンピオン交代', body: '運用モデルが入れ替わったラウンド。縦線とラベルで示します。' },
        ]}
      />

      <Panel
        title="モデルの進化"
        subtitle={`第 ${Math.min(...history.map((point) => point.round))} 回 → 第 ${Math.max(...history.map((point) => point.round))} 回 / ${history.length} ラウンド・${history[history.length - 1]?.rows ?? 0} 行まで`}
        actions={
          <MetricSeg
            value={metric}
            ariaLabel="進化の指標"
            onChange={(next) => setMetric(next)}
            options={(Object.keys(METRIC_INFO) as EvolutionMetric[]).map((key) => ({
              value: key,
              label: METRIC_INFO[key].label,
              hint: METRIC_INFO[key].hint,
            }))}
          />
        }
        testId="vis-evolution"
      >
        <div className="viz-legend-row">
          {ALGORITHM_ORDER.map((id) => {
            const entry = series.find((item) => item.id === id);
            return (
              <LegendToggle
                key={id}
                active={!hidden.has(id)}
                color={colorForAlgorithm(id)}
                label={entry?.label ?? id}
                onToggle={() => toggle(id)}
                testId={`vis-evolution-legend-${id}`}
              />
            );
          })}
        </div>

        <ChartFrame
          title={`${METRIC_INFO[metric].axis} の推移${metric === 'r2' ? '' : METRIC_LABEL_UNITS(metric, unitLabel)}`}
          testId="vis-evolution-chart"
        >
          <RowsLineChart
            series={chartSeries.map((entry) => ({
              id: entry.id,
              label: entry.label,
              color: colorForAlgorithm(entry.id),
              points: entry.points,
            }))}
            xLabel={sameRows ? '再学習ラウンド（行数は同一）' : '累積の実測行数'}
            yLabel={METRIC_INFO[metric].axis}
            markers={markers}
            testId="vis-evolution-lines"
            betterIsLower={METRIC_INFO[metric].lower}
          />
        </ChartFrame>

        <div className="viz-chip-row">
          <Badge tone="soft">x: {ticks.join(' → ')} 行</Badge>
          <Badge tone="soft">{swaps.length} 回のチャンピオン交代</Badge>
          <Badge tone="soft">{METRIC_INFO[metric].hint}</Badge>
        </div>

        {sameRows ? (
          <p className="viz-note">行数が増えていないラウンドしかないため、横軸を再学習ラウンドに切り替えています。データを追加して再学習すると、横軸は累積行数になります。</p>
        ) : null}

        <p className="ml-hint">
          縦線はチャンピオン交代（{swaps.length > 0 ? swaps.map((swap) => `第${swap.round}回 ${swap.toLabel}`).join(' / ') : 'まだ交代なし'}）。
          系統色は VIS-01 と同じ規則です。
          {history.length < 2
            ? ' いまは 1 ラウンドだけなので点が 1 つです。データを追加して再学習すると、行数に対する曲線になります。'
            : ''}
        </p>
      </Panel>

      <Panel
        title="改善率（初回 → 最新）"
        subtitle={`${METRIC_INFO[metric].label} の変化。負の変化は誤差の減少（改善）を意味します。`}
        testId="vis-evolution-improvement"
      >
        <div className="ml-table-scroll">
          <table className="ml-table">
            <thead>
              <tr>
                <th>アルゴリズム</th>
                <th>系統</th>
                <th className="num">初回</th>
                <th className="num">最新</th>
                <th className="num">差</th>
                <th className="num">改善率</th>
                <th className="num">ラウンド数</th>
              </tr>
            </thead>
            <tbody>
              {improvement.map((row) => (
                <tr key={row.id} data-testid={`vis-improve-${row.id}`}>
                  <td>
                    <b>{row.label}</b>
                  </td>
                  <td>{FAMILY_LABEL[row.family]}</td>
                  <td className="num">
                    {formatMetric(row.first, metric === 'r2' ? 3 : 1)}
                    <span className="ml-sub"> · 第{row.firstRound}回</span>
                  </td>
                  <td className="num">
                    {formatMetric(row.last, metric === 'r2' ? 3 : 1)}
                    <span className="ml-sub"> · 第{row.lastRound}回</span>
                  </td>
                  <td className="num">{formatSigned(row.delta, metric === 'r2' ? 3 : 1)}</td>
                  <td className={`num ${(row.changePercent ?? 0) < 0 ? 'good' : ''}`}>
                    {row.changePercent === null ? '—' : `${formatSigned(row.changePercent, 1)}%`}
                  </td>
                  <td className="num">{row.rounds}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ml-hint">
          同じ定義の指標（{METRIC_INFO[metric].label}）で比べています。holdout 系はラウンドごとに検証行が変わるため、改善幅は目安として読んでください。
          1 ラウンドだけでは変化は 0 になります。
        </p>
      </Panel>

      {swaps.length > 0 ? (
        <Panel title="チャンピオン交代の記録" testId="vis-evolution-swaps">
          <ol className="ml-timeline">
            {[...swaps]
              .sort((a, b) => b.round - a.round)
              .map((swap) => (
                <li key={`${swap.round}-${swap.to}`} className={swap.decision?.toLowerCase() ?? ''}>
                  <span className="ml-timeline-round">第 {swap.round} 回</span>
                  <span className="ml-timeline-rows">{swap.rows} 行</span>
                  <Badge tone={swap.decision === 'PROMOTED' ? 'accent' : 'warn'}>
                    {swap.decision === 'PROMOTED' ? '昇格' : '交代'}
                  </Badge>
                  <span className="ml-timeline-body">
                    {swap.fromLabel} → <b>{swap.toLabel}</b>
                  </span>
                </li>
              ))}
          </ol>
        </Panel>
      ) : null}
    </>
  );
}

function METRIC_LABEL_UNITS(metric: EvolutionMetric, unitLabel: string): string {
  return metric === 'r2' ? '' : unitLabel;
}
