import type { ReactNode } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { formatMetric, formatSigned } from './shared';
import { datasetStats } from '../../engine/ml/revisions';
import { formatTimestamp, timeAgo } from '../../lib/format';
import { pageHref } from '../../components/WorkspaceDrawer';
import type { PageId } from '../../adapters/registry';

/**
 * WO-06 — the overview is five summaries, nothing else.
 *
 * Each card answers one question and links to the screen that owns the detail
 * (Dataset, Registry, Training, Research > Evolution). Charts that used to
 * crowd this page now live under Research.
 */
export function OverviewTool() {
  const { project, projects, run, summary, evolution, training, registry, trainingRecords, snapshots } = useMl();

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const stats = datasetStats(project);
  const operational = run?.operational ?? summary?.operational ?? null;
  const championVersion = registry.versions.find((entry) => entry.id === registry.championVersionId) ?? null;
  const okResults = (run?.results ?? []).filter((result) => result.status === 'ok');
  const best = okResults.reduce<number | null>((value, result) => (value === null || result.test.rmse < value ? result.test.rmse : value), null);
  const worst = okResults.reduce<number | null>((value, result) => (value === null || result.test.rmse > value ? result.test.rmse : value), null);
  const ordered = [...evolution].sort((a, b) => a.round - b.round);
  const first = ordered.find((entry) => entry.championRmse !== null) ?? null;
  const last = [...ordered].reverse().find((entry) => entry.championRmse !== null) ?? null;
  const deltaPercent =
    first && last && first.championRmse && last.championRmse
      ? ((last.championRmse - first.championRmse) / first.championRmse) * 100
      : null;

  const spark = ordered.filter((entry) => entry.championRmse !== null).map((entry) => entry.championRmse as number);
  const sparkPath = spark.length > 1 ? sparkline(spark) : null;

  const lastRun = trainingRecords[0] ?? null;

  const card = (props: {
    id: string;
    eyebrow: string;
    title: string;
    children: ReactNode;
    action: { label: string; page: PageId };
    foot?: ReactNode;
  }) => (
    <section className="ov-card" data-testid={props.id}>
      <span className="ov-eyebrow">{props.eyebrow}</span>
      <h2>{props.title}</h2>
      <div className="ov-body">{props.children}</div>
      {props.foot ? <div className="ov-foot">{props.foot}</div> : null}
      <a className="ov-link" href={pageHref(props.action.page)} onClick={() => { window.location.hash = pageHref(props.action.page); }}>
        {props.action.label} →
      </a>
    </section>
  );

  return (
    <div className="tool-body ml-overview">
      <div className="ov-grid">
        {card({
          id: 'card-dataset',
          eyebrow: 'Dataset Summary',
          title: `${formatMetric(project.rows.length, 0)} 行`,
          action: { label: 'データセットを開く', page: 'dataset' },
          foot: (
            <>
              <Badge tone="soft">X {project.features.length}</Badge>
              <Badge tone="soft">batch {stats.batches}</Badge>
              <Badge tone="soft">source {Object.keys(stats.bySource).length}</Badge>
            </>
          ),
          children: (
            <>
              <p className="ov-line">
                目的変数 <b>{project.target.name}</b>
                {project.target.unit ? ` (${project.target.unit})` : ''} ·{' '}
                {project.rows.length === 0 ? '実測行なし' : `最終更新 ${timeAgo(project.updatedAt)}`}
              </p>
              <p className="ov-sub">
                {Object.entries(stats.bySource)
                  .map(([source, value]) => `${source} ${value}`)
                  .join(' · ') || '生成・CSV・手入力で追加すると、ここに内訳が出ます。'}
              </p>
            </>
          ),
        })}

        {card({
          id: 'card-champion',
          eyebrow: 'Global Champion',
          title: operational?.label ?? '未学習',
          action: { label: 'モデル・レジストリを開く', page: 'registry' },
          foot: (
            <>
              <Badge tone={operational?.retained ? 'warn' : 'accent'}>
                {operational?.retained ? '前回モデル維持' : operational ? '今回の学習で採用' : '未学習'}
              </Badge>
              {championVersion ? <Badge tone="soft">v{championVersion.version}</Badge> : null}
            </>
          ),
          children: (
            <div className="ov-metrics">
              <div>
                <span>Test RMSE</span>
                <b data-testid="champion-rmse">{formatMetric(operational?.test.rmse ?? null)}</b>
              </div>
              <div>
                <span>Test MAE</span>
                <b>{formatMetric(operational?.test.mae ?? null)}</b>
              </div>
              <div>
                <span>Test R²</span>
                <b data-testid="champion-r2">{formatMetric(operational?.test.r2 ?? null, 3)}</b>
              </div>
              <div>
                <span>CV RMSE</span>
                <b>{formatMetric(operational?.cvRmse ?? null)}</b>
              </div>
            </div>
          ),
        })}

        {card({
          id: 'card-performance',
          eyebrow: 'Model Performance',
          title: best === null ? '—' : `最良 RMSE ${formatMetric(best)}`,
          action: { label: 'Model Arena で比較', page: 'arena' },
          foot: (
            <>
              <Badge tone="soft">{okResults.length} モデル評価</Badge>
              {run ? <Badge tone="soft">holdout {run.actual.length} 行</Badge> : null}
            </>
          ),
          children: (
            <p className="ov-line">
              {okResults.length === 0
                ? '学習を実行すると、7 アルゴリズムの順位とばらつきがここに出ます。'
                : `今回の候補は RMSE ${formatMetric(best)} – ${formatMetric(worst)} の範囲。${
                    run?.championId && best !== null
                      ? `最良候補は ${run.results.find((entry) => entry.id === run.championId)?.label ?? '—'} です。`
                      : ''
                  }`}
            </p>
          ),
        })}

        {card({
          id: 'card-evolution',
          eyebrow: 'Learning Evolution',
          title: ordered.length === 0 ? '再学習なし' : `${ordered.length} ラウンド`,
          action: { label: 'モデルの進化を見る', page: 'evolution' },
          foot: (
            <>
              <Badge tone="soft">{snapshots.length} スナップショット</Badge>
              {deltaPercent !== null ? (
                <Badge tone={deltaPercent <= 0 ? 'accent' : 'warn'}>{formatSigned(deltaPercent, 1)}%</Badge>
              ) : null}
            </>
          ),
          children: (
            <>
              <p className="ov-line">
                {deltaPercent === null
                  ? '2 回以上学習すると、チャンピオンの RMSE がどう動いたかをここで追えます。'
                  : `初回 ${formatMetric(first?.championRmse ?? null)} → 最新 ${formatMetric(last?.championRmse ?? null)}（RMSE）。`}
              </p>
              {sparkPath ? (
                <svg className="ov-spark" viewBox="0 0 160 40" role="img" aria-label="チャンピオン RMSE の推移">
                  <path d={sparkPath} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
              ) : null}
            </>
          ),
        })}

        {card({
          id: 'card-training',
          eyebrow: 'Training Status',
          title: training.active
            ? `学習中 ${training.done}/${training.total}`
            : lastRun
              ? `第 ${lastRun.round} 回 · ${formatMetric(lastRun.elapsedMs, 0)} ms`
              : 'まだ学習していません',
          action: { label: '学習を開く', page: 'training' },
          foot: (
            <>
              <Badge tone={training.active ? 'accent' : 'soft'}>{training.active ? '実行中' : '待機'}</Badge>
              {lastRun ? <Badge tone="soft">{lastRun.decision === 'PROMOTED' ? '昇格' : lastRun.decision === 'FAILED' ? '失敗' : '前回維持'}</Badge> : null}
            </>
          ),
          children: (
            <p className="ov-line">
              {training.active
                ? `${training.algorithm ?? '準備中'} · ${training.phase === 'cv' ? '交差検証' : training.phase === 'promote' ? 'チャンピオン比較' : '学習'}`
                : lastRun
                  ? `${formatTimestamp(lastRun.at)} · ${lastRun.rows} 行 · ${lastRun.note}`
                  : `${project.rows.length < 12 ? `あと ${12 - project.rows.length} 行で学習できます。` : '実測データの準備ができています。'}`}
            </p>
          ),
        })}
      </div>

      <div className="ov-note">
        <span>
          詳細な分析（リーダーボード・残差・感受性・地形・診断・What-if）は Research セクションにあります。
        </span>
        <span className="ov-note-meta">
          {projects.length} プロジェクト · {registry.versions.length} モデル · {trainingRecords.length} 学習記録
        </span>
      </div>
    </div>
  );
}

function sparkline(values: number[]): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = values.length > 1 ? 152 / (values.length - 1) : 0;
  return values
    .map((value, index) => {
      const x = 4 + step * index;
      const y = 36 - ((value - min) / span) * 32;
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');
}
