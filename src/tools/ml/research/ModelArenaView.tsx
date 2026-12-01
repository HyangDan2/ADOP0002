import { useMemo, useState } from 'react';
import { useMl } from '../../../state/MlProvider';
import { Badge } from '../../../components/ui';
import { EmptyHint } from '../../../components/ui';
import { FamilyBadge, Panel, formatMetric } from '../shared';
import { ALGORITHM_META, ALGORITHM_ORDER, FAMILY_LABEL, type AlgorithmId, type AlgorithmResult } from '../../../engine/ml/types';
import { residualDiagnostics } from '../../../engine/ml/insight';
import { fmt, HBarChart, ChartFrame, Glossary, HelpTip, MetricSeg, colorForAlgorithm, type HBarDatum } from './vizKit';

type ArenaMetric = 'rmse' | 'mae' | 'r2';

const METRIC_LABEL: Record<ArenaMetric, string> = {
  rmse: 'RMSE',
  mae: 'MAE',
  r2: 'R²',
};

function valueOf(result: AlgorithmResult, metric: ArenaMetric): number {
  return metric === 'r2' ? result.test.r2 : metric === 'mae' ? result.test.mae : result.test.rmse;
}

/**
 * VIS-01 Model Arena — the same leaderboard as a bar chart, with the champion
 * and the best of each family marked, and a drill-down panel for any bar.
 */
