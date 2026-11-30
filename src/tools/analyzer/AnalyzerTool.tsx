import { useState } from 'react';
import { useModel } from '../../state/ModelProvider';
import { ModelBar } from '../sheet/ModelBar';
import { Badge } from '../../components/ui';
import { formatCompactMoney, formatDeltaMoney, formatMoney, formatPercent } from '../../lib/format';
import {
  loadAiSettings,
  propose,
  sessionApiKey,
  type ProposeResult,
} from '../../adapters/aiAdapter';
import type { EvolutionProposal } from '../../engine/cost/types';

const KIND_LABEL: Record<EvolutionProposal['kind'], string> = {
  'cost-reduction': '削減',
  formula: '数式',
  catalog: 'カタログ',
  structure: '構造',
};

const CAPABILITIES = [
  {
    key: 'sensitivity',
    title: '感度分析（One-at-a-time）',
    body: '主要費目の単価と数量を ±10% / ±25% 動かし、総原価と粗利率がどう動くかを順位付けします。トルネード図つき。',
    inputs: '現在のモデルにある数量・単価・定数だけで試算できます。',
  },
  {
    key: 'montecarlo',
    title: 'モンテカルロ試算',
    body: '為替・歩留まり・調達単価に分布を置き、総原価の P10 / P50 / P90 と目標超過確率を出します。',
    inputs: '分布の指定（一様・正規・三角）と試行回数をここで設定します。',
  },
  {
    key: 'benchmark',
    title: 'ベンチマーク照合',
    body: '単価カタログのレンジと各行を突き合わせ、レンジ外の行と差額を一覧にします。交渉材料として書き出せます。',
    inputs: '花暦（単価カタログ）のサンプル 20 件から開始します。',
  },
  {
    key: 'proposals',
    title: '進化提案の自動生成',
    body: '分析結果と AI 接続（任意）を組み合わせ、削減余地・数式改善・構造の見直しを提案します。',
    inputs: 'BYOK の接続設定。未設定でもローカルルールで動作します。',
  },
];

