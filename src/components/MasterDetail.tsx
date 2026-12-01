import { useEffect, useRef, type ReactNode } from 'react';
import { Modal } from './ui';

/**
 * WO-05 — one master–detail shape for every CRUD surface.
 *
 * `MasterDetail` lays the list beside the selected record. On a phone the list
 * is replaced by the record (with a back control); the create/edit form opens in
 * `DetailDrawer`, and destructive actions go through `ConfirmDialog`.
 */
export function MasterDetail(props: {
  master: ReactNode;
  detail: ReactNode;
  /** True when a record is selected (mobile shows the detail instead of the list). */
  hasSelection: boolean;
  onBack?: () => void;
  backLabel?: string;
  testId?: string;
  empty?: ReactNode;
}) {
  return (
    <div className={`md-grid ${props.hasSelection ? 'has-selection' : 'no-selection'}`} data-testid={props.testId}>
      <div className="md-master">{props.master}</div>
      <div className="md-detail">
        {props.hasSelection ? (
          <div className="md-detail-mobile-head">
            <button type="button" className="btn btn-sm btn-ghost" onClick={props.onBack} data-testid="md-back">
              ← {props.backLabel ?? '一覧へ'}
            </button>
          </div>
        ) : null}
        {props.hasSelection ? props.detail : (props.empty ?? <MasterDetailEmpty />)}
      </div>
    </div>
  );
}

export function MasterDetailEmpty(props: { title?: string; hint?: string }) {
  return (
    <div className="md-empty">
      <strong>{props.title ?? '項目を選択してください'}</strong>
      <p>{props.hint ?? '左の一覧から選ぶと、ここに詳細が表示されます。'}</p>
    </div>
  );
}

/** Right-hand (desktop) / full-height (mobile) form panel. */
export function DetailDrawer(props: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
  danger?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose]);

  return (
    <div
      className="md-drawer-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        className={`md-drawer ${props.danger ? 'danger' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        tabIndex={-1}
        ref={ref}
        data-testid={props.testId ?? 'detail-drawer'}
      >
        <header className="md-drawer-head">
          <div>
            <h2>{props.title}</h2>
            {props.subtitle ? <p>{props.subtitle}</p> : null}
          </div>
          <button type="button" className="icon-btn tiny" aria-label="閉じる" onClick={props.onClose} data-testid="drawer-close-form">
            ×
          </button>
        </header>
        <div className="md-drawer-body">{props.children}</div>
        {props.footer ? <footer className="md-drawer-foot">{props.footer}</footer> : null}
      </div>
    </div>
  );
}

/** Two-step destructive action: the second press is the one that deletes. */
export function ConfirmDialog(props: {
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string;
}) {
  return (
    <Modal
      title={props.title}
      titleJp="確認"
      onClose={props.onCancel}
      className="md-confirm"
      testId={props.testId ?? 'confirm-dialog'}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={props.onCancel} data-testid="confirm-cancel">
            {props.cancelLabel ?? 'やめる'}
          </button>
          <button type="button" className="btn btn-danger" onClick={props.onConfirm} data-testid="confirm-accept">
            {props.confirmLabel ?? '削除する'}
          </button>
        </>
      }
    >
      <div className="md-confirm-body">{props.body}</div>
    </Modal>
  );
}

export function InlineConfirm(props: {
  label: string;
  question: string;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string;
}) {
  return (
    <span className="md-inline-confirm" data-testid={props.testId}>
      <span>{props.question}</span>
      <button type="button" className="btn btn-sm btn-danger" onClick={props.onConfirm} data-testid="confirm-accept">
        {props.label}
      </button>
      <button type="button" className="btn btn-sm btn-ghost" onClick={props.onCancel} data-testid="confirm-cancel">
        やめる
      </button>
    </span>
  );
}
