import { useMemo, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge, EmptyHint } from '../../components/ui';
import { LineChart, ProgressBar, ResidualPlot, ScatterPlot } from './charts';
import { FamilyBadge, MetricPair, Panel, formatMetric, formatSigned } from './shared';
import { ALGORITHM_META, ALGORITHM_ORDER, FAMILY_LABEL, type AlgorithmResult, type Family } from '../../engine/ml/types';
import { residualDiagnostics } from '../../engine/ml/insight';

type SortKey = 'rmse' | 'mae' | 'r2' | 'cv' | 'time';

const FAMILIES: Family[] = ['linear', 'tree', 'ensemble', 'instance'];

function metricValue(result: AlgorithmResult, key: SortKey): number {
  switch (key) {
    case 'rmse':
      return result.test.rmse;
    case 'mae':
      return result.test.mae;
    case 'r2':
      return -result.test.r2;
    case 'cv':
      return result.cv.meanRmse;
    default:
      return result.fitMs;
  }
}

export function DashboardTool() {
  const { project, run, evolution, training, train, createSampleProject } = useMl();
  const [sortKey, setSortKey] = useState<SortKey>('rmse');

  const ranked = useMemo(() => {
    const results = [...(run?.results ?? [])];
    return results.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'ok' ? -1 : 1;
      return metricValue(a, sortKey) - metricValue(b, sortKey);
    });
  }, [run, sortKey]);

  const diagnostics = useMemo(() => (run ? residualDiagnostics(run) : null), [run]);
  const operational = run?.operational ?? null;
  const champion = run?.championId ? run?.results.find((result) => result.id === run.championId) ?? null : null;

  const evolutionSeries = useMemo(() => {
    const entries = [...evolution].sort((a, b) => a.round - b.round);
    return {
      rmse: entries
        .filter((entry) => entry.championRmse !== null)
        .map((entry) => ({ x: entry.round, y: entry.championRmse as number })),
      r2: entries
        .filter((entry) => entry.championR2 !== null)
        .map((entry) => ({ x: entry.round, y: entry.championR2 as number })),
    };
  }, [evolution]);

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const hasRun = Boolean(run && operational);

  return (
    <div className="tool-body ml-dashboard">
      {training.active ? (
        <Panel title="学習を実行中" subtitle={`${training.done} / ${training.total} アルゴリズム`} testId="training-progress">
          <ProgressBar
            done={training.done}
            total={training.total}
            label={
              training.phase === 'promote'
                ? 'チャンピオンを決定しています…'
                : training.algorithm
                  ? `${ALGORITHM_META[training.algorithm as keyof typeof ALGORITHM_META]?.label ?? training.algorithm} を学習中`
                  : '準備中…'
            }
          />
          <ul className="ml-algo-chips">
            {ALGORITHM_ORDER.map((id, index) => (
              <li key={id} className={index < training.done ? 'done' : index === training.done ? 'active' : ''}>
                {ALGORITHM_META[id].label}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {!hasRun ? (
        <Panel title="最初のベンチマークを実行する" subtitle="プロジェクト → データ → 学習 → チャンピオン" testId="dashboard-empty">
          <div className="ml-steps">
            <div className={`ml-step ${project.rows.length > 0 ? 'done' : ''}`}>
              <span className="ml-step-no">1</span>
              <div>
                <b>サンプルプロジェクト</b>
                <p>部品原価モデリング（20 種 × 5 仕様）。X 6 変数・Y = Cost。</p>
                <button type="button" className="btn" onClick={() => void createSampleProject()} data-testid="create-sample">
                  サンプルを作成
                </button>
              </div>
            </div>
            <div className={`ml-step ${project.rows.length >= 12 ? 'done' : ''}`}>
              <span className="ml-step-no">2</span>
              <div>
                <b>データ</b>
                <p>{project.rows.length > 0 ? `${project.rows.length} 行の実測データがあります。` : 'まだ実測行がありません。データ画面で 200 行を生成してください。'}</p>
                <a className="btn" href="#/data" data-testid="go-data">
                  データ画面へ
                </a>
              </div>
            </div>
            <div className={`ml-step ${training.active ? 'active' : ''}`}>
              <span className="ml-step-no">3</span>
              <div>
                <b>学習</b>
                <p>7 種類のアルゴリズムを同一分割・同一 CV で比較します。</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={project.rows.length < 12}
                  onClick={() => void train()}
                  data-testid="train-from-empty"
                >
                  学習を開始
                </button>
              </div>
            </div>
          </div>
          {run && run.warnings.length > 0 ? (
            <ul className="ml-warnings">
              {run.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </Panel>
      ) : null}

      {hasRun && operational ? (
        <>
          <section className="ml-champion-grid" data-testid="champion-cards">
            <div className="ml-champion-main">
              <span className="ml-eyebrow">
                Global Champion {operational.retained ? '· 前回維持' : `· 第 ${run?.round} 回`}
              </span>
              <h2 data-testid="global-champion">{operational.label}</h2>
              <div className="ml-champion-metrics">
                <div>
                  <span>Test RMSE</span>
                  <b data-testid="champion-rmse">{formatMetric(operational.test.rmse)}</b>
                </div>
                <div>
                  <span>Test MAE</span>
                  <b>{formatMetric(operational.test.mae)}</b>
                </div>
                <div>
                  <span>Test R²</span>
                  <b data-testid="champion-r2">{formatMetric(operational.test.r2, 3)}</b>
                </div>
                <div>
                  <span>CV RMSE</span>
                  <b>{formatMetric(operational.cvRmse)}</b>
                </div>
              </div>
              <div className="ml-champion-foot">
                <FamilyBadge family={ALGORITHM_META[operational.algorithmId].family} />
                <Badge tone="soft">{run?.rows} 行</Badge>
                <Badge tone="soft">{run?.split.folds} 分割 CV</Badge>
                <Badge tone="soft">holdout {run?.actual.length} 行</Badge>
                <Badge tone="soft">seed {run?.split.seed}</Badge>
              </div>
            </div>
            {FAMILIES.map((family) => {
              const id = run?.familyChampions[family];
              const result = id ? run?.results.find((entry) => entry.id === id) : undefined;
              return (
                <div key={family} className={`ml-champion-family ${family}`}>
                  <span className="ml-eyebrow">{FAMILY_LABEL[family]}チャンピオン</span>
                  <b>{result?.label ?? '—'}</b>
                  <span className="ml-family-metric">
                    RMSE {formatMetric(result?.test.rmse ?? null)} · R² {formatMetric(result?.test.r2 ?? null, 3)}
                  </span>
                </div>
              );
            })}
          </section>

          <Panel
            title="アルゴリズム・リーダーボード"
            subtitle="すべてのモデルは同一の分割・同一の CV フォールドで評価されています。"
            actions={
              <div className="seg" role="group" aria-label="並び替え">
                {(
                  [
                    ['rmse', 'Test RMSE'],
                    ['r2', 'R²'],
                    ['cv', 'CV RMSE'],
                    ['time', '学習時間'],
                  ] as Array<[SortKey, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={sortKey === key}
                    onClick={() => setSortKey(key)}
                    data-testid={`sort-${key}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            }
            testId="leaderboard"
          >
            <div className="ml-table-scroll">
              <table className="ml-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>アルゴリズム</th>
                    <th>系統</th>
                    <th className="num">Test RMSE</th>
                    <th className="num">MAE</th>
                    <th className="num">R²</th>
                    <th className="num">CV RMSE</th>
                    <th className="num">学習 ms</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((result, index) => (
                    <tr
                      key={result.id}
                      className={`${result.id === run?.championId ? 'champion-row' : ''} ${result.status === 'failed' ? 'failed-row' : ''}`}
                      data-testid={`leaderboard-row-${result.id}`}
                    >
                      <td className="num">{result.status === 'ok' ? index + 1 : '—'}</td>
                      <td>
                        <b>{result.label}</b>
                        {result.id === run?.championId ? <span className="ml-crown">チャンピオン</span> : null}
                      </td>
                      <td>
                        <FamilyBadge family={result.family} />
                      </td>
                      <td className="num">{formatMetric(result.test.rmse)}</td>
                      <td className="num">{formatMetric(result.test.mae)}</td>
                      <td className="num">{formatMetric(result.test.r2, 3)}</td>
                      <td className="num">
                        {formatMetric(result.cv.meanRmse)}
                        <span className="ml-sub"> ± {formatMetric(result.cv.stdRmse)}</span>
                      </td>
                      <td className="num">{formatMetric(result.fitMs, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {run && run.warnings.length > 0 ? (
              <ul className="ml-warnings">
                {run.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </Panel>

          <div className="ml-chart-grid">
            <Panel title="実測 vs 予測" subtitle="点線は y = x。線に近いほど当たっています。">
              <ScatterPlot
                points={operational.predictions.map((predicted, index) => ({ x: run?.actual[index] ?? 0, y: predicted }))}
                xLabel={`実測 ${project.target.name}`}
                yLabel={`予測 ${project.target.name}`}
                diagonal
                testId="scatter-actual-predicted"
                caption={`${operational.label} · holdout ${run?.actual.length} 行`}
              />
            </Panel>
            <Panel title="残差プロット" subtitle="帯は ±1.96σ。0 線のまわりに均等に散るほど良いモデルです。">
              {diagnostics ? (
                <ResidualPlot
                  points={diagnostics.predictions.map((predicted, index) => ({
                    predicted,
                    residual: diagnostics.residuals[index],
                  }))}
                  band={1.96 * (diagnostics.sdResidual || 0)}
                  testId="residual-plot"
                  caption={`残差平均 ${formatMetric(diagnostics.meanResidual)} · 標準偏差 ${formatMetric(diagnostics.sdResidual)}`}
                />
              ) : (
                <EmptyHint title="残差を計算できません">予測値が保存されていません。再学習してください。</EmptyHint>
              )}
            </Panel>
          </div>

          <div className="ml-chart-grid">
            <Panel title="性能推移（RMSE）" subtitle="再学習のたびに、運用チャンピオンの holdout RMSE がどう動いたか。">
              <LineChart
                series={[{ label: 'Champion RMSE', points: evolutionSeries.rmse, color: 'var(--accent)' }]}
                xLabel="再学習ラウンド"
                yLabel="RMSE"
                testId="evolution-rmse"
              />
            </Panel>
            <Panel title="性能推移（R²）" subtitle="同じラウンドの決定係数。1.0 に近いほど当たっています。">
              <LineChart
                series={[{ label: 'Champion R²', points: evolutionSeries.r2, color: 'var(--accent-2)' }]}
                xLabel="再学習ラウンド"
                yLabel="R²"
                yMinZero
                testId="evolution-r2"
              />
            </Panel>
          </div>

          <Panel title="再学習の履歴" subtitle="候補が現行チャンピオンを上回ったときだけ昇格します。">
            <div className="ml-table-scroll">
              <table className="ml-table">
                <thead>
                  <tr>
                    <th>回</th>
                    <th className="num">行数</th>
                    <th>判定</th>
                    <th>候補</th>
                    <th className="num">候補 RMSE</th>
                    <th className="num">前回 RMSE</th>
                    <th>チャンピオン</th>
                    <th className="num">差分</th>
                  </tr>
                </thead>
                <tbody>
                  {[...evolution]
                    .sort((a, b) => b.round - a.round)
                    .map((entry) => (
                      <tr key={entry.id} data-testid={`evolution-row-${entry.round}`}>
                        <td className="num">{entry.round}</td>
                        <td className="num">{entry.rows}</td>
                        <td>
                          <Badge tone={entry.decision === 'PROMOTED' ? 'accent' : entry.decision === 'FAILED' ? 'danger' : 'warn'}>
                            {entry.decision === 'PROMOTED' ? '昇格' : entry.decision === 'FAILED' ? '失敗' : '前回維持'}
                          </Badge>
                        </td>
                        <td>{entry.candidateLabel}</td>
                        <td className="num">{formatMetric(entry.candidateRmse)}</td>
                        <td className="num">{formatMetric(entry.previousRmseOnNewData ?? entry.previousRmse)}</td>
                        <td>
                          <b>{entry.championLabel}</b>
                        </td>
                        <td className={`num ${(entry.deltaPercent ?? 0) < 0 ? 'good' : ''}`}>
                          {entry.deltaPercent === null ? '—' : `${formatSigned(entry.deltaPercent, 2)}%`}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      ) : null}

      {champion ? (
        <p className="ml-foot-note">
          チャンピオンの評価: <MetricPair metrics={champion.test} /> · {champion.cv.folds.length} 分割 CV。
          リーダーボードは Test RMSE 昇順、同値なら CV RMSE で順位を決めています。
        </p>
      ) : null}
    </div>
  );
}
