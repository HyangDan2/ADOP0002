import { useEffect, useState } from 'react';
import { useModel } from '../../state/ModelProvider';
import type {
  CostCategory,
  CostLineItem,
  CostModel,
  DependencyGraph,
  ItemEvaluation,
  ModelEvaluation,
} from '../../engine/cost/types';
import { checkFormula } from '../../engine/cost/evaluator';
import { createCategory, createLineItem, moveItem } from '../../engine/cost/model';
import { formatMoney, formatPercent, formatQuantity, formatRate } from '../../lib/format';
import { NumberCell, RateCell, TextCell } from './cells';

interface TableProps {
  model: CostModel;
  evaluation: ModelEvaluation;
  graph: DependencyGraph;
  collapsed: Set<string>;
  onToggleCategory: (id: string) => void;
  expandedItem: string | null;
  onToggleItem: (id: string | null) => void;
  onCollapseAll: (collapse: boolean) => void;
}

export function CostTable(props: TableProps) {
  const { model, evaluation, graph } = props;
  const { update } = useModel();
  const [confirmItem, setConfirmItem] = useState<string | null>(null);
  const [confirmCategory, setConfirmCategory] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmItem) return;
    const timer = window.setTimeout(() => setConfirmItem(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmItem]);

  const patchItem = (id: string, patch: Partial<CostLineItem>) =>
    update((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));

  const deleteItem = (id: string) => {
    update((current) => ({ ...current, items: current.items.filter((item) => item.id !== id) }));
    setConfirmItem(null);
    if (props.expandedItem === id) props.onToggleItem(null);
  };

  const addItem = (categoryId: string) => {
    const draft = createLineItem(model, categoryId);
    update((current) => ({ ...current, items: [...current.items, draft] }));
    props.onToggleItem(draft.id);
    window.setTimeout(() => {
      document.querySelector(`[data-item-id="${draft.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 40);
  };

  const moveWithinCategory = (categoryId: string, id: string, direction: -1 | 1) => {
    update((current) => {
      const members = current.items
        .map((item, index) => ({ item, index }))
        .filter((entry) => entry.item.categoryId === categoryId);
      const position = members.findIndex((entry) => entry.item.id === id);
      const neighbour = members[position + direction];
      if (!neighbour) return current;
      const next = [...current.items];
      next[members[position].index] = neighbour.item;
      next[neighbour.index] = members[position].item;
      return { ...current, items: next };
    });
  };

  const addCategory = () => {
    const category = createCategory(model.categories.length);
    update((current) => ({ ...current, categories: [...current.categories, category] }));
  };

  const patchCategory = (id: string, patch: Partial<CostCategory>) =>
    update((current) => ({
      ...current,
      categories: current.categories.map((category) => (category.id === id ? { ...category, ...patch } : category)),
    }));

  const removeCategory = (id: string) => {
    update((current) => ({
      ...current,
      categories: current.categories.filter((category) => category.id !== id),
      items: current.items.filter((item) => item.categoryId !== id),
    }));
    setConfirmCategory(null);
  };

  const allCollapsed = model.categories.every((category) => props.collapsed.has(category.id));

  return (
    <div className="sheet-card">
      <div className="sheet-toolbar">
        <span className="pane-title">原価シート</span>
        <span className="toolbar-hint">
          {model.items.length} 品目 · {model.categories.length} カテゴリ
        </span>
        <div className="toolbar-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => props.onCollapseAll(!allCollapsed)}
          >
            {allCollapsed ? 'すべて展開' : 'すべて畳む'}
          </button>
          <button type="button" className="btn btn-sm" onClick={addCategory} data-testid="add-category">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M12 5v14M5 12h14" strokeLinecap="round" />
            </svg>
            カテゴリ
          </button>
        </div>
      </div>

      <div className="sheet-scroll">
        <div className="sheet" role="table" aria-label="原価シート">
          <div className="sheet-head" role="row">
            <span role="columnheader">コード</span>
            <span role="columnheader">品目</span>
            <span role="columnheader">単位</span>
            <span role="columnheader" className="num">
              数量
            </span>
            <span role="columnheader">単価 / 数式</span>
            <span role="columnheader" className="num">
              金額
            </span>
            <span role="columnheader" aria-label="操作" />
          </div>

          {model.categories.map((category, categoryIndex) => {
            const members = model.items.filter((item) => item.categoryId === category.id);
            const categoryEval = evaluation.categories.find((entry) => entry.categoryId === category.id);
            const collapsed = props.collapsed.has(category.id);
            return (
              <div className="category-block" key={category.id} data-category-id={category.id}>
                <div className="category-row" role="row">
                  <button
                    type="button"
                    className="cat-toggle"
                    aria-expanded={!collapsed}
                    aria-label={`${category.name} を${collapsed ? '展開' : '畳む'}`}
                    onClick={() => props.onToggleCategory(category.id)}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <path d={collapsed ? 'M9 6l6 6-6 6' : 'M6 9l6 6 6-6'} strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <span className="cat-dot" style={{ background: category.color }} aria-hidden="true" />
                  <TextCell
                    value={category.name}
                    ariaLabel={`${category.name} のカテゴリ名`}
                    className="cat-name"
                    onCommit={(next) => {
                      const name = next.trim();
                      if (name) patchCategory(category.id, { name });
                    }}
                  />
                  <span className="cat-count">{members.length} 品目</span>
                  <span className="cat-subtotal">
                    {formatMoney(categoryEval?.subtotal ?? 0, model.currency)}
                    <em>{formatPercent(categoryEval?.share ?? 0, 1)}</em>
                  </span>
                  <span className="cat-actions">
                    <button
                      type="button"
                      className="icon-btn tiny"
                      aria-label={`${category.name} を上へ`}
                      disabled={categoryIndex === 0}
                      onClick={() =>
                        update((current) => ({ ...current, categories: moveItem(current.categories, categoryIndex, categoryIndex - 1) }))
                      }
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon-btn tiny"
                      aria-label={`${category.name} を下へ`}
                      disabled={categoryIndex === model.categories.length - 1}
                      onClick={() =>
                        update((current) => ({ ...current, categories: moveItem(current.categories, categoryIndex, categoryIndex + 1) }))
                      }
                    >
                      ↓
                    </button>
                    {confirmCategory === category.id ? (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => removeCategory(category.id)}>
                        削除する
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="icon-btn tiny"
                        aria-label={`${category.name} を削除`}
                        onClick={() => setConfirmCategory(category.id)}
                      >
                        ×
                      </button>
                    )}
                  </span>
                </div>

                {collapsed ? null : (
                  <>
                    {members.map((item, itemIndex) => {
                      const itemEval = evaluation.byId[item.id];
                      const expanded = props.expandedItem === item.id;
                      const errors = evaluation.issues.filter((issue) => issue.itemId === item.id);
                      return (
                        <div className="item-wrap" key={item.id}>
                          <div
                            className={`sheet-row${errors.some((issue) => issue.severity === 'error') ? ' row-error' : ''}${expanded ? ' expanded' : ''}`}
                            role="row"
                            data-item-id={item.id}
                          >
                            <span className="cell code-cell" role="cell" data-label="コード">
                              <TextCell
                                value={item.code}
                                ariaLabel={`${item.name} のコード`}
                                className="code-input"
                                onCommit={(next) => {
                                  const code = next.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
                                  if (code) patchItem(item.id, { code });
                                }}
                              />
                            </span>
                            <span className="cell name-cell" role="cell" data-label="品目">
                              <TextCell
                                value={item.name}
                                ariaLabel="品目名"
                                className="name-input"
                                onCommit={(next) => {
                                  const name = next.trim();
                                  if (name) patchItem(item.id, { name });
                                }}
                              />
                              <span className="name-meta">
                                {item.notes ? item.notes : item.formula ? '数式の行' : '固定単価'}
                              </span>
                              {errors.length > 0 ? (
                                <span
                                  className={`row-flag ${errors.some((issue) => issue.severity === 'error') ? 'error' : 'warn'}`}
                                  title={errors.map((issue) => issue.message).join('\n')}
                                >
                                  {errors.some((issue) => issue.severity === 'error') ? '!' : '?'}
                                </span>
                              ) : null}
                            </span>
                            <span className="cell unit-cell" role="cell" data-label="単位">
                              <TextCell
                                value={item.unit}
                                ariaLabel={`${item.name} の単位`}
                                className="unit-input"
                                onCommit={(next) => {
                                  const unit = next.trim();
                                  if (unit) patchItem(item.id, { unit });
                                }}
                              />
                            </span>
                            <span className="cell qty-cell" role="cell" data-label="数量">
                              <NumberCell
                                value={itemEval?.quantity ?? item.quantity}
                                ariaLabel={`${item.name} の数量`}
                                onCommit={(quantity) => patchItem(item.id, { quantity })}
                                testId={`qty-${item.code}`}
                              />
                            </span>
                            <span className="cell rate-cell-wrap" role="cell" data-label="単価 / 数式">
                              <RateCell
                                formula={item.formula}
                                unitCost={itemEval?.unitCost ?? item.unitCost}
                                overridden={itemEval?.overridden}
                                error={itemEval?.error}
                                ariaLabel={`${item.name} の単価または数式`}
                                testId={`rate-${item.code}`}
                                onCommit={(next) =>
                                  patchItem(item.id, next.formula ? { formula: next.formula } : { formula: undefined, unitCost: next.unitCost })
                                }
                              />
                            </span>
                            <span className="cell amount-cell" role="cell" data-label="金額">
                              <b>{formatMoney(itemEval?.amount ?? 0, model.currency)}</b>
                              <em>{formatPercent(itemEval?.share ?? 0, 1)}</em>
                            </span>
                            <span className="cell row-actions" role="cell" data-label="操作">
                              <button
                                type="button"
                                className="icon-btn tiny"
                                aria-label={`${item.name} を上へ`}
                                disabled={itemIndex === 0}
                                onClick={() => moveWithinCategory(category.id, item.id, -1)}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="icon-btn tiny"
                                aria-label={`${item.name} を下へ`}
                                disabled={itemIndex === members.length - 1}
                                onClick={() => moveWithinCategory(category.id, item.id, 1)}
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="icon-btn tiny"
                                aria-expanded={expanded}
                                aria-label={`${item.name} の詳細`}
                                onClick={() => props.onToggleItem(expanded ? null : item.id)}
                              >
                                ⋯
                              </button>
                              {confirmItem === item.id ? (
                                <button type="button" className="icon-btn tiny danger" aria-label="削除を確定" onClick={() => deleteItem(item.id)}>
                                  ×
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="icon-btn tiny"
                                  aria-label={`${item.name} を削除`}
                                  onClick={() => setConfirmItem(item.id)}
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          </div>
                          {expanded ? (
                            <ItemDetail
                              model={model}
                              item={item}
                              itemEval={itemEval}
                              graph={graph}
                              issues={errors}
                              onPatch={(patch) => patchItem(item.id, patch)}
                              onFocusItem={props.onToggleItem}
                            />
                          ) : null}
                        </div>
                      );
                    })}

                    <div className="category-add">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => addItem(category.id)}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                        </svg>
                        {category.name} に品目を追加
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}

          <div className="sheet-total" role="row">
            <span>総原価</span>
            <strong data-testid="sheet-grand-total">{formatMoney(evaluation.grandTotal, model.currency)}</strong>
            <em>
              {formatQuantity(evaluation.outputUnits)} {evaluation.outputUnitName} → 1 {evaluation.outputUnitName}{' '}
              {formatMoney(evaluation.costPerOutput, model.currency)}
            </em>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- detail row ------------------------------ */

function ItemDetail(props: {
  model: CostModel;
  item: CostLineItem;
  itemEval?: ItemEvaluation;
  graph: DependencyGraph;
  issues: Array<{ severity: 'error' | 'warn'; message: string }>;
  onPatch: (patch: Partial<CostLineItem>) => void;
  onFocusItem: (id: string | null) => void;
}) {
  const { item, itemEval, graph, model } = props;
  const [formula, setFormula] = useState(item.formula ?? '');
  const [notes, setNotes] = useState(item.notes ?? '');
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    setFormula(item.formula ?? '');
    setNotes(item.notes ?? '');
  }, [item.id, item.formula, item.notes]);

  const check = formula.trim() ? checkFormula(formula) : null;
  const node = graph.byId[item.id];
  const upstream = (node?.dependencies ?? []).map((id) => model.items.find((entry) => entry.id === id)).filter(Boolean);
  const downstream = (node?.dependents ?? []).map((id) => model.items.find((entry) => entry.id === id)).filter(Boolean);
  const issues = props.issues;

  return (
    <div className="item-detail">
      <div className="detail-grid">
        <label className="detail-formula">
          <span className="detail-label">
            数式 <em>（単価を計算します。先頭の = は任意）</em>
          </span>
          <textarea
            value={formula}
            spellCheck={false}
            rows={2}
            placeholder="= ROUND((POLISH_HOURS + COAT_HOURS) * 0.22, 0)"
            aria-label={`${item.name} の数式`}
            onChange={(event) => setFormula(event.target.value)}
            onBlur={() => {
              const next = formula.trim();
              if (next === (item.formula ?? '')) return;
              props.onPatch({ formula: next ? next : undefined });
            }}
          />
          <span className={`formula-check ${check && !check.ok ? 'err' : formula.trim() ? 'ok' : ''}`}>
            {formula.trim()
              ? check?.ok
                ? `構文 OK · 参照 ${check.references.length} 件 · 現在値 ${formatRate(itemEval?.unitCost ?? 0)}`
                : check?.error?.message
              : '空欄のときは固定単価として扱います。'}
          </span>
        </label>

        <label className="detail-notes">
          <span className="detail-label">メモ</span>
          <textarea
            value={notes}
            rows={2}
            placeholder="根拠・出典・交渉状況など"
            aria-label={`${item.name} のメモ`}
            onChange={(event) => setNotes(event.target.value)}
            onBlur={() => {
              if (notes !== (item.notes ?? '')) props.onPatch({ notes: notes.trim() || undefined });
            }}
          />
        </label>
      </div>

      <div className="detail-refs">
        <div className="ref-group">
          <span className="detail-label">上流（この行が読む）</span>
          {upstream.length === 0 ? (
            <span className="ref-empty">なし — 固定単価です</span>
          ) : (
            <span className="ref-chips">
              {upstream.map((entry) => (
                <button
                  key={entry!.id}
                  type="button"
                  className="ref-chip"
                  onClick={() => props.onFocusItem(entry!.id)}
                  title={entry!.name}
                >
                  {entry!.code}
                </button>
              ))}
            </span>
          )}
        </div>
        <div className="ref-group">
          <span className="detail-label">下流（この行を読む）</span>
          {downstream.length === 0 ? (
            <span className="ref-empty">なし</span>
          ) : (
            <span className="ref-chips">
              {downstream.map((entry) => (
                <button
                  key={entry!.id}
                  type="button"
                  className="ref-chip"
                  onClick={() => props.onFocusItem(entry!.id)}
                  title={entry!.name}
                >
                  {entry!.code}
                </button>
              ))}
            </span>
          )}
        </div>
        <div className="ref-group">
          <span className="detail-label">診断</span>
          {issues.length === 0 && node?.usesFormula ? (
            <span className="ref-empty">エラーなし</span>
          ) : issues.length === 0 ? (
            <span className="ref-empty">—</span>
          ) : (
            <ul className="detail-issues">
              {issues.map((issue) => (
                <li key={issue.message} className={issue.severity}>
                  {issue.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {showHelp ? (
        <p className="detail-help">
          使える関数: SUM / AVG / MIN / MAX / ROUND / CEIL / FLOOR / ABS / IF / CLAMP / POW / SQRT / LOOKUP。
          参照は品目コード（例 <code>CLOUD_GPU</code>）または定数（例 <code>USD_JPY</code>）。金額・単価・数量を明示するときは{' '}
          <code>CODE.amount</code> / <code>CODE.rate</code> / <code>CODE.qty</code> と書きます。循環参照は保存前に検出されます。
          <button type="button" className="link-btn" onClick={() => setShowHelp(false)}>
            閉じる
          </button>
        </p>
      ) : null}

      <div className="detail-actions">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowHelp((value) => !value)}>
          数式の書き方
        </button>
        <a className="btn btn-sm" href={`#/builder/${item.id}`}>
          花菱（依存グラフ）で見る
        </a>
      </div>
    </div>
  );
}
