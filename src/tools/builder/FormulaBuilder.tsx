import { useEffect, useMemo, useRef, useState } from 'react';
import type { CostModel, ModelEvaluation } from '../../engine/cost/types';
import { FORMULA_FUNCTIONS, checkFormula, evaluateAst } from '../../engine/cost/evaluator';
import type { RefMember } from '../../engine/cost/types';
import { formatMoney, formatRate } from '../../lib/format';

interface Props {
  model: CostModel;
  evaluation: ModelEvaluation;
  targetId: string | null;
  onSelectTarget: (id: string) => void;
  onApply: (itemId: string, formula: string | undefined) => void;
  onClearFormula: (itemId: string) => void;
}

/** Function palette, reference chips, live validation and one-click apply. */
export function FormulaBuilder(props: Props) {
  const { model, evaluation, targetId } = props;
  const target = model.items.find((item) => item.id === targetId) ?? model.items[0];
  const [draft, setDraft] = useState(target?.formula ?? '');
  const [filter, setFilter] = useState('');
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setDraft(target?.formula ?? '');
  }, [target?.id, target?.formula]);

  const resolver = useMemo(() => {
    return (name: string, member?: RefMember): number | undefined => {
      const upper = name.toUpperCase();
      const constant = model.constants.find((entry) => entry.key.toUpperCase() === upper);
      if (constant && member === undefined) return constant.value;
      const item = model.items.find((entry) => entry.code.toUpperCase() === upper);
      if (!item) return undefined;
      const found = evaluation.byId[item.id];
      if (!found) return undefined;
      if (member === 'qty') return found.quantity;
      if (member === 'rate') return found.unitCost;
      return found.amount;
    };
  }, [model, evaluation]);

  const check = useMemo(() => (draft.trim() ? checkFormula(draft) : null), [draft]);
  const preview = useMemo(() => {
    if (!draft.trim() || !check?.ok || !check.ast) return null;
    try {
      return { value: evaluateAst(check.ast, { resolve: resolver }) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : '計算できません' };
    }
  }, [check, draft, resolver]);

  if (!target) {
    return <div className="empty-hint">品目がありません。白妙（原価シート）で行を追加してください。</div>;
  }

  const insert = (text: string, caretOffset = text.length) => {
    const element = areaRef.current;
    const start = element?.selectionStart ?? draft.length;
    const end = element?.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + text + draft.slice(end);
    setDraft(next);
    window.requestAnimationFrame(() => {
      element?.focus();
      const caret = start + caretOffset;
      element?.setSelectionRange(caret, caret);
    });
  };

  const chips = [...model.items]
    .filter((item) => item.id !== target.id)
    .filter((item) => {
      if (!filter.trim()) return true;
      const needle = filter.trim().toUpperCase();
      return item.code.includes(needle) || item.name.includes(filter.trim());
    });

  const dirty = draft.trim() !== (target.formula ?? '').trim();
  const targetEval = evaluation.byId[target.id];

  return (
    <section className="formula-builder" aria-label="数式ビルダー">
      <header className="fb-head">
        <span className="pane-title">数式ビルダー</span>
        <label className="fb-target">
          <span className="visually-hidden">編集する行</span>
          <select
            value={target.id}
            aria-label="編集する行"
            onChange={(event) => props.onSelectTarget(event.target.value)}
            data-testid="builder-target"
          >
            {model.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code} — {item.name}
              </option>
            ))}
          </select>
        </label>
      </header>

      <div className="fb-target-card">
        <div>
          <b>{target.name}</b>
          <span className="fb-code">{target.code}</span>
        </div>
        <div className="fb-values">
          <span>
            現在の単価 <b>{formatRate(targetEval?.unitCost ?? target.unitCost)}</b>
          </span>
          <span>
            金額 <b>{formatMoney(targetEval?.amount ?? 0, model.currency)}</b>
          </span>
        </div>
      </div>

      <div className="fb-block">
        <span className="detail-label">関数</span>
        <div className="fb-functions">
          {Object.entries(FORMULA_FUNCTIONS).map(([name, spec]) => (
            <button
              key={name}
              type="button"
              className="chip-fn"
              title={`${spec.signature} — ${spec.summary}`}
              onClick={() => insert(`${name}()`, name.length + 1)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>

      <div className="fb-block">
        <div className="fb-block-head">
          <span className="detail-label">参照</span>
          <input
            type="search"
            className="fb-filter"
            placeholder="絞り込み"
            aria-label="参照を絞り込み"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </div>
        <div className="fb-chips">
          {model.constants.map((constant) => (
            <button
              key={constant.key}
              type="button"
              className="chip-var constant"
              title={`${constant.label} = ${formatRate(constant.value)}${constant.unit ? ` ${constant.unit}` : ''}`}
              onClick={() => insert(constant.key)}
            >
              {constant.key}
            </button>
          ))}
          {chips.map((item) => {
            const category = model.categories.find((entry) => entry.id === item.categoryId);
            return (
              <button
                key={item.id}
                type="button"
                className="chip-var"
                title={item.name}
                onClick={() => insert(item.code)}
              >
                <span className="dot" style={{ background: category?.color ?? '#7b8478' }} aria-hidden="true" />
                {item.code}
              </button>
            );
          })}
          {chips.length === 0 && model.constants.length === 0 ? (
            <span className="ref-empty">参照できる項目がありません</span>
          ) : null}
        </div>
      </div>

      <label className="fb-editor">
        <span className="detail-label">
          数式 <em>（単価を計算します）</em>
        </span>
        <textarea
          ref={areaRef}
          value={draft}
          spellCheck={false}
          rows={4}
          placeholder="= ROUND(CLOUD_GPU * 0.9 + ALLOC_FEE, 0)"
          aria-label="数式"
          data-testid="builder-formula"
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>

      <div className={`fb-status ${check && !check.ok ? 'err' : preview ? 'ok' : ''}`}>
        {!draft.trim() ? (
          <span>この行は固定単価です。数式を入れると数式の値が単価になります。</span>
        ) : check && !check.ok ? (
          <span>{check.error?.message}</span>
        ) : preview && 'value' in preview && preview.value !== undefined ? (
          <span>
            検証 OK · 参照 {check?.references.length ?? 0} 件 · 単価{' '}
            <b>{formatRate(preview.value)}</b> → 金額{' '}
            <b>{formatMoney(preview.value * model.items.find((item) => item.id === target.id)!.quantity, model.currency)}</b>
          </span>
        ) : preview && 'error' in preview ? (
          <span>{preview.error}</span>
        ) : null}
      </div>

      {check?.ok && check.references.length > 0 ? (
        <div className="fb-refs">
          {check.references.map((reference) => {
            const item = model.items.find((entry) => entry.code.toUpperCase() === reference.name.toUpperCase());
            return (
              <span key={`${reference.name}.${reference.member ?? ''}`} className={`ref-token ${item ? '' : 'unknown'}`}>
                {reference.name}
                {reference.member ? `.${reference.member}` : ''}
                {item ? '' : '（未定義）'}
              </span>
            );
          })}
        </div>
      ) : null}

      <div className="fb-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!check?.ok || !dirty}
          onClick={() => props.onApply(target.id, draft.trim() ? draft.trim() : undefined)}
          data-testid="builder-apply"
        >
          この行に適用
        </button>
        {target.formula ? (
          <button type="button" className="btn btn-sm" onClick={() => props.onClearFormula(target.id)}>
            固定単価に戻す
          </button>
        ) : null}
        {dirty ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDraft(target.formula ?? '')}>
            編集を戻す
          </button>
        ) : null}
      </div>

      <p className="fb-note">
        数式はこのブラウザの中だけで評価されます。関数は {Object.keys(FORMULA_FUNCTIONS).length} 種類、参照は品目コードと定数に対応しています。
      </p>
    </section>
  );
}
