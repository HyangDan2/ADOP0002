import { useEffect, useRef, type ReactNode } from 'react';

export function Segmented<T extends string>(props: {
  value: T;
  options: Array<{ value: T; label: string; title?: string }>;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div className={`seg ${props.className ?? ''}`} role="group" aria-label={props.ariaLabel}>
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={props.value === option.value}
          title={option.title}
          onClick={() => props.onChange(option.value)}
          data-testid={`seg-${option.value}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Badge(props: { children: ReactNode; tone?: 'soft' | 'accent' | 'warn' | 'danger'; title?: string }) {
  const tone = props.tone && props.tone !== 'soft' ? ` ${props.tone}` : '';
  return (
    <span className={`badge${tone}`} title={props.title}>
      {props.children}
    </span>
  );
}

export function EmptyHint(props: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-hint">
      <strong>{props.title}</strong>
      {props.children}
    </div>
  );
}

export function Modal(props: {
  title: string;
  titleJp?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        className={`modal ${props.className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        tabIndex={-1}
        ref={ref}
        data-testid={props.testId}
      >
        <button type="button" className="icon-btn modal-close" aria-label="閉じる" onClick={props.onClose}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M5 5l14 14M19 5 5 19" strokeLinecap="round" />
          </svg>
        </button>
        <h2>
          {props.titleJp ? <span className="jp">{props.titleJp}</span> : null}
          <span>{props.title}</span>
        </h2>
        {props.children}
        {props.footer ? <div className="modal-footer">{props.footer}</div> : null}
      </div>
    </div>
  );
}

export function Stat(props: { label: string; value: string; hint?: string; tone?: 'accent' | 'warn' | 'danger' }) {
  return (
    <div className={`stat${props.tone ? ` ${props.tone}` : ''}`}>
      <span>{props.label}</span>
      <b>{props.value}</b>
      {props.hint ? <em>{props.hint}</em> : null}
    </div>
  );
}