export function AnalyzerTool() {
  const { model, evaluation, status, notify } = useModel();
  const [result, setResult] = useState<ProposeResult | null>(null);
  const [busy, setBusy] = useState(false);

  const runProposals = async () => {
    if (!model || !evaluation) return;
    setBusy(true);
    try {
      const settings = loadAiSettings();
      const outcome = await propose({ model, evaluation }, settings, sessionApiKey.get());
      setResult(outcome);
      notify(
        `提案 ${outcome.proposals.length} 件を生成しました（${outcome.origin === 'ai' ? 'AI' : 'ローカルルール'}）。`,
      );
    } finally {
      setBusy(false);
    }
  };

  if (status !== 'ready' || !model || !evaluation) {
    return (
      <div className="tool-body">
        <div className={`loading-pane${status === 'error' ? ' error' : ''}`}>
          {status === 'loading' ? 'モデルを読み込んでいます…' : 'モデルを読み込めませんでした。'}
        </div>
      </div>
    );
  }

  const drivers = [...evaluation.items].sort((a, b) => b.amount - a.amount).slice(0, 6);
  const top3Share = drivers.slice(0, 3).reduce((sum, item) => sum + item.share, 0);
  const largest = drivers[0];
  const maxShare = Math.max(0.0001, ...drivers.map((item) => item.share));
  const concentration = [...evaluation.categories].sort((a, b) => b.share - a.share)[0];

  return (
    <div className="tool-body phase2-tool">
      <ModelBar />
      <section className="phase-hero">
        <div className="phase-hero-text">
          <span className="pane-title">千草 · データ分析</span>
          <h2>
            どこが動くと、いくら動くのか。 <Badge tone="soft">Phase 2</Badge>
          </h2>
          <p>
            感度分析・モンテカルロ・ベンチマーク照合をひとつの流れにまとめます。いまは Phase 1 の計算結果から、
            原価構造の事実だけを先に表示しています。下の機能は Phase 2 で有効化されます。
          </p>
        </div>
        <div className="phase-hero-stats">
          <div>
            <span>総原価</span>
            <b>{formatMoney(evaluation.grandTotal, model.currency)}</b>
          </div>
          <div>
            <span>上位 3 費目の集中度</span>
            <b>{formatPercent(top3Share, 1)}</b>
          </div>
          <div>
            <span>目標との差</span>
            <b className={evaluation.margin.costVariance > 0 ? 'over' : 'under'}>
              {evaluation.margin.costVariance > 0 ? '+' : ''}
              {formatMoney(evaluation.margin.costVariance, model.currency)}
            </b>
          </div>
        </div>
      </section>

      <div className="phase-grid">
        {CAPABILITIES.map((capability) => (
          <article key={capability.key} className="phase-card">
            <header>
              <span className="phase-tag">Phase 2</span>
              <h3>{capability.title}</h3>
            </header>
            <p>{capability.body}</p>
            <footer>{capability.inputs}</footer>
          </article>
        ))}
      </div>

      <section className="preview-panel">
        <header className="preview-head">
          <span className="pane-title">進化提案</span>
          <span className="preview-note">
            ローカルルールは決定的・通信なし。AI は接続して ON にしたときだけ使います。
          </span>
        </header>

        {!result ? (
          <div className="proposal-empty">
            <p>
              目標超過分・カテゴリ集中・カタログ外の単価・数式エラーを読み取り、金額付きの提案を出します。
              ここで生成しても、モデルが自動で書き換わることはありません。
            </p>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void runProposals()} disabled={busy}>
              {busy ? '生成中…' : '提案を生成'}
            </button>
          </div>
        ) : (
          <>
            <div className="proposal-meta">
              <Badge tone={result.origin === 'ai' ? 'accent' : 'soft'}>
                {result.origin === 'ai' ? 'AI 提案' : 'ローカルルール'}
              </Badge>
              <span>{result.proposals.length} 件 · {Math.round(result.elapsedMs)} ms</span>
              <button type="button" className="btn btn-sm" onClick={() => void runProposals()} disabled={busy}>
                {busy ? '生成中…' : '再生成'}
              </button>
            </div>
            {result.fallbackReason ? <p className="proposal-fallback">{result.fallbackReason}</p> : null}
            <ul className="proposal-list">
              {result.proposals.map((proposal) => (
                <li key={proposal.id} className="proposal-row">
                  <div className="proposal-head">
                    <span className={`proposal-kind kind-${proposal.kind}`}>{KIND_LABEL[proposal.kind]}</span>
                    <b>{proposal.title}</b>
                    {proposal.estimatedImpact !== undefined ? (
                      <span className="proposal-impact">{formatDeltaMoney(proposal.estimatedImpact, model.currency)}</span>
                    ) : null}
                    <span className="proposal-confidence">{formatPercent(proposal.confidence, 0)}</span>
                  </div>
                  <p className="proposal-detail">{proposal.detail}</p>
                  <div className="proposal-foot">
                    {proposal.targetCode ? <code>{proposal.targetCode}</code> : null}
                    {proposal.evidence.map((line) => (
                      <span key={line} className="proposal-evidence">
                        {line}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            <p className="proposal-note">
              提案は生成時点の数値にもとづきます。行を編集したら再生成してください。
            </p>
          </>
        )}
      </section>

      <section className="preview-panel">
        <header className="preview-head">
          <span className="pane-title">いま見えている事実</span>
          <span className="preview-note">Phase 1 の計算結果（{evaluation.scenarioName}）</span>
        </header>

        <div className="driver-list">
          {drivers.map((item, index) => (
            <div key={item.itemId} className="driver-row">
              <span className="driver-rank">{index + 1}</span>
              <span className="driver-code">{item.code}</span>
              <span className="driver-name">{item.name}</span>
              <span className="driver-bar">
                <span
                  style={{
                    width: `${(item.share / maxShare) * 100}%`,
                  }}
                />
              </span>
              <span className="driver-value">{formatCompactMoney(item.amount, model.currency)}</span>
              <span className="driver-share">{formatPercent(item.share, 1)}</span>
            </div>
          ))}
        </div>

        <div className="preview-facts">
          <p>
            <b>{largest?.code ?? '—'}</b> が最大の費目で、総原価の {formatPercent(largest?.share ?? 0, 1)} を占めています。
            ここが 10% 動くと総原価は {formatCompactMoney((largest?.amount ?? 0) * 0.1, model.currency)} 動きます。
          </p>
          <p>
            <b>{concentration?.name ?? '—'}</b> カテゴリが {formatPercent(concentration?.share ?? 0, 1)}。
            Phase 2 ではこのカテゴリを中心に感度を振ります。
          </p>
          <p className="preview-caveat">
            数値はモデルの現在値から算出した事実のみです。分布や確率は Phase 2 で導入します（推測値は表示しません）。
          </p>
        </div>
      </section>
    </div>
  );
}
