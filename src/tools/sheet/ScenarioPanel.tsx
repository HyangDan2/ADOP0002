import { useMemo } from 'react';
import { useModel } from '../../state/ModelProvider';
import { compareScenarios, evaluateModel } from '../../engine/cost/engine';
import type { CostModel } from '../../engine/cost/types';
import {
  formatDeltaMoney,
  formatMoney,
  formatPercent,
} from '../../lib/format';
import { Segmented } from '../../components/ui';

const KIND_LABEL: Record<string, string> = {
  base: 'Base',
  optimistic: 'Optimistic',
  conservative: 'Conservative',
  custom: 'カスタム',
};

/** Scenario switcher: three named cases plus any custom scenario in the model. */
export function ScenarioBar({ onCompare, comparisonOpen }: { onCompare: () => void; comparisonOpen: boolean }) {
  const { model, evaluation, scenarioId, setScenarioId } = useModel();
  if (!model || !evaluation) return null;

  const primary = model.scenarios.filter((scenario) => scenario.kind !== 'custom');
  const custom = model.scenarios.filter((scenario) => scenario.kind === 'custom');
  const active = model.scenarios.find((scenario) => scenario.id === scenarioId);

  return (
    <div className="scenario-bar">
      <span className="bar-label">シナリオ</span>
      <Segmented
        value={scenarioId}
        ariaLabel="シナリオ"
        onChange={(id) => setScenarioId(id)}
        options={primary.map((scenario) => ({
          value: scenario.id,
          label: KIND_LABEL[scenario.kind] ?? scenario.name,
          title: scenario.note || scenario.name,
        }))}
      />
      {custom.length > 0 ? (
        <select
          className="scenario-custom"
          aria-label="カスタムシナリオ"
          value={custom.some((scenario) => scenario.id === scenarioId) ? scenarioId : ''}
          onChange={(event) => {
            if (event.target.value) setScenarioId(event.target.value);
          }}
        >
          <option value="">カスタム…</option>
          {custom.map((scenario) => (
            <option key={scenario.id} value={scenario.id}>
              {scenario.name}
            </option>
          ))}
        </select>
      ) : null}
      <button
        type="button"
        className={`btn btn-sm${comparisonOpen ? ' btn-primary' : ''}`}
        onClick={onCompare}
        aria-pressed={comparisonOpen}
        data-testid="compare-button"
      >
        比較
        <span className="chip-count">{model.scenarios.length}</span>
      </button>
      <span className="scenario-note">
        {active?.note || '条件を切り替えると、同じシートが別の前提で計算されます。'}
        {active && active.overrides.length > 0 ? ` · 上書き ${active.overrides.length} 件` : ''}
      </span>
      <span className="recalc" title="数式を評価してから画面に反映するまでの時間">
        再計算 {evaluation.elapsedMs.toFixed(1)} ms
      </span>
    </div>
  );
}

/** Side drawer: every scenario side by side, with the base as the reference. */
export function ScenarioDrawer({ onClose }: { onClose: () => void }) {
  const { model, scenarioId, setScenarioId } = useModel();

  const matrix = useMemo(() => {
    if (!model) return null;
    const rows = compareScenarios(model);
    const details = rows.map((row) => ({
      row,
      evaluation: evaluateModel(model, row.scenarioId),
    }));
    return { rows, details };
  }, [model]);

  if (!model || !matrix) return null;
  const currency = model.currency;

  return (
    <aside className="drawer" aria-label="シナリオ比較" data-testid="scenario-drawer">
      <header className="drawer-head">
        <div>
          <span className="pane-title">シナリオ比較</span>
          <h2>{model.scenarios.length} シナリオ · Base との差</h2>
        </div>
        <button type="button" className="icon-btn" aria-label="比較を閉じる" onClick={onClose}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M5 5l14 14M19 5 5 19" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <div className="drawer-body">
        <div className="compare-scroll">
          <table className="compare-table">
            <thead>
              <tr>
                <th scope="col">指標</th>
                {matrix.details.map(({ row }) => (
                  <th key={row.scenarioId} scope="col" className={row.scenarioId === scenarioId ? 'active' : ''}>
                    <button type="button" className="link-btn" onClick={() => setScenarioId(row.scenarioId)}>
                      {KIND_LABEL[row.kind] ?? row.scenarioName}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">総原価</th>
                {matrix.details.map(({ row }) => (
                  <td key={row.scenarioId}>{formatMoney(row.grandTotal, currency)}</td>
                ))}
              </tr>
              <tr>
                <th scope="row">Base との差</th>
                {matrix.details.map(({ row }) => (
                  <td key={row.scenarioId} className={row.deltaTotal > 0 ? 'delta-up' : row.deltaTotal < 0 ? 'delta-down' : ''}>
                    {formatDeltaMoney(row.deltaTotal, currency)}
                    <span className="delta-rate">{formatPercent(row.deltaRate, 1)}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">単位原価</th>
                {matrix.details.map(({ row }) => (
                  <td key={row.scenarioId}>
                    {formatMoney(row.costPerOutput, currency)}
                    <span className="delta-rate">1 {model.economics.outputUnitName}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">粗利率</th>
                {matrix.details.map(({ row }) => (
                  <td key={row.scenarioId}>{formatPercent(row.marginRate, 1)}</td>
                ))}
              </tr>
              <tr>
                <th scope="row">目標原価</th>
                {matrix.details.map(({ row }) => (
                  <td key={row.scenarioId} className={row.onTarget ? 'delta-down' : 'delta-up'}>
                    {row.onTarget ? '内側' : '超過'}
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">変更された行</th>
                {matrix.details.map(({ row }) => (
                  <td key={row.scenarioId}>{row.changedItems} / {model.items.length}</td>
                ))}
              </tr>
              <tr className="compare-section">
                <th scope="row" colSpan={matrix.details.length + 1}>
                  カテゴリ別
                </th>
              </tr>
              {model.categories.map((category) => (
                <tr key={category.id}>
                  <th scope="row">
                    <span className="dot" style={{ background: category.color }} aria-hidden="true" />
                    {category.name}
                  </th>
                  {matrix.details.map(({ row, evaluation }) => {
                    const found = evaluation.categories.find((entry) => entry.categoryId === category.id);
                    return <td key={row.scenarioId}>{formatMoney(found?.subtotal ?? 0, currency)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <section className="compare-notes">
          <h3>この比較の読み方</h3>
          <ul>
            <li>すべて同じ計算エンジンで評価しています。行を編集すると全シナリオが同時に更新されます。</li>
            <li>差分は Base を基準にしています。変更のない行は 0 のままです。</li>
            <li>シナリオは「数量」「単価」「定数」を上書きします。数式の行でも単価の上書きが優先されます。</li>
          </ul>
        </section>
      </div>

      <footer className="drawer-foot">
        <span>表示中のシナリオ: {model.scenarios.find((scenario) => scenario.id === scenarioId)?.name}</span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
          閉じる
        </button>
      </footer>
    </aside>
  );
}

export function scenarioTotalsFor(model: CostModel, ids: string[]) {
  return ids.map((id) => evaluateModel(model, id).grandTotal);
}