export function ModelArenaView() {
  const { project, run } = useMl();
  const [metric, setMetric] = useState<ArenaMetric>('rmse');
  const [selected, setSelected] = useState<AlgorithmId | null>(null);

  const ok = useMemo(() => (run?.results ?? []).filter((result) => result.status === 'ok'), [run]);

  const bars = useMemo<HBarDatum[]>(() => {
    const sorted = [...ok].sort((a, b) => (metric === 'r2' ? b.test.r2 - a.test.r2 : valueOf(a, metric) - valueOf(b, metric)));
    return sorted.map((result) => {
      const isChampion = run?.championId === result.id;
      const isFamily = !isChampion && run?.familyChampions[result.family] === result.id;
      return {
        id: result.id,
        label: result.label,
        value: valueOf(result, metric),
        color: colorForAlgorithm(result.id),
        emphasis: isChampion ? 'champion' : isFamily ? 'family' : null,
        note: isChampion
          ? run?.operational?.retained
            ? 'チャンピオン（今回の再学習版）'
            : '全体チャンピオン'
          : isFamily
            ? `${FAMILY_LABEL[result.family]}代表`
            : FAMILY_LABEL[result.family],
      };
    });
  }, [ok, metric, run]);

  const selectedResult = ok.find((result) => result.id === selected) ?? ok.find((result) => result.id === run?.championId) ?? null;

  const detail = useMemo(() => {
    if (!selectedResult || !run) return null;
    const diagnostics = run.operational && run.operational.algorithmId === selectedResult.id ? residualDiagnostics(run) : null;
    const predictions = selectedResult.testPredictions;
    const actual = run.actual;
    const residuals = predictions.length === actual.length ? actual.map((value, index) => value - predictions[index]) : [];
    const abs = residuals.map((value) => Math.abs(value));
    const sortedAbs = [...abs].sort((a, b) => b - a);
    const sd = residuals.length > 0 ? Math.sqrt(residuals.reduce((sum, value) => sum + value * value, 0) / residuals.length) : Number.NaN;
    const beyond = residuals.filter((value) => Math.abs(value) > 2 * sd).length;
    return {
      diagnostics,
      worst: sortedAbs.slice(0, 3),
      meanAbs: abs.length > 0 ? abs.reduce((sum, value) => sum + value, 0) / abs.length : Number.NaN,
      beyond,
      residuals,
    };
  }, [selectedResult, run]);

  if (!project) return null;
  if (!run || ok.length === 0) {
    return <EmptyHint title="アリーナはまだ空です">学習を実行すると、7 つのモデルが同じ土俵で比較されます。</EmptyHint>;
  }

  const unit = project.target.unit;

  return (
    <>
      <Glossary
        items={[
          { term: 'RMSE', body: '二乗誤差の平均の平方根。大きな外れ誤差ほど強く効く。小さいほど良い。' },
          { term: 'MAE', body: '絶対誤差の平均。単位は目的変数と同じ。外れ値に鈍い。小さいほど良い。' },
          { term: 'R²', body: '実測の分散のうちモデルが説明できた割合。1.0 が完全、0 は平均値と同じ。' },
          { term: '系統チャンピオン', body: '線形 / 決定木 / アンサンブル / 近傍の各系統で最も良いモデル。' },
        ]}
      />

      <Panel
        title="モデル・アリーナ"
        subtitle="同じ holdout・同じ CV フォールドで測った実測スコア。棒を押すと詳細が開きます。"
        actions={
          <MetricSeg
            value={metric}
            ariaLabel="比較指標"
            onChange={(next) => setMetric(next)}
            options={[
              { value: 'rmse', label: 'RMSE', hint: '小さいほど良い' },
              { value: 'mae', label: 'MAE', hint: '小さいほど良い' },
              { value: 'r2', label: 'R²', hint: '大きいほど良い' },
            ]}
          />
        }
        testId="vis-arena"
      >
        <ChartFrame title={`${METRIC_LABEL[metric]} 比較${unit ? ` (${unit})` : ''}`} testId="vis-arena-chart">
          <HBarChart
            bars={bars}
            valueLabel={`Test ${METRIC_LABEL[metric]}${metric !== 'r2' && unit ? ` (${unit})` : ''}`}
            format={(value) => (metric === 'r2' ? fmt(value, 3) : fmt(value))}
            onSelect={(id) => setSelected(id as AlgorithmId)}
            selectedId={selected ?? run.championId}
            testId="vis-arena-bars"
          />
        </ChartFrame>
        <p className="ml-hint">
          ♛ は全体チャンピオン、小見出しは各系統の代表です。R² は大きいほど、RMSE と MAE は小さいほど良い指標です。
          ここに並ぶのは今回の学習で再トレーニングしたモデルのスコアで、運用中のモデルの holdout 再採点値は
          「概観」タブの運用チャンピオン欄に出ます。
        </p>
      </Panel>

      {selectedResult && detail ? (
        <Panel
          title={`${selectedResult.label} の詳細`}
          subtitle={`${FAMILY_LABEL[selectedResult.family]}系 · ${ALGORITHM_META[selectedResult.id].blurb}`}
          actions={
            <div className="viz-badge-row">
              {selectedResult.id === run.championId ? <Badge tone="accent">全体チャンピオン</Badge> : null}
              {run.familyChampions[selectedResult.family] === selectedResult.id ? <Badge tone="soft">系統代表</Badge> : null}
              <FamilyBadge family={selectedResult.family} />
            </div>
          }
          testId="vis-arena-detail"
        >
          <div className="viz-stat-row">
            <div>
              <span>Test RMSE</span>
              <b>{formatMetric(selectedResult.test.rmse)}</b>
            </div>
            <div>
              <span>Test MAE</span>
              <b>{formatMetric(selectedResult.test.mae)}</b>
            </div>
            <div>
              <span>Test R²</span>
              <b>{formatMetric(selectedResult.test.r2, 3)}</b>
            </div>
            <div>
              <span>CV RMSE</span>
              <b>
                {formatMetric(selectedResult.cv.meanRmse)} <em className="ml-sub">± {formatMetric(selectedResult.cv.stdRmse)}</em>
              </b>
            </div>
            <div>
              <span>学習時間</span>
              <b>{formatMetric(selectedResult.fitMs, 0)} ms</b>
            </div>
            <div>
              <span>holdout</span>
              <b>{selectedResult.test.n} 行</b>
            </div>
          </div>

          <div className="viz-detail-grid">
            <div>
              <h3>ハイパーパラメータ</h3>
              <ul className="ml-param-list">
                <li>encoding: {selectedResult.encoding}</li>
                {Object.entries(selectedResult.params).map(([key, value]) => (
                  <li key={key}>
                    {key}: {String(value)}
                  </li>
                ))}
              </ul>
              <h3>
                誤差の要約{' '}
                <HelpTip term="残差">
                  残差 = 実測 − 予測。平均が 0 に近く、絶対値の最大が小さいほど安定しています。2σ 超は外れ残差です。
                </HelpTip>
              </h3>
              <ul className="viz-kv">
                <li>
                  <span>平均絶対誤差</span>
                  <b>{formatMetric(detail.meanAbs)}</b>
                </li>
                <li>
                  <span>最大絶対誤差</span>
                  <b>{formatMetric(detail.worst[0] ?? null)}</b>
                </li>
                <li>
                  <span>2σ 超の残差</span>
                  <b>
                    {detail.beyond} / {detail.residuals.length} 件
                  </b>
                </li>
                <li>
                  <span>予測値と |残差| の相関</span>
                  <b>{detail.diagnostics ? fmt(detail.diagnostics.heteroCorrelation, 2) : '—'}</b>
                </li>
              </ul>
            </div>
            <div>
              <h3>フォールド別 CV</h3>
              <div className="ml-table-scroll">
                <table className="ml-mini-table">
                  <thead>
                    <tr>
                      <th>fold</th>
                      <th className="num">train</th>
                      <th className="num">RMSE</th>
                      <th className="num">MAE</th>
                      <th className="num">R²</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedResult.cv.folds.map((fold) => (
                      <tr key={fold.fold}>
                        <td>{fold.fold}</td>
                        <td className="num">{fold.trainCount}</td>
                        <td className="num">{formatMetric(fold.rmse)}</td>
                        <td className="num">{formatMetric(fold.mae)}</td>
                        <td className="num">{formatMetric(fold.r2, 3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <h3>特徴量の寄与（モデル内部）</h3>
              <ul className="ml-importance-list">
                {selectedResult.importance.slice(0, 6).map((entry) => (
                  <li key={entry.label}>
                    <span>{entry.label}</span>
                    <span className="ml-importance-bar">
                      <i style={{ width: `${Math.min(100, entry.weight * 100)}%` }} />
                    </span>
                    <b>{(entry.weight * 100).toFixed(1)}%</b>
                  </li>
                ))}
              </ul>
              {selectedResult.importance.length === 0 ? (
                <p className="ml-hint">このモデルは内部重要度を持ちません（近傍法など）。VIS-03 の Permutation Importance で測れます。</p>
              ) : null}
            </div>
          </div>

          <div className="viz-badge-row">
            {ALGORITHM_ORDER.filter((id) => id !== selectedResult.id).map((id) => (
              <button
                key={id}
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setSelected(id)}
                data-testid={`vis-arena-switch-${id}`}
              >
                {ok.find((result) => result.id === id)?.label ?? ALGORITHM_META[id].label}
              </button>
            ))}
          </div>
        </Panel>
      ) : null}
    </>
  );
}
