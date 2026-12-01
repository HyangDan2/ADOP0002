import type { ReactNode } from 'react';
import { Badge } from '../../components/ui';
import type { Family, Metrics } from '../../engine/ml/types';
import { FAMILY_LABEL } from '../../engine/ml/types';

export function formatMetric(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1000) {
    return new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 0 }).format(value);
  }
  return new Intl.NumberFormat('ja-JP', {
    maximumFractionDigits: digits,
    minimumFractionDigits: Math.min(digits, 2),
  }).format(value);
}

export function formatSigned(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const body = formatMetric(Math.abs(value), digits);
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${body}`;
}

export function familyTone(family: Family): 'soft' | 'accent' | 'warn' {
  if (family === 'ensemble') return 'accent';
  if (family === 'tree') return 'warn';
  return 'soft';
}

export function FamilyBadge({ family }: { family: Family }) {
  return <Badge tone={familyTone(family)}>{FAMILY_LABEL[family]}</Badge>;
}

export function MetricPair({ metrics }: { metrics: Metrics }) {
  return (
    <span className="metric-pair">
      <span>RMSE <b>{formatMetric(metrics.rmse)}</b></span>
      <span>MAE <b>{formatMetric(metrics.mae)}</b></span>
      <span>R² <b>{formatMetric(metrics.r2, 3)}</b></span>
    </span>
  );
}

export function Panel(props: {
  title: ReactNode;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section className={`ml-panel ${props.className ?? ''}`} data-testid={props.testId}>
      <header className="ml-panel-head">
        <div>
          <h2>{props.title}</h2>
          {props.subtitle ? <p>{props.subtitle}</p> : null}
        </div>
        {props.actions ? <div className="ml-panel-actions">{props.actions}</div> : null}
      </header>
      <div className="ml-panel-body">{props.children}</div>
    </section>
  );
}
