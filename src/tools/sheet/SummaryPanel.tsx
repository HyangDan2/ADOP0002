import { useMemo } from 'react';
import type { CostModel, ModelEvaluation } from '../../engine/cost/types';
import {
  formatCompactMoney,
  formatMoney,
  formatPercent,
  formatQuantity,
  formatRate,
} from '../../lib/format';

/**
 * The reading side of the sheet: totals, the target-cost margin bar and the
 * category composition. All numbers come from the same `ModelEvaluation` the
 * table renders, so nothing here can disagree with a row.
 */
export function SummaryPanel({ model, evaluation }: { model: CostModel; evaluation: ModelEvaluation }) {
  const currency = model.currency;
  const { margin } = evaluation;
  const over = margin.costVariance > 0;
  const scaleMax = Math.max(margin.targetTotalCost, evaluation.grandTotal) * 1.12 || 1;
  const actualPct = Math.min(100, (evaluation.grandTotal / scaleMax) * 100);
  const targetPct = Math.min(100, (margin.targetTotalCost / scaleMax) * 100);
  const coverage = margin.targetTotalCost > 0 ? evaluation.grandTotal / margin.targetTotalCost : 0;
  const categories = useMemo(
    () => evaluation.categories.filter((category) => category.subtotal !== 0),
    [evaluation.categories],
  );

  return (
    <section className="summary-panel" aria-label="原価サマリー">
      <div className="summary-totals">
        <div className="total-main">
          <span className="total-label">総原価</span>
          <strong data-testid="grand-total">{formatMoney(evaluation.grandTotal, currency)}</strong>
          <span className="total-sub">
            {formatQuantity(evaluation.outputUnits)} {evaluation.outputUnitName} で割ると 1 {evaluation.outputUnitName}{' '}
            <b>{formatMoney(evaluation.costPerOutput, currency)}</b>
          </span>
        </div>

        <div className="total-stat">
          <span>目標単位原価</span>
          <b>{formatMoney(margin.targetUnitCost, currency)}</b>
          <em>粗利率 {formatPercent(margin.targetMarginRate, 0)} 前提</em>
        </div>
        <div className={`total-stat ${over ? 'over' : 'under'}`}>
          <span>目標との差</span>
          <b>
            {over ? '+' : ''}
            {formatMoney(margin.costVariance, currency)}
          </b>
          <em>{formatPercent(margin.costVarianceRate, 1)} · {over ? '超過' : '内側'}</em>
        </div>
        <div className="total-stat">
          <span>粗利率（目標単価ベース）</span>
          <b>{formatPercent(margin.marginRate, 1)}</b>
          <em>売上 {formatCompactMoney(margin.revenue, currency)}</em>
        </div>
      </div>

      <div className="margin-block">
        <div className="margin-head">
          <span className={`margin-status ${over ? 'over' : 'under'}`}>
            {over ? '目標原価を上回っています' : '目標原価の内側です'}
          </span>
          <span className="margin-scale">
            実績 {formatPercent(coverage, 0)} / 目標 100%（{formatCompactMoney(margin.targetTotalCost, currency)}）
          </span>
        </div>
        <div className="margin-bar" role="img" aria-label={`総原価 ${formatMoney(evaluation.grandTotal, currency)}、目標 ${formatMoney(margin.targetTotalCost, currency)}`}>
          <span className={`margin-fill ${over ? 'over' : 'under'}`} style={{ width: `${actualPct}%` }} />
          <span className="margin-target" style={{ left: `${targetPct}%` }} title={`目標 ${formatMoney(margin.targetTotalCost, currency)}`} />
        </div>
      </div>

      <div className="composition" aria-label="カテゴリ構成">
        <div className="composition-bar">
          {categories.map((category) => (
            <span
              key={category.categoryId}
              className="composition-seg"
              style={{ width: `${Math.max(0, category.share) * 100}%`, background: category.color }}
              title={`${category.name} ${formatMoney(category.subtotal, currency)}（${formatPercent(category.share)}）`}
            />
          ))}
        </div>
        <ul className="composition-legend">
          {categories.map((category) => (
            <li key={category.categoryId}>
              <span className="dot" style={{ background: category.color }} aria-hidden="true" />
              <span className="legend-name">{category.name}</span>
              <span className="legend-value">{formatPercent(category.share)}</span>
            </li>
          ))}
          {categories.length === 0 ? <li className="legend-empty">まだ費目がありません</li> : null}
        </ul>
      </div>

      <dl className="summary-meta">
        <div>
          <dt>単価レンジ</dt>
          <dd>
            {evaluation.items.length > 0
              ? `${formatRate(Math.min(...evaluation.items.map((item) => item.unitCost)))} – ${formatRate(
                  Math.max(...evaluation.items.map((item) => item.unitCost)),
                )}`
              : '—'}
          </dd>
        </div>
        <div>
          <dt>品目</dt>
          <dd>{model.items.length}</dd>
        </div>
        <div>
          <dt>数式</dt>
          <dd>{evaluation.items.filter((item) => item.usesFormula).length}</dd>
        </div>
        <div>
          <dt>再計算</dt>
          <dd>{evaluation.elapsedMs.toFixed(1)} ms</dd>
        </div>
      </dl>
    </section>
  );
}
