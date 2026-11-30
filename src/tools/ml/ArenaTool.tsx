import { Fragment, useMemo, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { ProgressBar } from './charts';
import { FamilyBadge, Panel, formatMetric, formatSigned } from './shared';
import { ALGORITHM_META, ALGORITHM_ORDER, type AlgorithmId } from '../../engine/ml/types';

export function ArenaTool() {
  const { project, run, evolution, training, train, notify } = useMl();
  const [selected, setSelected] = useState<AlgorithmId[]>([...ALGORITHM_ORDER]);
  const [folds, setFolds] = useState(5);
  const [holdout, setHoldout] = useState(0.2);
  const [expanded, setExpanded] = useState<AlgorithmId | null>(null);

  const ranked = useMemo(() => {
    return [...(run?.results ?? [])].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'ok' ? -1 : 1;
      return a.test.rmse - b.test.rmse;
    });
  }, [run]);

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const toggle = (id: AlgorithmId) => {
    setSelected((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  };

  const start = async () => {
    if (selected.length === 0) {
      notify('少なくとも 1 つのアルゴリズムを選択してください。');
      return;
    }
    await train({ algorithms: selected, folds, holdout });
  };

  const champion = run?.championId ? run.results.find((result) => result.id === run.championId) : null;
  const last = evolution[evolution.length - 1];

  return (
    <div className="tool-body ml-arena">
      <Panel
        title="学習の設定"
        subtitle="選択したアルゴリズムはすべて同じ分割・同じ CV フォールドで評価されます。"
        testId="arena-config"
      >
        <div className="ml-algo-select">
          {ALGORITHM_ORDER.map((id) => (
            <button
              key={id}
              type="button"
              className={`ml-algo-card ${selected.includes(id) ? 'selected' : ''}`}
              aria-pressed={selected.includes(id)}
              onClick={() => toggle(id)}
              data-testid={`algo-${id}`}
            >
              <span className="ml-algo-name">{ALGORITHM_META[id].label}</span>
              <span className="ml-algo-family">{ALGORITHM_META[id].family}</span>
              <span className="ml-algo-blurb">{ALGORITHM_META[id].blurb}</span>
            </button>
          ))}
        </div>

        <div className="ml-generator-row">
          <label className="ml-inline">
            <span>CV 分割</span>
            <select value={folds} onChange={(event) => setFolds(Number(event.target.value))} data-testid="folds">
              {[3, 5, 8, 10].map((option) => (
                <option key={option} value={option}>
                  {option} 分割
                </option>
              ))}
            </select>
          </label>
          <label className="ml-inline">
            <span>holdout</span>
            <select value={holdout} onChange={(event) => setHoldout(Number(event.target.value))} data-testid="holdout">
              {[0.1, 0.2, 0.25, 0.3].map((option) => (
                <option key={option} value={option}>
                  {Math.round(option * 100)}%
                </option>
              ))}
            </select>
          </label>
          <Badge tone="soft">seed {project.seed}</Badge>
          <Badge tone="soft">{project.rows.length} 行</Badge>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void start()}
            disabled={training.active || project.rows.length < 12}
            data-testid="train-button"
          >
            {training.active ? '学習中…' : run ? '再学習を実行' : '学習を開始'}
          </button>
        </div>

        {training.active ? (
          <div className="ml-training-status" data-testid="arena-progress">
            <ProgressBar
              done={training.done}
              total={training.total}
              label={
                training.phase === 'promote'
                  ? 'チャンピオンを比較しています…'
                  : `${training.algorithm ?? ''} ${training.phase === 'cv' ? '· 交差検証' : '· 学習'}`
              }
            />
            <ul className="ml-algo-chips">
              {selected.map((id, index) => (
                <li key={id} className={index < training.done ? 'done' : index === training.done ? 'active' : ''}>
                  {ALGORITHM_META[id].label}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {project.rows.length < 12 ? (
          <p className="ml-warning-line">学習には最低 12 行の実測データが必要です（現在 {project.rows.length} 行）。</p>
        ) : null}
      </Panel>

      {run ? (
        <>
          <Panel
            title="今回のベンチマーク"
            subtitle={`第 ${run.round} 回 · holdout ${run.split.testIndices.length} 行 · ${run.results.filter((result) => result.status === 'ok').length} モデル`}
            actions={
              run.operational ? (
                <Badge tone={run.operational.retained ? 'warn' : 'accent'}>
                  {run.operational.retained ? '前回チャンピオン維持' : 'チャンピオン更新'} · {run.operational.label}
                </Badge>
              ) : null
            }
            testId="arena-results"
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
                    <th className="num">CV R²</th>
                    <th className="num">学習 ms</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {ranked.map((result, index) => (
                    <Fragment key={result.id}>
                      <tr
                        className={result.id === run.championId ? 'champion-row' : result.status === 'failed' ? 'failed-row' : ''}
                        data-testid={`arena-row-${result.id}`}
                      >
                        <td className="num">{result.status === 'ok' ? index + 1 : '—'}</td>
                        <td>
                          <b>{result.label}</b>
                          {result.status === 'failed' ? <span className="ml-crown danger">{result.error}</span> : null}
                        </td>
                        <td>
                          <FamilyBadge family={result.family} />
                        </td>
                        <td className="num">{formatMetric(result.test.rmse)}</td>
                        <td className="num">{formatMetric(result.test.mae)}</td>
                        <td className="num">{formatMetric(result.test.r2, 3)}</td>
                        <td className="num">
                          {formatMetric(result.cv.meanRmse)} <span className="ml-sub">± {formatMetric(result.cv.stdRmse)}</span>
                        </td>
                        <td className="num">
                          {formatMetric(result.cv.meanR2, 3)} <span className="ml-sub">± {formatMetric(result.cv.stdR2, 3)}</span>
                        </td>
                        <td className="num">{formatMetric(result.fitMs, 0)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => setExpanded(expanded === result.id ? null : result.id)}
                            data-testid={`expand-${result.id}`}
                          >
                            {expanded === result.id ? '閉じる' : '詳細'}
                          </button>
                        </td>
                      </tr>
                      {expanded === result.id ? (
                        <tr className="detail-row">
                          <td colSpan={10}>
                            <div className="ml-detail-grid">
                              <div>
                                <h3>フォールド別</h3>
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
                                    {result.cv.folds.map((fold) => (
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
                              <div>
                                <h3>パラメータ</h3>
                                <ul className="ml-param-list">
                                  <li>encoding: {result.encoding}</li>
                                  {Object.entries(result.params).map(([key, value]) => (
                                    <li key={key}>
                                      {key}: {String(value)}
                                    </li>
                                  ))}
                                </ul>
                                <h3>特徴量の寄与</h3>
                                <ul className="ml-importance-list">
                                  {result.importance.slice(0, 5).map((entry) => (
                                    <li key={entry.label}>
                                      <span>{entry.label}</span>
                                      <span className="ml-importance-bar">
                                        <i style={{ width: `${Math.min(100, entry.weight * 100)}%` }} />
                                      </span>
                                      <b>{(entry.weight * 100).toFixed(1)}%</b>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="チャンピオンの比較" subtitle="今回の最良候補と、運用チャンピオンの関係。" testId="champion-comparison">
            <div className="ml-compare">
              <div>
                <span className="ml-eyebrow">運用チャンピオン</span>
                <b>{run.operational?.label ?? '—'}</b>
                <span>RMSE {formatMetric(run.operational?.test.rmse ?? null)}</span>
                <span>R² {formatMetric(run.operational?.test.r2 ?? null, 3)}</span>
              </div>
              <div>
                <span className="ml-eyebrow">今回の最良候補</span>
                <b>{last?.candidateLabel ?? champion?.label ?? '—'}</b>
                <span>RMSE {formatMetric(last?.candidateRmse ?? null)}</span>
                <span>R² {formatMetric(last?.candidateR2 ?? null, 3)}</span>
              </div>
              <div>
                <span className="ml-eyebrow">判定</span>
                <b>
                  {last ? (last.decision === 'PROMOTED' ? '昇格' : last.decision === 'FAILED' ? '失敗' : '前回維持') : '—'}
                </b>
                <span>{last ? formatSigned(last.deltaPercent, 2) : '—'}%</span>
                <span className="ml-reason">{last?.reason}</span>
              </div>
            </div>
          </Panel>
        </>
      ) : (
        <Panel title="まだ学習していません" subtitle="上の設定で学習を開始してください。">
          <p className="ml-hint">
            {project.rows.length < 12
              ? '先に「プロジェクト・データ」で実測データを用意してください。'
              : `${project.rows.length} 行のデータが準備できています。7 アルゴリズムを同一条件で比較します。`}
          </p>
        </Panel>
      )}

      {evolution.length > 0 ? (
        <Panel title="再学習の系譜" subtitle="データが増えるたびに、チャンピオンがどう変わったか。" testId="arena-history">
          <ol className="ml-timeline">
            {[...evolution]
              .sort((a, b) => b.round - a.round)
              .map((entry) => (
                <li key={entry.id} className={entry.decision.toLowerCase()}>
                  <span className="ml-timeline-round">第 {entry.round} 回</span>
                  <span className="ml-timeline-rows">{entry.rows} 行</span>
                  <Badge tone={entry.decision === 'PROMOTED' ? 'accent' : entry.decision === 'FAILED' ? 'danger' : 'warn'}>
                    {entry.decision}
                  </Badge>
                  <span className="ml-timeline-body">
                    {entry.candidateLabel} RMSE {formatMetric(entry.candidateRmse)} → {entry.championLabel} RMSE{' '}
                    {formatMetric(entry.championRmse)}
                  </span>
                  <span className="ml-timeline-delta">{formatSigned(entry.deltaPercent, 2)}%</span>
                </li>
              ))}
          </ol>
        </Panel>
      ) : null}
    </div>
  );
}
