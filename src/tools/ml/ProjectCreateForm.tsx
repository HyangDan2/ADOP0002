import { useState } from 'react';
import { blankFeature, slugId } from '../../engine/ml/schema';
import type { FeatureSpec, TargetSpec } from '../../engine/ml/types';

interface DraftFeature {
  key: string;
  name: string;
  type: 'numeric' | 'categorical';
  unit: string;
  min: string;
  max: string;
  categories: string;
}

function toDraft(index: number): DraftFeature {
  const spec = blankFeature(index);
  return {
    key: spec.id,
    name: spec.name,
    type: 'numeric',
    unit: '',
    min: '0',
    max: '100',
    categories: '',
  };
}

function parseCategories(text: string): string[] {
  return [...new Set(text.split(/[,、/|]+/).map((value) => value.trim()).filter(Boolean))];
}

/**
 * FIX-02 — the project creator.
 *
 * The number of X variables is a first-class input: changing it adds or removes
 * definition rows. Each row states the type, and with it the allowed values —
 * a numeric range or an explicit category list — which the validator turns into
 * the one-hot / ordinal pipeline downstream.
 */
export function ProjectCreateForm(props: {
  onCreate: (input: { name: string; description: string; features: FeatureSpec[]; target: TargetSpec }) => Promise<{ ok: boolean; errors: string[] }>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState('新しいモデリング・プロジェクト');
  const [description, setDescription] = useState('');
  const [drafts, setDrafts] = useState<DraftFeature[]>([toDraft(0), toDraft(1), toDraft(2)]);
  const [nText, setNText] = useState('3');
  const [targetName, setTargetName] = useState('Y');
  const [targetUnit, setTargetUnit] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const applyN = (next: number) => {
    const clamped = Math.max(1, Math.min(12, next));
    setNText(String(clamped));
    setDrafts((current) => {
      if (clamped === current.length) return current;
      if (clamped < current.length) return current.slice(0, clamped);
      const added = Array.from({ length: clamped - current.length }, (_, index) => toDraft(current.length + index));
      return [...current, ...added];
    });
  };

  const update = (index: number, patch: Partial<DraftFeature>) => {
    setDrafts((current) => current.map((entry, position) => (position === index ? { ...entry, ...patch } : entry)));
  };

  const submit = async () => {
    setBusy(true);
    setErrors([]);
    try {
      const taken = new Set<string>();
      const features: FeatureSpec[] = drafts.map((draft, index) => {
        const display = draft.name.trim() || `X${index + 1}`;
        const id = slugId(display, taken);
        if (draft.type === 'categorical') {
          const categories = parseCategories(draft.categories);
          return { id, name: display, type: 'categorical', unit: draft.unit.trim(), categories };
        }
        return {
          id,
          name: display,
          type: 'numeric',
          unit: draft.unit.trim(),
          min: Number(draft.min),
          max: Number(draft.max),
          categories: [],
        };
      });
      const result = await props.onCreate({
        name,
        description,
        features,
        target: { name: targetName.trim() || 'Y', unit: targetUnit.trim() },
      });
      if (!result.ok) setErrors(result.errors);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ml-form" data-testid="project-create-form">
      <div className="ml-form-grid">
        <label>
          <span>プロジェクト名</span>
          <input value={name} onChange={(event) => setName(event.target.value)} data-testid="project-name" />
        </label>
        <label>
          <span>説明</span>
          <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="任意" />
        </label>
      </div>

      <div className="ml-form-grid narrow">
        <label>
          <span>説明変数 X の数</span>
          <input
            type="number"
            min={1}
            max={12}
            value={nText}
            onChange={(event) => {
              setNText(event.target.value);
              const parsed = Number(event.target.value);
              if (Number.isInteger(parsed) && parsed >= 1) applyN(parsed);
            }}
            data-testid="feature-count"
          />
        </label>
        <label>
          <span>目的変数 Y の名前</span>
          <input value={targetName} onChange={(event) => setTargetName(event.target.value)} data-testid="target-name" />
        </label>
        <label>
          <span>Y の単位</span>
          <input value={targetUnit} onChange={(event) => setTargetUnit(event.target.value)} placeholder="JPY など" />
        </label>
      </div>

      <div className="ml-feature-editor">
        <div className="ml-feature-head">
          <span>変数</span>
          <span>型</span>
          <span>単位</span>
          <span>値の範囲 / 水準</span>
        </div>
        {drafts.map((draft, index) => (
          <div key={draft.key} className="ml-feature-row">
            <input
              value={draft.name}
              onChange={(event) => update(index, { name: event.target.value })}
              aria-label={`X${index + 1} の名前`}
              data-testid={`feature-name-${index}`}
            />
            <select
              value={draft.type}
              onChange={(event) => update(index, { type: event.target.value as DraftFeature['type'] })}
              aria-label={`X${index + 1} の型`}
            >
              <option value="numeric">numeric</option>
              <option value="categorical">categorical</option>
            </select>
            <input
              value={draft.unit}
              onChange={(event) => update(index, { unit: event.target.value })}
              placeholder="単位"
              aria-label={`X${index + 1} の単位`}
            />
            {draft.type === 'numeric' ? (
              <span className="ml-range-cell">
                <input
                  type="number"
                  value={draft.min}
                  onChange={(event) => update(index, { min: event.target.value })}
                  aria-label={`X${index + 1} の最小値`}
                />
                <span>–</span>
                <input
                  type="number"
                  value={draft.max}
                  onChange={(event) => update(index, { max: event.target.value })}
                  aria-label={`X${index + 1} の最大値`}
                />
              </span>
            ) : (
              <input
                value={draft.categories}
                onChange={(event) => update(index, { categories: event.target.value })}
                placeholder="A, B, C"
                aria-label={`X${index + 1} のカテゴリ`}
              />
            )}
          </div>
        ))}
      </div>

      <p className="ml-hint">
        categorical は水準をカンマ区切りで入力します。numeric は学習時の標準化 (z-score)、categorical は
        one-hot（最初の水準を基準）に自動変換され、変換器は学習データだけで fit されます。
      </p>

      {errors.length > 0 ? (
        <ul className="ml-warnings error" data-testid="project-errors">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}

      <div className="ml-form-actions">
        {props.onCancel ? (
          <button type="button" className="btn btn-ghost" onClick={props.onCancel}>
            キャンセル
          </button>
        ) : null}
        <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy} data-testid="create-project">
          {busy ? '作成中…' : 'プロジェクトを作成'}
        </button>
      </div>
    </div>
  );
}
