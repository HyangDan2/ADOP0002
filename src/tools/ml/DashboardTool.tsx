import { useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Panel } from './shared';
import { ProgressBar } from './charts';
import { ALGORITHM_META, ALGORITHM_ORDER } from '../../engine/ml/types';
import { OverviewView } from './research/OverviewView';
import { ModelArenaView } from './research/ModelArenaView';
import { ModelEvolutionView } from './research/ModelEvolutionView';
import { CostSensitivityView } from './research/CostSensitivityView';
import { CostLandscapeView } from './research/CostLandscapeView';
import { ModelDiagnosticsView } from './research/ModelDiagnosticsView';
import { WhatIfView } from './research/WhatIfView';

type ResearchTab = 'overview' | 'arena' | 'evolution' | 'sensitivity' | 'landscape' | 'diagnostics' | 'whatif';

const TABS: Array<{ id: ResearchTab; no: string; jp: string; label: string; hint: string }> = [
  { id: 'overview', no: '00', jp: '概観', label: 'Overview', hint: 'チャンピオン・リーダーボード・要約' },
  { id: 'arena', no: '01', jp: 'モデル・アリーナ', label: 'Model Arena', hint: '性能比較とモデル詳細' },
  { id: 'evolution', no: '02', jp: 'モデルの進化', label: 'Model Evolution', hint: 'データ量と性能の推移・交代' },
  { id: 'sensitivity', no: '03', jp: 'コスト感受性', label: 'Cost Sensitivity', hint: 'Permutation Importance・PDP' },
  { id: 'landscape', no: '04', jp: 'コスト地形', label: 'Cost Landscape', hint: '2D / 3D 応答曲面' },
  { id: 'diagnostics', no: '05', jp: 'モデル診断', label: 'Diagnostics', hint: '残差・誤差分布・水準別誤差' },
  { id: 'whatif', no: '06', jp: 'What-if', label: 'Simulator', hint: '仕様変更と基準比較' },
];

/**
 * 白花館 ダッシュボード — the Visual Research Center shell (Phase 2).
 *
 * Seven sections share one tab strip: the overview keeps the original
 * one-glance dashboard, and VIS-01…VIS-06 go deeper into the same run. Every
 * number on every tab comes from the engine (models, holdout rows, evolution
 * log) — nothing here is illustrative.
 */
export function DashboardTool() {
  const { project, projects, run, training, train, createSampleProject } = useMl();
  const [tab, setTab] = useState<ResearchTab>('overview');

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const hasRun = Boolean(run && run.operational);
  // The boot seed already installs one sample project; the step must not offer
  // to create a second identical one.
  const sampleProject = projects.find((entry) => entry.domain === 'parts-cost') ?? null;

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
                <p>
                  {sampleProject
                    ? `${sampleProject.name}${sampleProject.rows > 0 ? `（${sampleProject.rows} 行）` : '（スキーマのみ・実測行なし）'} が既にあります。新しく作らずにこのプロジェクトを使います。`
                    : '部品原価モデリング（20 種 × 5 仕様）。X 6 変数・Y = Cost。'}
                </p>
                <button type="button" className="btn" onClick={() => void createSampleProject()} data-testid="create-sample">
                  {sampleProject ? '既存のサンプルを開く' : 'サンプルを作成'}
                </button>
              </div>
            </div>
            <div className={`ml-step ${project.rows.length >= 12 ? 'done' : ''}`}>
              <span className="ml-step-no">2</span>
              <div>
                <b>データ</b>
                <p>
                  {project.rows.length > 0
                    ? `${project.rows.length} 行の実測データがあります。`
                    : 'まだ実測行がありません。データ画面で 200 行を生成してください。'}
                </p>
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

      {hasRun ? (
        <>
          <nav className="viz-tabs" aria-label="Visual Research Center">
            <div className="viz-tabs-head">
              <span className="ml-eyebrow">Visual Research Center</span>
              <span className="viz-tabs-meta">
                第 {run?.round} 回 · {run?.rows} 行 · holdout {run?.actual.length} 行
              </span>
            </div>
            <div className="viz-tab-strip" role="tablist">
              {TABS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === entry.id}
                  className={`viz-tab ${tab === entry.id ? 'active' : ''}`}
                  onClick={() => setTab(entry.id)}
                  title={entry.hint}
                  data-testid={`research-tab-${entry.id}`}
                >
                  <span className="viz-tab-no">{entry.no}</span>
                  <span className="viz-tab-text">
                    <b>{entry.jp}</b>
                    <em>{entry.label}</em>
                  </span>
                </button>
              ))}
            </div>
          </nav>

          <div className="viz-tab-panel" role="tabpanel" data-testid={`research-panel-${tab}`}>
            {tab === 'overview' ? <OverviewView /> : null}
            {tab === 'arena' ? <ModelArenaView /> : null}
            {tab === 'evolution' ? <ModelEvolutionView /> : null}
            {tab === 'sensitivity' ? <CostSensitivityView /> : null}
            {tab === 'landscape' ? <CostLandscapeView /> : null}
            {tab === 'diagnostics' ? <ModelDiagnosticsView /> : null}
            {tab === 'whatif' ? <WhatIfView /> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
