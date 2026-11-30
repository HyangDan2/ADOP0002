import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatRate, parseNumericInput } from '../../lib/format';

/**
 * Inline editors.
 *
 * Each cell keeps a draft string while it has focus and commits on blur or Enter,
 * so typing "1." or a half-written formula never round-trips through the model.
 * Escape restores the stored value.
 */

interface DraftInputProps {
  value: string;
  onCommit: (next: string) => void;
  ariaLabel: string;
  className?: string;
  placeholder?: string;
  mono?: boolean;
  title?: string;
  before?: ReactNode;
  testId?: string;
}

export function DraftInput({
  value,
  onCommit,
  ariaLabel,
  className,
  placeholder,
  mono,
  title,
  before,
  testId,
}: DraftInputProps) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  const draftRef = useRef(value);

  useEffect(() => {
    if (!editing) {
      setDraft(value);
      draftRef.current = value;
    }
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    if (draftRef.current !== value) onCommit(draftRef.current);
  };

  return (
    <span className={`cell-input${before ? ' has-before' : ''}`}>
      {before}
      <input
        className={`${className ?? ''}${mono ? ' mono' : ''}`}
        value={draft}
        aria-label={ariaLabel}
        placeholder={placeholder}
        title={title}
        spellCheck={false}
        autoComplete="off"
        data-testid={testId}
        onFocus={() => setEditing(true)}
        onChange={(event) => {
          draftRef.current = event.target.value;
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
          if (event.key === 'Escape') {
            draftRef.current = value;
            setDraft(value);
            event.currentTarget.blur();
          }
        }}
      />
    </span>
  );
}

export function NumberCell(props: {
  value: number;
  onCommit: (value: number) => void;
  ariaLabel: string;
  testId?: string;
}) {
  const text = Number.isFinite(props.value) ? String(props.value) : '';
  return (
    <DraftInput
      value={text}
      ariaLabel={props.ariaLabel}
      className="num"
      mono
      testId={props.testId}
      onCommit={(next) => {
        const parsed = parseNumericInput(next);
        props.onCommit(parsed === null ? 0 : parsed);
      }}
    />
  );
}

export function TextCell(props: {
  value: string;
  onCommit: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  testId?: string;
}) {
  return (
    <DraftInput
      value={props.value}
      onCommit={props.onCommit}
      ariaLabel={props.ariaLabel}
      placeholder={props.placeholder}
      className={props.className}
      testId={props.testId}
    />
  );
}

/**
 * The rate cell holds either a fixed number or a formula. The formula wins when
 * present, so the cell shows the formula text and the computed rate underneath.
 */
export function RateCell(props: {
  formula?: string;
  unitCost: number;
  onCommit: (next: { formula?: string; unitCost: number }) => void;
  ariaLabel: string;
  error?: string;
  overridden?: boolean;
  testId?: string;
}) {
  const stored = props.formula ? props.formula : Number.isFinite(props.unitCost) ? String(props.unitCost) : '0';
  const [draftError, setDraftError] = useState<string | null>(null);

  return (
    <div className={`rate-cell${props.error ? ' has-error' : ''}`}>
      <DraftInput
        value={stored}
        ariaLabel={props.ariaLabel}
        className="rate-text"
        mono
        testId={props.testId}
        title={props.formula ? `数式: ${props.formula}\n評価値: ${formatRate(props.unitCost)}` : undefined}
        before={props.formula ? <span className="fx-chip" aria-hidden="true">fx</span> : null}
        onCommit={(next) => {
          const text = next.trim();
          if (!text) {
            setDraftError('単価か数式を入力してください。');
            return;
          }
          if (text.startsWith('=')) {
            setDraftError(null);
            props.onCommit({ formula: text, unitCost: props.unitCost });
            return;
          }
          const parsed = parseNumericInput(text);
          if (parsed === null) {
            setDraftError('数値か「=」で始まる数式を入力してください。');
            return;
          }
          setDraftError(null);
          props.onCommit({ formula: undefined, unitCost: parsed });
        }}
      />
      <span className="rate-readout" aria-hidden={!props.formula && !props.overridden}>
        {props.formula
          ? `${formatRate(props.unitCost)}${props.overridden ? ' · 上書き' : ''}`
          : props.overridden
            ? 'シナリオ上書き'
            : ''}
      </span>
      {draftError ? (
        <span className="cell-error" role="alert">
          {draftError}
        </span>
      ) : null}
    </div>
  );
}
