import { useCallback, useMemo, useState } from 'react';
import { useModel } from '../../state/ModelProvider';
import { ModelBar } from './ModelBar';
import { ScenarioBar, ScenarioDrawer } from './ScenarioPanel';
import { SummaryPanel } from './SummaryPanel';
import { CostTable } from './CostTable';
import { EmptyHint } from '../../components/ui';

export function SheetTool() {
  const { model, evaluation, graph, status, loadError } = useModel();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [expandedItem, setExpandedItem] = useState<string | null>(null);
  const [comparisonOpen, setComparisonOpen] = useState(false);

  const toggleCategory = useCallback((id: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const collapseAll = useCallback(
    (collapse: boolean) => {
      if (!model) return;
      setCollapsed(collapse ? new Set(model.categories.map((category) => category.id)) : new Set());
    },
    [model],
  );

  const focusItem = useCallback(
    (id: string | null) => {
      if (!id || !model) return;
      const item = model.items.find((entry) => entry.id === id);
      if (!item) return;
      setCollapsed((current) => {
        if (!current.has(item.categoryId)) return current;
        const next = new Set(current);
        next.delete(item.categoryId);
        return next;
      });
      setExpandedItem(id);
      window.setTimeout(() => {
        document.querySelector(`[data-item-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 60);
    },
    [model],
  );

  const errorIssues = useMemo(
    () => evaluation?.issues.filter((issue) => issue.severity === 'error') ?? [],
    [evaluation],
  );
  const warningCount = useMemo(
    () => evaluation?.issues.filter((issue) => issue.severity === 'warn').length ?? 0,
    [evaluation],
  );

  if (status === 'loading') {
    return (
      <div className="tool-body">
        <div className="loading-pane">
          <span className="spinner" aria-hidden="true" /> 保存領域からモデルを読み込んでいます…
        </div>
      </div>
    );
  }

  if (status === 'error' || !model || !evaluation || !graph) {
    return (
      <div className="tool-body">
        <div className="loading-pane error">
          {loadError ?? 'モデルを読み込めませんでした。'}
        </div>
      </div>
    );
  }

  return (
    <div className="tool-body sheet-tool">
      <ModelBar />
      <ScenarioBar onCompare={() => setComparisonOpen((open) => !open)} comparisonOpen={comparisonOpen} />

      {errorIssues.length > 0 ? (
        <div className="issue-banner" role="alert">
          <span className="issue-count">{errorIssues.length}</span>
          <div className="issue-list">
            {errorIssues.slice(0, 3).map((issue) => (
              <button
                key={`${issue.code}-${issue.itemId ?? issue.message}`}
                type="button"
                className="issue-item"
                onClick={() => (issue.itemId ? focusItem(issue.itemId) : undefined)}
                disabled={!issue.itemId}
              >
                {issue.itemCode ? <b>{issue.itemCode}</b> : null}
                <span>{issue.message}</span>
              </button>
            ))}
            {errorIssues.length > 3 ? <span className="issue-more">ほか {errorIssues.length - 3} 件</span> : null}
          </div>
          <span className="issue-hint">数式は保存されています。修正すると即座に再計算されます。</span>
        </div>
      ) : warningCount > 0 ? (
        <div className="issue-banner warn" role="status">
          <span className="issue-count">{warningCount}</span>
          <div className="issue-list">
            <span className="issue-item static">
              <span>注意だけの項目があります（計算は継続しています）。</span>
            </span>
          </div>
        </div>
      ) : null}

      <SummaryPanel model={model} evaluation={evaluation} />

      <div className={`sheet-stage${comparisonOpen ? ' with-drawer' : ''}`}>
        <CostTable
          model={model}
          evaluation={evaluation}
          graph={graph}
          collapsed={collapsed}
          onToggleCategory={toggleCategory}
          expandedItem={expandedItem}
          onToggleItem={(id) => setExpandedItem(id)}
          onCollapseAll={collapseAll}
        />
        {comparisonOpen ? <ScenarioDrawer onClose={() => setComparisonOpen(false)} /> : null}
      </div>

      {model.items.length === 0 ? (
        <EmptyHint title="品目がありません">
          <p>カテゴリの「品目を追加」から最初の行を作ってください。単価か数式を入れると総原価が計算されます。</p>
        </EmptyHint>
      ) : null}

      <footer className="sheet-legend">
        <span>
          <b className="fx-chip">fx</b> 数式の行
        </span>
        <span>数量 × 単価 = 金額。数式がある行は数式の値が単価になります。</span>
        <span>Tab で次のセルへ。Esc で編集を取り消し。</span>
      </footer>
    </div>
  );
}
