import { useMemo, useState } from 'react';
import { useModel } from '../../state/ModelProvider';
import { ModelBar } from '../sheet/ModelBar';
import { Badge } from '../../components/ui';
import { modelStats } from '../../engine/cost/engine';
import { downloadText, exportJson, fileStem } from '../../lib/modelExport';
import { formatMoney, formatPercent, formatTimestamp, formatRate } from '../../lib/format';

type Tab = 'summary' | 'formulas' | 'diagnostics' | 'json';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'summary', label: 'モデル要約' },
  { id: 'formulas', label: '数式' },
  { id: 'diagnostics', label: '診断' },
  { id: 'json', label: 'JSON' },
];

/** Phase 2 placeholder that already carries the Phase 1 facts an audit needs. */
export function DocsTool() {
  const { model, evaluation, graph, status, notify } = useModel();
  const [tab, setTab] = useState<Tab>('summary');
  const [copied, setCopied] = useState(false);

  const json = useMemo(() => (model ? JSON.stringify(model, null, 2) : ''), [model]);

  if (status !== 'ready' || !model || !evaluation || !graph) {
    return (
      <div className="tool-body">
        <div className={`loading-pane${status === 'error' ? ' error' : ''}`}>
          {status === 'loading' ? 'モデルを読み込んでいます…' : 'モデルを読み込めませんでした。'}
        </div>
      </div>
    );
  }

  const stats = modelStats(model, evaluation);
  const formulaItems = evaluation.items.filter((item) => item.usesFormula);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      notify('モデル JSON をコピーしました。');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notify('コピーできませんでした。テキストを選択してコピーしてください。');
    }
  };

  return (
    <div className="tool-body docs-tool">
      <ModelBar />
      <section className="phase-hero">
        <div className="phase-hero-text">
          <span className="pane-title">白羽 · 仕様・監査</span>
          <h2>
            計算の根拠を、そのまま残す。 <Badge tone="soft">Phase 2</Badge>
          </h2>
          <p>
            モデルの要約・数式の一覧・診断・完全な JSON をひとつの画面にまとめています。この画面の内容はすべてブラウザ内の計算結果で、
            Phase 2 ではスナップショット間の差分と監査ログの通時比較が加わります。
          </p>
        </div>
        <div className="phase-hero-stats">
          <div>
            <span>モデル ID</span>
            <b className="mono small">{model.id}</b>
          </div>
          <div>
            <span>更新</span>
            <b className="small">{formatTimestamp(model.updatedAt)}</b>
          </div>
          <div>
            <span>数式</span>
            <b>
              {stats.formulaCount} / {stats.itemCount}
            </b>
          </div>
        </div>
      </section>

      <div className="docs-tabs" role="tablist" aria-label="仕様・監査の表示">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            className="tab"
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {tab === 'summary' ? (
        <section className="docs-card">
          <div className="docs-title">
            <h3>{model.name}</h3>
            {model.nameEn ? <span>{model.nameEn}</span> : null}
          </div>
          {model.description ? <p className="docs-desc">{model.description}</p> : null}
          <dl className="docs-grid">
            <div>
              <dt>通貨</dt>
              <dd>{model.currency}</dd>
            </div>
            <div>
              <dt>総原価（{evaluation.scenarioName}）</dt>
              <dd>{formatMoney(evaluation.grandTotal, model.currency)}</dd>
            </div>
            <div>
              <dt>単位原価</dt>
              <dd>
                {formatMoney(evaluation.costPerOutput, model.currency)} / {model.economics.outputUnitName}
              </dd>
            </div>
            <div>
              <dt>目標単位原価</dt>
              <dd>{formatMoney(evaluation.margin.targetUnitCost, model.currency)}</dd>
            </div>
            <div>
              <dt>粗利率</dt>
              <dd>{formatPercent(evaluation.margin.marginRate, 1)}</dd>
            </div>
            <div>
              <dt>目標粗利率</dt>
              <dd>{formatPercent(evaluation.margin.targetMarginRate, 0)}</dd>
            </div>
            <div>
              <dt>カテゴリ</dt>
              <dd>{stats.categoryCount}</dd>
            </div>
            <div>
              <dt>品目</dt>
              <dd>{stats.itemCount}</dd>
            </div>
            <div>
              <dt>定数</dt>
              <dd>{stats.constantCount}</dd>
            </div>
            <div>
              <dt>シナリオ</dt>
              <dd>{stats.scenarioCount}</dd>
            </div>
            <div>
              <dt>依存の深さ</dt>
              <dd>{stats.maxDepth}</dd>
            </div>
            <div>
              <dt>診断</dt>
              <dd>
                エラー {stats.errorCount} / 注意 {stats.warnCount}
              </dd>
            </div>
          </dl>

          <h4>シナリオ</h4>
          <table className="docs-table">
            <thead>
              <tr>
                <th scope="col">名前</th>
                <th scope="col">種別</th>
                <th scope="col">上書き</th>
                <th scope="col">メモ</th>
              </tr>
            </thead>
            <tbody>
              {model.scenarios.map((scenario) => (
                <tr key={scenario.id}>
                  <td>{scenario.name}</td>
                  <td>{scenario.kind}</td>
                  <td>{scenario.overrides.length} 件</td>
                  <td>{scenario.note ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h4>定数</h4>
          <table className="docs-table">
            <thead>
              <tr>
                <th scope="col">キー</th>
                <th scope="col">内容</th>
                <th scope="col">値</th>
              </tr>
            </thead>
            <tbody>
              {model.constants.map((constant) => (
                <tr key={constant.key}>
                  <td className="mono">{constant.key}</td>
                  <td>{constant.label}</td>
                  <td className="num">
                    {formatRate(constant.value)}
                    {constant.unit ? ` ${constant.unit}` : ''}
                  </td>
                </tr>
              ))}
              {model.constants.length === 0 ? (
                <tr>
                  <td colSpan={3}>定数はありません。</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </section>
      ) : null}

      {tab === 'formulas' ? (
        <section className="docs-card">
          <h3>数式の一覧</h3>
          <p className="docs-desc">
            評価順は依存関係から決まります。{formulaItems.length} 行が数式、{stats.itemCount - formulaItems.length} 行が固定単価です。
          </p>
          <table className="docs-table">
            <thead>
              <tr>
                <th scope="col">コード</th>
                <th scope="col">品目</th>
                <th scope="col">数式</th>
                <th scope="col">上流</th>
                <th scope="col" className="num">
                  単価
                </th>
              </tr>
            </thead>
            <tbody>
              {formulaItems.map((item) => (
                <tr key={item.itemId}>
                  <td className="mono">{item.code}</td>
                  <td>{item.name}</td>
                  <td className="mono small">{item.formula}</td>
                  <td className="small">
                    {(graph.byId[item.itemId]?.dependencies ?? [])
                      .map((id) => model.items.find((entry) => entry.id === id)?.code ?? '?')
                      .join(', ') || '—'}
                  </td>
                  <td className="num">{formatRate(item.unitCost)}</td>
                </tr>
              ))}
              {formulaItems.length === 0 ? (
                <tr>
                  <td colSpan={5}>数式の行はありません。</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </section>
      ) : null}

      {tab === 'diagnostics' ? (
        <section className="docs-card">
          <h3>診断</h3>
          <p className="docs-desc">
            エンジンがこのモデルを評価したときに返した内容です。エラーがある行は 0 として計算され、参照している行にも影響します。
          </p>
          {evaluation.issues.length === 0 ? (
            <p className="docs-ok">診断はありません。すべての行が計算でき、循環参照も検出されていません。</p>
          ) : (
            <ul className="diag-list">
              {evaluation.issues.map((issue, index) => (
                <li key={`${issue.code}-${index}`} className={issue.severity}>
                  <span className="diag-severity">{issue.severity === 'error' ? 'ERROR' : 'WARN'}</span>
                  <span className="diag-code">{issue.code}</span>
                  <span>{issue.message}</span>
                </li>
              ))}
            </ul>
          )}
          <h4>依存関係</h4>
          <p className="docs-desc">
            {graph.nodes.length} ノード・{graph.edges.length} エッジ。
            {graph.cycle ? ` 循環参照: ${graph.cycle.join(' → ')}` : ' 循環参照はありません。'}
            {graph.missing.length > 0 ? ` 未定義の参照: ${graph.missing.join(', ')}` : ''}
          </p>
        </section>
      ) : null}

      {tab === 'json' ? (
        <section className="docs-card">
          <div className="json-head">
            <div>
              <h3>モデル JSON</h3>
              <p className="docs-desc">この文字列がそのまま「読込」で復元できます。書き出しと同じ形式です。</p>
            </div>
            <div className="json-actions">
              <button type="button" className="btn btn-sm" onClick={() => void copy()}>
                {copied ? 'コピー済み' : 'コピー'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => downloadText(exportJson(model), `${fileStem(model)}.json`, 'application/json')}
              >
                ダウンロード
              </button>
            </div>
          </div>
          <pre className="json-view" data-testid="model-json">
            {json}
          </pre>
        </section>
      ) : null}

      <section className="phase-next">
        <h3>Phase 2 で加わるもの</h3>
        <ul>
          <li>スナップショット間の差分表示（どの行が、いつ、いくら動いたか）。</li>
          <li>監査ログ（操作の通時記録）と、提出用の PDF 監査レポート。</li>
          <li>数式の変更履歴と、承認フローの記録。</li>
        </ul>
      </section>
    </div>
  );
}
