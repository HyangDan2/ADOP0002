import { useMemo, useState } from 'react';
import { useModel } from '../../state/ModelProvider';
import { ModelBar } from '../sheet/ModelBar';
import { Badge, EmptyHint } from '../../components/ui';
import { SAMPLE_CATALOG } from '../../engine/cost/samples';
import { createLineItem } from '../../engine/cost/model';
import type { CategoryKind } from '../../engine/cost/types';
import { formatMoney, formatRate } from '../../lib/format';

const KIND_LABEL: Record<CategoryKind, string> = {
  labor: '人件費',
  cloud: 'クラウド',
  hardware: '設備',
  license: 'ソフトウェア',
  logistics: '物流',
  material: '材料',
  overhead: '間接費',
  other: 'その他',
};

export function CatalogTool() {
  const { model, update, notify } = useModel();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<CategoryKind | 'all'>('all');
  const [added, setAdded] = useState<string | null>(null);

  const kinds = useMemo(() => {
    const unique = new Set(SAMPLE_CATALOG.map((entry) => entry.categoryKind));
    return [...unique];
  }, []);

  const rows = useMemo(() => {
    const needle = query.trim();
    return SAMPLE_CATALOG.filter((entry) => {
      if (kind !== 'all' && entry.categoryKind !== kind) return false;
      if (!needle) return true;
      return (
        entry.label.includes(needle) ||
        entry.unit.includes(needle) ||
        entry.source.includes(needle) ||
        KIND_LABEL[entry.categoryKind].includes(needle)
      );
    }).sort((a, b) => a.label.localeCompare(b.label, 'ja'));
  }, [kind, query]);

  const addToSheet = (id: string) => {
    if (!model) return;
    const datum = SAMPLE_CATALOG.find((entry) => entry.id === id);
    if (!datum) return;
    const category =
      model.categories.find((entry) => entry.kind === datum.categoryKind) ??
      model.categories[0];
    if (!category) {
      notify('カテゴリがありません。先にシートでカテゴリを追加してください。');
      return;
    }
    const baseCode = `CAT_${datum.id.replace('cat-rate-', '').replace(/-/g, '_').toUpperCase()}`;
    const draft = createLineItem(model, category.id, baseCode);
    const item = {
      ...draft,
      name: datum.label,
      unit: datum.unit,
      quantity: 1,
      unitCost: datum.typical,
      benchmarkId: datum.id,
      notes: `出典: ${datum.source}（${datum.capturedAt}） レンジ ${formatRate(datum.min)}–${formatRate(datum.max)}`,
    };
    update((current) => ({ ...current, items: [...current.items, item] }));
    setAdded(datum.id);
    window.setTimeout(() => setAdded(null), 2200);
    notify(`「${datum.label}」を ${category.name} に追加しました。白妙で数量を入れてください。`);
  };

  return (
    <div className="tool-body catalog-tool">
      <ModelBar />
      <section className="phase-hero">
        <div className="phase-hero-text">
          <span className="pane-title">花暦 · 単価カタログ</span>
          <h2>
            相場を、静かに持ち込む。 <Badge tone="soft">Phase 2 で拡張</Badge>
          </h2>
          <p>
            参考単価レンジのサンプル 20 件です。検索して「シートに追加」を押すと、いまのモデルの同じ種別のカテゴリに行が増えます。
            Phase 2 では外部ベンチマークの更新と、社内実績との自動突合が加わります。
          </p>
        </div>
        <div className="phase-hero-stats">
          <div>
            <span>収録</span>
            <b>{SAMPLE_CATALOG.length} 件</b>
          </div>
          <div>
            <span>通貨</span>
            <b>JPY</b>
          </div>
          <div>
            <span>基準日</span>
            <b className="small">2026-10-01</b>
          </div>
        </div>
      </section>

      <div className="catalog-controls">
        <input
          type="search"
          className="catalog-search"
          placeholder="品目・単位・出典で絞り込む"
          aria-label="単価カタログを検索"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="catalog-kinds" role="group" aria-label="種別で絞り込む">
          <button
            type="button"
            className={`kind-chip${kind === 'all' ? ' active' : ''}`}
            aria-pressed={kind === 'all'}
            onClick={() => setKind('all')}
          >
            すべて
          </button>
          {kinds.map((entry) => (
            <button
              key={entry}
              type="button"
              className={`kind-chip${kind === entry ? ' active' : ''}`}
              aria-pressed={kind === entry}
              onClick={() => setKind(entry)}
            >
              {KIND_LABEL[entry]}
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyHint title="該当する単価がありません">
          <p>絞り込みを変えるか、検索語を短くしてください。</p>
        </EmptyHint>
      ) : (
        <div className="catalog-table" role="table" aria-label="単価カタログ">
          <div className="catalog-row head" role="row">
            <span role="columnheader">品目</span>
            <span role="columnheader">種別 / 単位</span>
            <span role="columnheader" className="num">
              標準
            </span>
            <span role="columnheader">レンジ</span>
            <span role="columnheader">出典</span>
            <span role="columnheader" aria-label="操作" />
          </div>
          {rows.map((row) => (
            <div className="catalog-row" role="row" key={row.id}>
              <span className="catalog-name" role="cell">
                <b>{row.label}</b>
                {row.note ? <em>{row.note}</em> : null}
              </span>
              <span className="catalog-kind" role="cell">
                {KIND_LABEL[row.categoryKind]}
                <em>{row.unit}</em>
              </span>
              <span className="num catalog-typical" role="cell">
                {formatMoney(row.typical, row.currency, 2)}
              </span>
              <span className="catalog-range" role="cell">
                {formatRate(row.min)} – {formatRate(row.max)}
              </span>
              <span className="catalog-source" role="cell">
                {row.source}
                <em>{row.capturedAt}</em>
              </span>
              <span role="cell" className="catalog-action">
                <button
                  type="button"
                  className={`btn btn-sm${added === row.id ? ' btn-primary' : ''}`}
                  disabled={!model}
                  onClick={() => addToSheet(row.id)}
                  data-testid={`catalog-add-${row.id}`}
                >
                  {added === row.id ? '追加しました' : 'シートに追加'}
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      <p className="catalog-note">
        この一覧は Phase 1 に同梱した参考値で、特定ベンダーの見積ではありません。契約金額ではありませんので、意思決定には自社の実績値をご利用ください。
      </p>
    </div>
  );
}
