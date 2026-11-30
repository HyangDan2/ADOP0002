import { useEffect, useMemo, useState } from 'react';
import { useModel } from '../../state/ModelProvider';
import { ModelBar } from '../sheet/ModelBar';
import { FormulaBuilder } from './FormulaBuilder';
import { DependencyGraphView } from './DependencyGraphView';
import { ancestorsOf, descendantsOf } from '../../engine/cost/dag';
import { formatMoney, formatPercent, formatQuantity, formatRate } from '../../lib/format';
import { Badge } from '../../components/ui';

function targetFromHash(): string | null {
  const parts = window.location.hash.split('/');
  return parts.length >= 3 ? decodeURIComponent(parts[2]) : null;
}

export function BuilderTool() {
  const { model, evaluation, graph, status, update, notify } = useModel();
  const [selectedId, setSelectedId] = useState<string | null>(() => targetFromHash());

  useEffect(() => {
    const onHash = () => {
      const next = targetFromHash();
      if (next) setSelectedId(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const targetId = useMemo(() => {
    if (selectedId && model?.items.some((item) => item.id === selectedId)) return selectedId;
    const formulaItem = model?.items.find((item) => item.formula);
    return formulaItem?.id ?? model?.items[0]?.id ?? null;
  }, [model, selectedId]);

  if (status !== 'ready' || !model || !evaluation || !graph) {
    return (
      <div className="tool-body">
        <div className={`loading-pane${status === 'error' ? ' error' : ''}`}>
          {status === 'loading' ? 'モデルを読み込んでいます…' : 'モデルを読み込めませんでした。'}
        </div>
      </div>
    );
  }

  const selected = targetId ? graph.byId[targetId] : undefined;
  const upstream = selected ? [...ancestorsOf(graph, selected.id)] : [];
  const downstream = selected ? [...descendantsOf(graph, selected.id)] : [];
  const item = model.items.find((entry) => entry.id === targetId);
  const itemEval = targetId ? evaluation.byId[targetId] : undefined;

  const applyFormula = (itemId: string, formula: string | undefined) => {
    update((current) => ({
      ...current,
      items: current.items.map((entry) => (entry.id === itemId ? { ...entry, formula } : entry)),
    }));
    notify(formula ? '数式を適用しました。' : '固定単価に戻しました。');
  };

  const clearFormula = (itemId: string) => {
    update((current) => ({
      ...current,
      items: current.items.map((entry) =>
        entry.id === itemId ? { ...entry, formula: undefined, unitCost: itemEval?.unitCost ?? entry.unitCost } : entry,
      ),
    }));
    notify('数式を外し、現在の計算値を固定単価として残しました。');
  };

  return (
    <div className="tool-body builder-tool">
      <ModelBar />
      <div className="builder-bar">
        <span className="bar-label">花菱</span>
        <span className="builder-summary">
          {graph.nodes.length} ノード · {graph.edges.length} 依存 · 最大 {Math.max(0, ...graph.nodes.map((node) => node.depth))} 層
          {graph.cycle ? <Badge tone="danger">循環参照あり</Badge> : null}
          {graph.missing.length > 0 ? <Badge tone="warn">未定義参照 {graph.missing.length}</Badge> : null}
        </span>
        <span className="scenario-pill">シナリオ: {evaluation.scenarioName}</span>
        <a className="btn btn-sm" href="#/sheet">
          白妙（シート）へ
        </a>
      </div>

      <div className="builder-stage">
        <div className="builder-side">
          <FormulaBuilder
            model={model}
            evaluation={evaluation}
            targetId={targetId}
            onSelectTarget={(id) => setSelectedId(id)}
            onApply={applyFormula}
            onClearFormula={clearFormula}
          />

          {selected && item ? (
            <section className="inspector-card" aria-label="ノードの詳細">
              <header className="inspector-head">
                <span className="pane-title">選択中</span>
                <span className="inspector-cat">
                  <span
                    className="dot"
                    style={{ background: model.categories.find((entry) => entry.id === selected.categoryId)?.color }}
                    aria-hidden="true"
                  />
                  {model.categories.find((entry) => entry.id === selected.categoryId)?.name ?? '未分類'}
                </span>
              </header>
              <div className="inspector-title">
                <b>{item.name}</b>
                <code>{item.code}</code>
              </div>
              <dl className="inspector-grid">
                <div>
                  <dt>数量</dt>
                  <dd>
                    {formatQuantity(itemEval?.quantity ?? item.quantity)} {item.unit}
                  </dd>
                </div>
                <div>
                  <dt>単価</dt>
                  <dd>{formatRate(itemEval?.unitCost ?? 0)}</dd>
                </div>
                <div>
                  <dt>金額</dt>
                  <dd>{formatMoney(itemEval?.amount ?? 0, model.currency)}</dd>
                </div>
                <div>
                  <dt>構成比</dt>
                  <dd>{formatPercent(itemEval?.share ?? 0, 1)}</dd>
                </div>
                <div>
                  <dt>層</dt>
                  <dd>L{selected.depth}</dd>
                </div>
                <div>
                  <dt>種別</dt>
                  <dd>{selected.usesFormula ? '数式' : '固定'}</dd>
                </div>
              </dl>
              {item.formula ? <pre className="inspector-formula">{item.formula}</pre> : null}
              {itemEval?.error ? <p className="inspector-error">{itemEval.error}</p> : null}
              <div className="inspector-links">
                <div>
                  <span className="detail-label">上流 {upstream.length}</span>
                  <div className="ref-chips">
                    {upstream.length === 0 ? <span className="ref-empty">なし</span> : null}
                    {upstream.map((id) => {
                      const node = graph.byId[id];
                      return (
                        <button key={id} type="button" className="ref-chip" onClick={() => setSelectedId(id)}>
                          {node.code}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <span className="detail-label">下流 {downstream.length}</span>
                  <div className="ref-chips">
                    {downstream.length === 0 ? <span className="ref-empty">なし</span> : null}
                    {downstream.map((id) => {
                      const node = graph.byId[id];
                      return (
                        <button key={id} type="button" className="ref-chip" onClick={() => setSelectedId(id)}>
                          {node.code}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          ) : null}
        </div>

        <div className="builder-graph-card">
          <DependencyGraphView
            model={model}
            graph={graph}
            evaluation={evaluation}
            selectedId={selectedId}
            onSelect={(id) => setSelectedId(id || null)}
          />
        </div>
      </div>
    </div>
  );
}
