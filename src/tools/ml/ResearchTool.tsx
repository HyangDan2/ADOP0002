import { useMl } from '../../state/MlProvider';
import { Panel } from './shared';
import { OverviewView } from './research/OverviewView';
import { ModelArenaView } from './research/ModelArenaView';
import { ModelEvolutionView } from './research/ModelEvolutionView';
import { CostSensitivityView } from './research/CostSensitivityView';
import { CostLandscapeView } from './research/CostLandscapeView';
import { ModelDiagnosticsView } from './research/ModelDiagnosticsView';
import { WhatIfView } from './research/WhatIfView';

export type ResearchView = 'overview' | 'arena' | 'evolution' | 'sensitivity' | 'landscape' | 'diagnostics' | 'whatif';

const TITLES: Record<ResearchView, { jp: string; en: string; hint: string }> = {
  overview: { jp: '研究概観', en: 'Research Overview', hint: 'チャンピオン・リーダーボード・主要チャート' },
  arena: { jp: 'モデル・アリーナ', en: 'Model Arena', hint: 'モデル比較と詳細' },
  evolution: { jp: 'モデルの進化', en: 'Model Evolution', hint: 'ラウンドごとの推移と交代' },
  sensitivity: { jp: 'コスト感受性', en: 'Cost Sensitivity', hint: 'Permutation Importance・PDP' },
  landscape: { jp: 'コスト地形', en: 'Cost Landscape', hint: '2D / 3D 応答曲面' },
  diagnostics: { jp: 'モデル診断', en: 'Diagnostics', hint: '残差・誤差分布・水準別誤差' },
  whatif: { jp: 'What-if', en: 'What-if', hint: '仕様変更と基準比較' },
};

/**
 * The Research section's shell. Detail charts that used to sit on the dashboard
 * live here, each on its own route; the workspace drawer is the only navigation
 * strip, so this page carries just a breadcrumb of where it is.
 */
export function ResearchTool(props: { view: ResearchView }) {
  const { project, run } = useMl();
  const meta = TITLES[props.view];

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  if (!run) {
    return (
      <div className="tool-body">
        <Panel title="まだ評価がありません" subtitle="研究ビューは学習結果から描かれます。" testId="research-empty">
          <p className="ml-hint">
            学習画面でアルゴリズムを実行すると、{meta.en} が実際の holdout 行と評価結果から描かれます。
          </p>
          <div className="md-detail-actions">
            <a className="btn btn-sm btn-primary" href="#/training">
              学習を開く →
            </a>
            <a className="btn btn-sm" href="#/dataset">
              データセットを開く →
            </a>
          </div>
        </Panel>
      </div>
    );
  }

  return (
    <div className="tool-body research-body" data-testid={`research-page-${props.view}`}>
      <div className="research-breadcrumb">
        <span className="ml-eyebrow">Research</span>
        <span className="research-crumb-sep">/</span>
        <b>{meta.jp}</b>
        <span className="research-crumb-en">{meta.en}</span>
        <span className="research-crumb-hint">{meta.hint}</span>
        <span className="research-crumb-meta">
          第 {run.round} 回 · {run.rows} 行 · holdout {run.actual.length} 行
        </span>
      </div>

      {props.view === 'overview' ? <OverviewView /> : null}
      {props.view === 'arena' ? <ModelArenaView /> : null}
      {props.view === 'evolution' ? <ModelEvolutionView /> : null}
      {props.view === 'sensitivity' ? <CostSensitivityView /> : null}
      {props.view === 'landscape' ? <CostLandscapeView /> : null}
      {props.view === 'diagnostics' ? <ModelDiagnosticsView /> : null}
      {props.view === 'whatif' ? <WhatIfView /> : null}
    </div>
  );
}
