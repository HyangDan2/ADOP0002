import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal } from '../../../components/ui';
import { ALGORITHM_ORDER, type AlgorithmId, type Family } from '../../../engine/ml/types';
import type { ResponseSurface } from '../../../engine/ml/viz';

/**
 * Phase 2 chart kit — the drawing half of the Visual Research Center.
 *
 * Every shape here is positioned from numbers the engine computed (no smoothing,
 * no decorative series). Charts are plain SVG with a viewBox, so they scale to a
 * phone, print, and a full-screen expanded view without a chart library.
 */

/* ------------------------------- palette ------------------------------- */

export const ALGO_COLOR: Record<AlgorithmId, string> = {
  linear: '#3f7fa6',
  ridge: '#6aa3c0',
  lasso: '#255f80',
  tree: '#5f9b6a',
  forest: '#c2703c',
  boosting: '#a8452f',
  knn: '#8b7bb8',
};

export const FAMILY_COLOR: Record<Family, string> = {
  linear: '#3f7fa6',
  tree: '#5f9b6a',
  ensemble: '#b05a34',
  instance: '#8b7bb8',
};

export function colorForAlgorithm(id: AlgorithmId): string {
  return ALGO_COLOR[id] ?? '#6b7a70';
}

/** Sequential scale for heat maps (cool, readable on both themes). */
const HEAT_STOPS = ['#eef5f8', '#bcd8e4', '#8bb9cc', '#5a90a9', '#33647c', '#1d4257'];

export function heatColor(t: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const position = clamped * (HEAT_STOPS.length - 1);
  const low = Math.floor(position);
  const high = Math.min(HEAT_STOPS.length - 1, low + 1);
  const weight = position - low;
  return mixHex(HEAT_STOPS[low], HEAT_STOPS[high], weight);
}

function mixHex(a: string, b: string, weight: number): string {
  const pa = [1, 3, 5].map((index) => parseInt(a.slice(index, index + 2), 16));
  const pb = [1, 3, 5].map((index) => parseInt(b.slice(index, index + 2), 16));
  const out = pa.map((value, index) => Math.round(value * (1 - weight) + pb[index] * weight));
  return `#${out.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

/** Pick ink for text drawn on a heat cell. */
export function inkOnHeat(t: number): string {
  return t > 0.62 ? '#ffffff' : '#16211a';
}

/* ------------------------------- helpers ------------------------------- */

export function fmt(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1000) {
    return new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 0 }).format(value);
  }
  return new Intl.NumberFormat('ja-JP', { maximumFractionDigits: digits }).format(value);
}

export function fmtSigned(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${fmt(Math.abs(value), digits)}`;
}

function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) return [min];
  const rough = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(Math.abs(rough) || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((value) => value >= rough) ?? magnitude * 10;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let value = start; value <= max + step * 0.001; value += step) ticks.push(Number(value.toFixed(6)));
  return ticks;
}

function tickLabel(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  if (abs >= 10) return value.toFixed(0);
  if (abs >= 1) return value.toFixed(1);
  if (abs === 0) return '0';
  return value.toFixed(2);
}

/* ------------------------------ chart frame ---------------------------- */

/** Wraps a chart with an expand-to-modal control (zoom / enlarged reading). */
export function ChartFrame(props: {
  children: ReactNode;
  title: string;
  testId?: string;
  caption?: ReactNode;
  actions?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="viz-frame" data-testid={props.testId}>
      <div className="viz-frame-head">
        <span className="viz-frame-title">{props.title}</span>
        <div className="viz-frame-actions">
          {props.actions}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setExpanded(true)}
            aria-label={`${props.title} を拡大`}
            data-testid={props.testId ? `${props.testId}-expand` : undefined}
          >
            拡大
          </button>
        </div>
      </div>
      <div className="viz-frame-body">{props.children}</div>
      {props.caption ? <div className="viz-frame-caption">{props.caption}</div> : null}
      {expanded ? (
        <Modal
          title={props.title}
          titleJp="拡大表示"
          onClose={() => setExpanded(false)}
          className="modal-wide"
          testId={props.testId ? `${props.testId}-modal` : undefined}
        >
          <div className="viz-expanded">{props.children}</div>
          {props.caption ? <div className="viz-frame-caption">{props.caption}</div> : null}
        </Modal>
      ) : null}
    </div>
  );
}

/** A term with a short, always-available explanation (hover, focus or tap). */
export function HelpTip(props: { term: string; children: ReactNode; showTerm?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="viz-help">
      <button
        type="button"
        className="viz-help-trigger"
        aria-label={`${props.term} の説明`}
        title={props.term}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onBlur={() => setOpen(false)}
      >
        ?
      </button>
      {props.showTerm ? <span className="viz-help-term">{props.term}</span> : null}
      {open ? (
        <span className="viz-help-body" role="note">
          {props.children}
        </span>
      ) : null}
    </span>
  );
}

/** Inline glossary strip used at the top of each research tab. */
export function Glossary(props: { items: Array<{ term: string; body: string }> }) {
  return (
    <details className="viz-glossary">
      <summary>指標の読み方（{props.items.length} 項）</summary>
      <dl>
        {props.items.map((item) => (
          <div key={item.term}>
            <dt>{item.term}</dt>
            <dd>{item.body}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/* --------------------------- horizontal bars --------------------------- */

export interface HBarDatum {
  id: string;
  label: string;
  value: number;
  color?: string;
  /** Extra line under the label. */
  note?: string;
  emphasis?: 'champion' | 'family' | null;
}

/**
 * Horizontal bar comparison. `better` says whether a smaller or larger value
 * wins, which only changes the rank badge, never the bar geometry.
 */
export function HBarChart(props: {
  bars: HBarDatum[];
  valueLabel: string;
  format?: (value: number) => string;
  onSelect?: (id: string) => void;
  selectedId?: string | null;
  baseline?: number | null;
  baselineLabel?: string;
  testId?: string;
  labelWidth?: number;
  rowHeight?: number;
}) {
  const bars = props.bars.filter((bar) => Number.isFinite(bar.value));
  if (bars.length === 0) return <div className="empty-hint">比較できる数値がありません。</div>;
  const labelWidth = props.labelWidth ?? 208;
  const rowHeight = props.rowHeight ?? 32;
  const width = 760;
  const padding = { top: 10, right: 74, bottom: 26, left: labelWidth };
  const height = padding.top + padding.bottom + rowHeight * bars.length;
  const plotWidth = width - padding.left - padding.right;
  const values = bars.map((bar) => bar.value);
  const max = Math.max(...values, props.baseline ?? 0);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const scale = (value: number) => padding.left + ((value - min) / span) * plotWidth;
  const format = props.format ?? ((value: number) => fmt(value));
  const ticks = niceTicks(min, max, 4).filter((tick) => tick >= min && tick <= max);

  return (
    <figure className="viz-chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${props.valueLabel} の棒グラフ`}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={scale(tick)} x2={scale(tick)} y1={padding.top} y2={height - padding.bottom} className="chart-grid" />
            <text x={scale(tick)} y={height - padding.bottom + 14} className="chart-tick" textAnchor="middle">
              {tickLabel(tick)}
            </text>
          </g>
        ))}
        {props.baseline !== undefined && props.baseline !== null ? (
          <g>
            <line
              x1={scale(props.baseline)}
              x2={scale(props.baseline)}
              y1={padding.top - 4}
              y2={height - padding.bottom}
              className="viz-threshold"
            />
            <text x={scale(props.baseline) + 4} y={padding.top + 6} className="chart-tick viz-threshold-label">
              {props.baselineLabel ?? '基準'}
            </text>
          </g>
        ) : null}
        {bars.map((bar, index) => {
          const y = padding.top + rowHeight * index;
          const barHeight = rowHeight * 0.56;
          const yTop = y + (rowHeight - barHeight) / 2;
          const zero = scale(Math.max(0, min));
          const x = Math.min(zero, scale(bar.value));
          const barWidth = Math.max(1.5, Math.abs(scale(bar.value) - zero));
          const selected = props.selectedId === bar.id;
          return (
            <g
              key={bar.id}
              className={`viz-hbar ${selected ? 'selected' : ''} ${bar.emphasis ?? ''} ${props.onSelect ? 'clickable' : ''}`}
              role={props.onSelect ? 'button' : undefined}
              tabIndex={props.onSelect ? 0 : undefined}
              aria-label={`${bar.label} ${format(bar.value)}`}
              aria-pressed={props.onSelect ? selected : undefined}
              onClick={() => props.onSelect?.(bar.id)}
              onKeyDown={(event) => {
                if (!props.onSelect) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  props.onSelect(bar.id);
                }
              }}
              data-testid={props.testId ? `${props.testId}-bar-${bar.id}` : undefined}
            >
              <rect x={0} y={y} width={width} height={rowHeight} className="viz-hbar-hit" />
              <rect
                x={x}
                y={yTop}
                width={barWidth}
                height={barHeight}
                rx={4}
                fill={bar.color ?? 'var(--accent)'}
                className="viz-hbar-rect"
              />
              <text x={padding.left - 10} y={y + rowHeight / 2 + 1} className="viz-hbar-label" textAnchor="end">
                {bar.emphasis === 'champion' ? '♛ ' : ''}
                {bar.label}
              </text>
              {bar.note ? (
                <text x={padding.left - 10} y={y + rowHeight / 2 + 13} className="viz-hbar-note" textAnchor="end">
                  {bar.note}
                </text>
              ) : null}
              <text
                x={Math.min(width - 4, x + barWidth + 6)}
                y={y + rowHeight / 2 + 4}
                className="viz-hbar-value"
                textAnchor={x + barWidth + 6 > width - 40 ? 'end' : 'start'}
                dx={x + barWidth + 6 > width - 40 ? -12 : 0}
              >
                {format(bar.value)}
              </text>
            </g>
          );
        })}
        <line
          x1={padding.left}
          x2={width - padding.right}
          y1={height - padding.bottom}
          y2={height - padding.bottom}
          className="chart-axis"
        />
        <line x1={scale(Math.max(0, min))} x2={scale(Math.max(0, min))} y1={padding.top} y2={height - padding.bottom} className="chart-axis" />
        <text x={(padding.left + width - padding.right) / 2} y={height - 4} className="chart-label" textAnchor="middle">
          {props.valueLabel}
        </text>
      </svg>
    </figure>
  );
}

/* ------------------------------ PDP / curves --------------------------- */

export interface CurvePoint {
  value: number;
  label: string;
  mean: number;
  low: number;
  high: number;
  support: number;
}

/** Numeric PDP: mean prediction line, per-row spread band, support rug. */
export function PdpChart(props: {
  points: CurvePoint[];
  baselineMean?: number;
  xLabel: string;
  yLabel: string;
  testId?: string;
}) {
  const points = props.points.filter((point) => Number.isFinite(point.mean));
  if (points.length < 2) return <div className="empty-hint">PDP を描けるデータがありません。</div>;
  const width = 700;
  const height = 320;
  const pad = { top: 18, right: 18, bottom: 58, left: 68 };
  const xs = points.map((point) => point.value);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const lows = points.map((point) => (Number.isFinite(point.low) ? point.low : point.mean));
  const highs = points.map((point) => (Number.isFinite(point.high) ? point.high : point.mean));
  const yMin = Math.min(...lows, ...points.map((point) => point.mean));
  const yMax = Math.max(...highs, ...points.map((point) => point.mean));
  const ySpan = yMax - yMin || 1;
  const sx = (value: number) => pad.left + ((value - xMin) / (xMax - xMin || 1)) * (width - pad.left - pad.right);
  const sy = (value: number) => pad.top + (height - pad.top - pad.bottom) * (1 - (value - yMin) / ySpan);
  const line = points.map((point) => `${sx(point.value)},${sy(point.mean)}`).join(' ');
  const bandTop = points.map((point) => `${sx(point.value)},${sy(Number.isFinite(point.high) ? point.high : point.mean)}`).join(' ');
  const bandBottom = [...points]
    .reverse()
    .map((point) => `${sx(point.value)},${sy(Number.isFinite(point.low) ? point.low : point.mean)}`)
    .join(' ');
  const maxSupport = Math.max(1, ...points.map((point) => point.support));
  const yTicks = niceTicks(yMin, yMax, 4);

  return (
    <figure className="viz-chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${props.yLabel} の偏依存プロット`}>
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={sy(tick)} y2={sy(tick)} className="chart-grid" />
            <text x={pad.left - 8} y={sy(tick) + 3.5} className="chart-tick" textAnchor="end">
              {tickLabel(tick)}
            </text>
          </g>
        ))}
        <polygon points={`${bandTop} ${bandBottom}`} className="viz-pdp-band" />
        <polyline points={line} className="viz-pdp-line" />
        {props.baselineMean !== undefined && Number.isFinite(props.baselineMean) ? (
          <line
            x1={pad.left}
            x2={width - pad.right}
            y1={sy(props.baselineMean)}
            y2={sy(props.baselineMean)}
            className="viz-threshold"
          />
        ) : null}
        {points.map((point) => (
          <circle key={point.value} cx={sx(point.value)} cy={sy(point.mean)} r={3} className="viz-pdp-dot">
            <title>
              {point.label}: 平均 {fmt(point.mean)} / 帯 {fmt(point.low)}–{fmt(point.high)} / n={point.support}
            </title>
          </circle>
        ))}
        {points.map((point) => {
          const barHeight = (point.support / maxSupport) * 22;
          return (
            <rect
              key={`rug-${point.value}`}
              x={sx(point.value) - 3}
              y={height - pad.bottom + 20 - barHeight}
              width={6}
              height={Math.max(0.6, barHeight)}
              className="viz-pdp-rug"
            />
          );
        })}
        <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="chart-axis" />
        <line x1={pad.left} x2={pad.left} y1={pad.top} y2={height - pad.bottom} className="chart-axis" />
        {niceTicks(xMin, xMax, 5)
          .filter((tick) => tick >= xMin && tick <= xMax)
          .map((tick) => (
            <text key={`xt-${tick}`} x={sx(tick)} y={height - pad.bottom + 13} className="chart-tick" textAnchor="middle">
              {tickLabel(tick)}
            </text>
          ))}
        <text x={(pad.left + width - pad.right) / 2} y={height - 20} className="chart-label" textAnchor="middle">
          {props.xLabel}
        </text>
        <text x={pad.left - 52} y={pad.top + 8} className="chart-label">
          {props.yLabel}
        </text>
      </svg>
      <figcaption>
        線は平均予測、帯は行ごとの予測の 10–90 パーセンタイル、下のバーは各点を支える実測行数。
      </figcaption>
    </figure>
  );
}

/** Categorical PDP: one bar per level with a low–high whisker. */
export function CategoryPdpChart(props: {
  points: CurvePoint[];
  baselineMean?: number;
  yLabel: string;
  unit?: string;
  testId?: string;
}) {
  const points = props.points;
  if (points.length === 0) return <div className="empty-hint">水準がありません。</div>;
  const width = 700;
  const rowHeight = 30;
  const pad = { top: 16, right: 80, bottom: 30, left: 190 };
  const height = pad.top + pad.bottom + rowHeight * points.length;
  const lows = points.map((point) => Math.min(point.low, point.mean));
  const highs = points.map((point) => Math.max(point.high, point.mean));
  const min = Math.min(...lows);
  const max = Math.max(...highs);
  const span = max - min || 1;
  const sx = (value: number) => pad.left + ((value - min) / span) * (width - pad.left - pad.right);
  const yOf = (index: number) => pad.top + rowHeight * index + rowHeight / 2;

  return (
    <figure className="viz-chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${props.yLabel} の水準別プロット`}>
        {niceTicks(min, max, 4)
          .filter((tick) => tick >= min && tick <= max)
          .map((tick) => (
            <g key={tick}>
              <line x1={sx(tick)} x2={sx(tick)} y1={pad.top - 4} y2={height - pad.bottom} className="chart-grid" />
              <text x={sx(tick)} y={height - pad.bottom + 14} className="chart-tick" textAnchor="middle">
                {tickLabel(tick)}
              </text>
            </g>
          ))}
        {props.baselineMean !== undefined && Number.isFinite(props.baselineMean) ? (
          <line x1={sx(props.baselineMean)} x2={sx(props.baselineMean)} y1={pad.top - 4} y2={height - pad.bottom} className="viz-threshold" />
        ) : null}
        {points.map((point, index) => {
          const y = yOf(index);
          return (
            <g key={point.label}>
              <line x1={sx(Math.min(point.low, point.mean))} x2={sx(Math.max(point.high, point.mean))} y1={y} y2={y} className="viz-whisker" />
              <circle cx={sx(point.mean)} cy={y} r={5} fill="var(--accent)" />
              <text x={pad.left - 10} y={y + 3.5} className="viz-hbar-label" textAnchor="end">
                {point.label}
              </text>
              <text x={width - 6} y={y + 3.5} className="viz-hbar-value" textAnchor="end">
                {fmt(point.mean)}
              </text>
              <title>
                {point.label}: 平均 {fmt(point.mean)} / 帯 {fmt(point.low)}–{fmt(point.high)} / n={point.support}
              </title>
            </g>
          );
        })}
        <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="chart-axis" />
      </svg>
      <figcaption>水準ごとに全行をその水準へ置き換えたときの平均予測。ひげは行ごとの予測の 10–90 パーセンタイル。</figcaption>
    </figure>
  );
}

/* -------------------------------- box plot ----------------------------- */

export interface BoxDatum {
  label: string;
  count: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  points?: number[];
  emphasis?: boolean;
}

export function BoxPlotChart(props: {
  items: BoxDatum[];
  xLabel: string;
  testId?: string;
  format?: (value: number) => string;
}) {
  const items = props.items.filter((item) => Number.isFinite(item.median));
  if (items.length === 0) return <div className="empty-hint">分布を描けるデータがありません。</div>;
  const width = 720;
  const rowHeight = 34;
  const pad = { top: 12, right: 26, bottom: 34, left: 178 };
  const height = pad.top + pad.bottom + rowHeight * items.length;
  const min = Math.min(...items.map((item) => item.min));
  const max = Math.max(...items.map((item) => item.max));
  const span = max - min || 1;
  const sx = (value: number) => pad.left + ((value - min) / span) * (width - pad.left - pad.right);
  const format = props.format ?? ((value: number) => fmt(value));
  return (
    <figure className="viz-chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${props.xLabel} の分布`}>
        {niceTicks(min, max, 4)
          .filter((tick) => tick >= min && tick <= max)
          .map((tick) => (
            <g key={tick}>
              <line x1={sx(tick)} x2={sx(tick)} y1={pad.top} y2={height - pad.bottom} className="chart-grid" />
              <text x={sx(tick)} y={height - pad.bottom + 14} className="chart-tick" textAnchor="middle">
                {tickLabel(tick)}
              </text>
            </g>
          ))}
        <line x1={sx(0)} x2={sx(0)} y1={pad.top} y2={height - pad.bottom} className="chart-zero" />
        {items.map((item, index) => {
          const y = pad.top + rowHeight * index + rowHeight / 2;
          const boxHeight = 14;
          return (
            <g key={item.label} className={item.emphasis ? 'viz-box emphasis' : 'viz-box'}>
              <line x1={sx(item.min)} x2={sx(item.max)} y1={y} y2={y} className="viz-whisker" />
              <line x1={sx(item.min)} x2={sx(item.min)} y1={y - 5} y2={y + 5} className="viz-whisker" />
              <line x1={sx(item.max)} x2={sx(item.max)} y1={y - 5} y2={y + 5} className="viz-whisker" />
              <rect
                x={sx(item.q1)}
                y={y - boxHeight / 2}
                width={Math.max(1, sx(item.q3) - sx(item.q1))}
                height={boxHeight}
                className="viz-box-rect"
                rx={2}
              />
              <line x1={sx(item.median)} x2={sx(item.median)} y1={y - boxHeight / 2} y2={y + boxHeight / 2} className="viz-box-median" />
              {(item.points ?? []).slice(0, 14).map((value, pointIndex) => (
                <circle key={pointIndex} cx={sx(value)} cy={y + ((pointIndex % 3) - 1) * 4} r={1.8} className="viz-box-dot" />
              ))}
              <text x={pad.left - 10} y={y + 3.5} className="viz-hbar-label" textAnchor="end">
                {item.label}
                <tspan className="viz-hbar-note"> n={item.count}</tspan>
              </text>
              <text x={sx(item.median) + 6} y={y - boxHeight / 2 - 2} className="viz-box-value">
                {format(item.median)}
              </text>
              <title>
                {item.label}: 中央値 {format(item.median)} / IQR {format(item.q1)}–{format(item.q3)} / 範囲{' '}
                {format(item.min)}–{format(item.max)} / n={item.count}
              </title>
            </g>
          );
        })}
      </svg>
      <figcaption>{props.xLabel}。箱は IQR、太線は中央値、ひげは最小–最大、点は個別の値（最大 14 点）。</figcaption>
    </figure>
  );
}

/* ------------------------------- histogram ----------------------------- */

export function HistogramChart(props: {
  bins: Array<{ from: number; to: number; count: number }>;
  xLabel: string;
  yLabel?: string;
  testId?: string;
  markerAt?: number;
}) {
  const bins = props.bins;
  if (bins.length === 0) return <div className="empty-hint">ヒストグラムを作れる残差がありません。</div>;
  const width = 640;
  const height = 260;
  const pad = { top: 16, right: 16, bottom: 40, left: 48 };
  const maxCount = Math.max(1, ...bins.map((bin) => bin.count));
  const barWidth = (width - pad.left - pad.right) / bins.length;
  const yOf = (count: number) => pad.top + (height - pad.top - pad.bottom) * (1 - count / maxCount);
  const xLabelTicks = [bins[0].from, ...bins.map((bin) => bin.to)];
  const step = Math.max(1, Math.floor(xLabelTicks.length / 6));
  return (
    <figure className="viz-chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${props.xLabel} のヒストグラム`}>
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
          const count = Math.round(maxCount * fraction);
          return (
            <g key={fraction}>
              <line x1={pad.left} x2={width - pad.right} y1={yOf(count)} y2={yOf(count)} className="chart-grid" />
              <text x={pad.left - 8} y={yOf(count) + 3.5} className="chart-tick" textAnchor="end">
                {count}
              </text>
            </g>
          );
        })}
        {bins.map((bin, index) => {
          const x = pad.left + barWidth * index;
          const y = yOf(bin.count);
          return (
            <g key={`${bin.from}-${bin.to}`}>
              <rect x={x + 1} y={y} width={Math.max(1, barWidth - 2)} height={height - pad.bottom - y} className="viz-hist-bar" />
              <title>
                {fmt(bin.from, 0)} … {fmt(bin.to, 0)}: {bin.count} 件
              </title>
              {index % step === 0 ? (
                <text x={x} y={height - pad.bottom + 14} className="chart-tick" textAnchor="middle">
                  {tickLabel(bin.from)}
                </text>
              ) : null}
            </g>
          );
        })}
        <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="chart-axis" />
        <text x={(pad.left + width - pad.right) / 2} y={height - 6} className="chart-label" textAnchor="middle">
          {props.xLabel}
        </text>
        <text x={pad.left - 34} y={pad.top + 6} className="chart-label">
          {props.yLabel ?? '件数'}
        </text>
      </svg>
    </figure>
  );
}

/* -------------------------------- heat map ----------------------------- */

export function HeatmapChart(props: {
  surface: ResponseSurface;
  format?: (value: number) => string;
  testId?: string;
}) {
  const { surface } = props;
  const format = props.format ?? ((value: number) => fmt(value, 0));
  const [hover, setHover] = useState<{ xi: number; yi: number } | null>(null);
  const width = 720;
  const height = 460;
  const pad = { top: 16, right: 96, bottom: 46, left: 62 };
  const cellW = (width - pad.left - pad.right) / surface.xValues.length;
  const cellH = (height - pad.top - pad.bottom) / surface.yValues.length;
  const span = surface.zMax - surface.zMin || 1;
  const t = (value: number) => (value - surface.zMin) / span;

  const hoveredValue =
    hover && Number.isFinite(surface.z[hover.xi]?.[hover.yi]) ? surface.z[hover.xi][hover.yi] : null;

  return (
    <div className="viz-heat">
      <figure className="viz-chart">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${surface.xName} と ${surface.yName} の応答ヒートマップ`} data-testid={props.testId}>
          <defs>
            <pattern id="viz-hatch" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <line x1="0" y1="0" x2="0" y2="6" className="viz-hatch-line" />
            </pattern>
          </defs>
          {surface.xValues.map((x, xi) =>
            surface.yValues.map((y, yi) => {
              const value = surface.z[xi][yi];
              const ratio = t(value);
              const selected = hover?.xi === xi && hover?.yi === yi;
              return (
                <g key={`${xi}-${yi}`}>
                  <rect
                    x={pad.left + cellW * xi}
                    y={pad.top + cellH * (surface.yValues.length - 1 - yi)}
                    width={cellW + 0.5}
                    height={cellH + 0.5}
                    fill={Number.isFinite(value) ? heatColor(ratio) : 'var(--panel-3)'}
                    className={`viz-heat-cell ${selected ? 'selected' : ''}`}
                    onMouseEnter={() => setHover({ xi, yi })}
                    onMouseLeave={() => setHover(null)}
                    onClick={() => setHover({ xi, yi })}
                  >
                    <title>
                      {`${surface.xName} ${fmt(x, 1)} × ${surface.yName} ${fmt(y, 1)} → ${format(value)}`}
                      {surface.extrapolated[xi][yi] ? '（観測範囲外）' : surface.inHull[xi][yi] ? '' : '（未観測領域）'}
                    </title>
                  </rect>
                  {!surface.inHull[xi][yi] ? (
                    <rect
                      x={pad.left + cellW * xi}
                      y={pad.top + cellH * (surface.yValues.length - 1 - yi)}
                      width={cellW + 0.5}
                      height={cellH + 0.5}
                      fill="url(#viz-hatch)"
                      className="viz-heat-mask"
                      pointerEvents="none"
                    />
                  ) : null}
                  {surface.extrapolated[xi][yi] ? (
                    <rect
                      x={pad.left + cellW * xi}
                      y={pad.top + cellH * (surface.yValues.length - 1 - yi)}
                      width={cellW + 0.5}
                      height={cellH + 0.5}
                      className="viz-heat-outside"
                      pointerEvents="none"
                    />
                  ) : null}
                </g>
              );
            }),
          )}
          <rect x={pad.left} y={pad.top} width={width - pad.left - pad.right} height={height - pad.top - pad.bottom} className="chart-axis" fill="none" />
          {niceTicks(surface.observed.xMin, surface.observed.xMax, 5).map((tick) => {
            const raw = pad.left + ((tick - surface.xValues[0]) / (surface.xValues[surface.xValues.length - 1] - surface.xValues[0] || 1)) * (width - pad.left - pad.right);
            const position = Math.min(width - pad.right, Math.max(pad.left, raw));
            return (
              <text key={`hx-${tick}`} x={position} y={height - pad.bottom + 14} className="chart-tick" textAnchor="middle">
                {tickLabel(tick)}
              </text>
            );
          })}
          {niceTicks(surface.observed.yMin, surface.observed.yMax, 5).map((tick) => {
            const raw = pad.top + (1 - (tick - surface.yValues[0]) / (surface.yValues[surface.yValues.length - 1] - surface.yValues[0] || 1)) * (height - pad.top - pad.bottom);
            const position = Math.min(height - pad.bottom, Math.max(pad.top, raw));
            return (
              <text key={`hy-${tick}`} x={pad.left - 8} y={position + 3.5} className="chart-tick" textAnchor="end">
                {tickLabel(tick)}
              </text>
            );
          })}
          <text x={(pad.left + width - pad.right) / 2} y={height - 10} className="chart-label" textAnchor="middle">
            {surface.xName}
            {surface.xUnit ? ` (${surface.xUnit})` : ''}
          </text>
          <text
            x={14}
            y={(pad.top + height - pad.bottom) / 2}
            className="chart-label"
            textAnchor="middle"
            transform={`rotate(-90 14 ${(pad.top + height - pad.bottom) / 2})`}
          >
            {surface.yName}
            {surface.yUnit ? ` (${surface.yUnit})` : ''}
          </text>
          {Array.from({ length: 24 }, (_, index) => {
            const ratio = index / 23;
            const barHeight = (height - pad.top - pad.bottom) / 24;
            return (
              <rect
                key={`legend-${index}`}
                x={width - pad.right + 24}
                y={pad.top + (23 - index) * barHeight}
                width={14}
                height={barHeight + 0.5}
                fill={heatColor(ratio)}
              />
            );
          })}
          <text x={width - pad.right + 44} y={pad.top + 6} className="chart-tick">
            {format(surface.zMax)}
          </text>
          <text x={width - pad.right + 44} y={height - pad.bottom} className="chart-tick">
            {format(surface.zMin)}
          </text>
        </svg>
      </figure>
      <div className="viz-heat-info" data-testid={props.testId ? `${props.testId}-info` : undefined}>
        {hover ? (
          <>
            <span>
              {surface.xName} <b>{fmt(surface.xValues[hover.xi], 1)}</b>
              {surface.xUnit ? ` ${surface.xUnit}` : ''} · {surface.yName} <b>{fmt(surface.yValues[hover.yi], 1)}</b>
              {surface.yUnit ? ` ${surface.yUnit}` : ''}
            </span>
            <span>
              予測 <b>{hoveredValue !== null ? format(hoveredValue) : '—'}</b>
            </span>
            <span className="viz-sub">観測 {surface.support[hover.xi][hover.yi]} 行</span>
            {surface.extrapolated[hover.xi][hover.yi] ? (
              <span className="viz-flag danger">観測範囲外（外挿）</span>
            ) : !surface.inHull[hover.xi][hover.yi] ? (
              <span className="viz-flag warn">未観測領域</span>
            ) : (
              <span className="viz-flag ok">観測内</span>
            )}
          </>
        ) : (
          <span className="viz-sub">セルに触れると座標・予測値・観測行数を表示します。斜線は学習データの凸包外（未観測）、赤枠は観測範囲外の外挿です。</span>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- 3D surface ---------------------------- */

/**
 * Interactive response surface on a plain SVG mesh: drag to rotate, buttons or
 * the wheel to zoom, hover to read the cell. Painter's algorithm over the quads,
 * so no WebGL and no canvas — it prints and scales like the rest of the charts.
 */
export function Surface3DChart(props: {
  surface: ResponseSurface;
  format?: (value: number) => string;
  testId?: string;
  initialYaw?: number;
  initialPitch?: number;
}) {
  const { surface } = props;
  const format = props.format ?? ((value: number) => fmt(value, 0));
  const [yaw, setYaw] = useState(props.initialYaw ?? -0.9);
  const [pitch, setPitch] = useState(props.initialPitch ?? 0.62);
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<{ xi: number; yi: number } | null>(null);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const width = 720;
  const height = 470;
  const spanZ = surface.zMax - surface.zMin || 1;
  /** Relief of the height axis relative to the footprint, so the shape reads. */
  const zRelief = 0.62;

  const nx = surface.xValues.length;
  const ny = surface.yValues.length;

  const rotator = useMemo(() => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    return (x: number, y: number, z: number) => {
      const centredX = x - 0.5;
      const centredY = y - 0.5;
      const centredZ = z - zRelief / 2;
      const rx = centredX * cosY - centredY * sinY;
      const ry = centredX * sinY + centredY * cosY;
      const screenX = rx;
      const screenY = ry * sinP - centredZ * cosP;
      const depth = ry * cosP + centredZ * sinP;
      return { screenX, screenY, depth };
    };
  }, [yaw, pitch, zRelief]);

  const projected = useMemo(() => {
    const grid: Array<Array<{ screenX: number; screenY: number; depth: number }>> = [];
    for (let xi = 0; xi < nx; xi += 1) {
      const column: Array<{ screenX: number; screenY: number; depth: number }> = [];
      for (let yi = 0; yi < ny; yi += 1) {
        const value = surface.z[xi][yi];
        const z = Number.isFinite(value) ? ((value - surface.zMin) / spanZ) * zRelief : 0;
        column.push(rotator(xi / (nx - 1), yi / (ny - 1), z));
      }
      grid.push(column);
    }
    return grid;
  }, [nx, ny, rotator, surface, spanZ, zRelief]);

  const scale = 300 * zoom;
  const cx = width / 2;
  const cy = height / 2 + 20;
  const toScreen = (point: { screenX: number; screenY: number }) => ({
    x: cx + point.screenX * scale,
    y: cy + point.screenY * scale,
  });

  const quads = useMemo(() => {
    const list: Array<{
      xi: number;
      yi: number;
      points: string;
      depth: number;
      value: number;
    }> = [];
    for (let xi = 0; xi < nx - 1; xi += 1) {
      for (let yi = 0; yi < ny - 1; yi += 1) {
        const corners = [projected[xi][yi], projected[xi + 1][yi], projected[xi + 1][yi + 1], projected[xi][yi + 1]];
        if (corners.some((corner) => !Number.isFinite(corner.depth))) continue;
        const screen = corners.map(toScreen);
        const values = [
          surface.z[xi][yi],
          surface.z[xi + 1][yi],
          surface.z[xi + 1][yi + 1],
          surface.z[xi][yi + 1],
        ].filter((value) => Number.isFinite(value));
        if (values.length === 0) continue;
        list.push({
          xi,
          yi,
          points: screen.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' '),
          depth: corners.reduce((sum, corner) => sum + corner.depth, 0) / 4,
          value: values.reduce((sum, value) => sum + value, 0) / values.length,
        });
      }
    }
    return list.sort((a, b) => a.depth - b.depth);
  }, [nx, ny, projected, surface, scale, cx, cy]);

  const baseCorners = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ].map((corner) => toScreen(rotator(corner.x, corner.y, 0)));

  const topCorners = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ].map((corner) => toScreen(rotator(corner.x, corner.y, zRelief)));

  const axisLines = [
    { key: 'x', from: toScreen(rotator(0, 0, 0)), to: toScreen(rotator(1, 0, 0)) },
    { key: 'y', from: toScreen(rotator(0, 0, 0)), to: toScreen(rotator(0, 1, 0)) },
    { key: 'z', from: toScreen(rotator(0, 0, 0)), to: toScreen(rotator(0, 0, zRelief)) },
  ];

  const axisLabels = [
    {
      text: `${surface.xName}`,
      at: toScreen(rotator(1.1, 0.06, 0)),
      min: `${fmt(surface.xValues[0], 0)}`,
      minAt: toScreen(rotator(0, 0, 0)),
      max: `${fmt(surface.xValues[surface.xValues.length - 1], 0)}`,
      maxAt: toScreen(rotator(1, 0, 0)),
    },
    {
      text: `${surface.yName}`,
      at: toScreen(rotator(0.06, 1.1, 0)),
      min: `${fmt(surface.yValues[0], 1)}`,
      minAt: toScreen(rotator(0, 0, 0)),
      max: `${fmt(surface.yValues[surface.yValues.length - 1], 1)}`,
      maxAt: toScreen(rotator(0, 1, 0)),
    },
  ];

  const zTop = toScreen(rotator(0, 0, zRelief));
  const zBottom = toScreen(rotator(0, 0, 0));
  const hoveredValue = hover && Number.isFinite(surface.z[hover.xi]?.[hover.yi]) ? surface.z[hover.xi][hover.yi] : null;

  return (
    <div className="viz-surface" data-testid={props.testId}>
      <div className="viz-surface-controls">
        <label>
          回転
          <input
            type="range"
            min={-3.14}
            max={3.14}
            step={0.01}
            value={yaw}
            onChange={(event) => setYaw(Number(event.target.value))}
            data-testid="surface-yaw"
          />
        </label>
        <label>
          俯角
          <input
            type="range"
            min={0.15}
            max={1.5}
            step={0.01}
            value={pitch}
            onChange={(event) => setPitch(Number(event.target.value))}
            data-testid="surface-pitch"
          />
        </label>
        <div className="viz-surface-zoom">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setZoom((value) => Math.min(2.4, value * 1.15))} aria-label="拡大">
            ＋
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setZoom((value) => Math.max(0.5, value / 1.15))} aria-label="縮小">
            −
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              setYaw(props.initialYaw ?? -0.9);
              setPitch(props.initialPitch ?? 0.62);
              setZoom(1);
            }}
          >
            リセット
          </button>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${surface.xName} と ${surface.yName} の3D応答曲面`}
        className="viz-surface-svg"
        onMouseDown={(event) => {
          dragRef.current = { x: event.clientX, y: event.clientY, yaw, pitch };
        }}
        onMouseMove={(event) => {
          if (!dragRef.current) return;
          const dx = event.clientX - dragRef.current.x;
          const dy = event.clientY - dragRef.current.y;
          setYaw(dragRef.current.yaw + dx * 0.01);
          setPitch(Math.min(1.5, Math.max(0.15, dragRef.current.pitch - dy * 0.006)));
        }}
        onMouseUp={() => {
          dragRef.current = null;
        }}
        onMouseLeave={() => {
          dragRef.current = null;
          setHover(null);
        }}
        onWheel={(event) => {
          event.preventDefault();
          setZoom((value) => Math.min(2.4, Math.max(0.5, value * (event.deltaY > 0 ? 0.94 : 1.06))));
        }}
      >
        <polygon points={baseCorners.map((point) => `${point.x},${point.y}`).join(' ')} className="viz-surface-base" />
        {baseCorners.map((corner, index) => (
          <line
            key={`edge-${index}`}
            x1={corner.x}
            y1={corner.y}
            x2={topCorners[index].x}
            y2={topCorners[index].y}
            className="viz-surface-box"
          />
        ))}
        {axisLines.map((line) => (
          <line key={line.key} x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y} className="viz-surface-axis" />
        ))}
        {quads.map((quad) => {
          const ratio = (quad.value - surface.zMin) / spanZ;
          const active =
            hover &&
            (hover.xi === quad.xi || hover.xi === quad.xi + 1) &&
            (hover.yi === quad.yi || hover.yi === quad.yi + 1);
          return (
            <polygon
              key={`${quad.xi}-${quad.yi}`}
              points={quad.points}
              fill={heatColor(ratio)}
              className={`viz-surface-quad ${active ? 'active' : ''}`}
              onMouseEnter={() => setHover({ xi: quad.xi, yi: quad.yi })}
              onClick={() => setHover({ xi: quad.xi, yi: quad.yi })}
            >
              <title>
                {`${surface.xName} ${fmt(surface.xValues[quad.xi], 1)} × ${surface.yName} ${fmt(
                  surface.yValues[quad.yi],
                  1,
                )} → ${format(quad.value)}`}
              </title>
            </polygon>
          );
        })}
        {axisLabels.map((label) => (
          <g key={label.text}>
            <text x={label.at.x} y={label.at.y} className="chart-label" textAnchor="middle">
              {label.text}
            </text>
            <text x={label.minAt.x - 6} y={label.minAt.y + 10} className="chart-tick" textAnchor="end">
              {label.min}
            </text>
            <text x={label.maxAt.x + 4} y={label.maxAt.y + 10} className="chart-tick">
              {label.max}
            </text>
          </g>
        ))}
        <text x={zTop.x - 8} y={zTop.y} className="chart-tick" textAnchor="end">
          {format(surface.zMax)}
        </text>
        <text x={zBottom.x - 8} y={zBottom.y} className="chart-tick" textAnchor="end">
          {format(surface.zMin)}
        </text>
      </svg>
      <div className="viz-heat-info">
        {hover ? (
          <>
            <span>
              {surface.xName} <b>{fmt(surface.xValues[hover.xi], 1)}</b> · {surface.yName}{' '}
              <b>{fmt(surface.yValues[hover.yi], 1)}</b>
            </span>
            <span>
              予測 <b>{hoveredValue !== null ? format(hoveredValue) : '—'}</b>
            </span>
            <span className="viz-sub">観測 {surface.support[hover.xi][hover.yi]} 行</span>
            {surface.extrapolated[hover.xi][hover.yi] ? <span className="viz-flag danger">外挿</span> : null}
          </>
        ) : (
          <span className="viz-sub">ドラッグで回転、ホイールまたは ＋/− で拡大。面に触れると座標と予測値を表示します。</span>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- multi line ---------------------------- */

export interface MultiSeries {
  id: string;
  label: string;
  color: string;
  points: Array<{ x: number; y: number; round?: number }>;
  dashed?: boolean;
}

/** Line chart on a numeric x axis (measured rows), with event markers. */
export function RowsLineChart(props: {
  series: MultiSeries[];
  xLabel: string;
  yLabel: string;
  markers?: Array<{ x: number; label: string; tone?: 'accent' | 'warn' }>;
  testId?: string;
  betterIsLower?: boolean;
}) {
  const series = props.series.filter((entry) => entry.points.length > 0);
  const all = series.flatMap((entry) => entry.points).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  if (all.length === 0) return <div className="empty-hint">履歴がまだありません。</div>;
  const width = 720;
  const height = 340;
  const pad = { top: 18, right: 26, bottom: 46, left: 66 };
  const xs = all.map((point) => point.x);
  const ys = all.map((point) => point.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const rawMin = Math.min(...ys);
  const rawMax = Math.max(...ys);
  const padY = (rawMax - rawMin || 1) * 0.12;
  const yMin = Math.max(0, rawMin - padY);
  const yMax = rawMax + padY;
  const sx = (value: number) => pad.left + (xMax === xMin ? 0.5 : (value - xMin) / (xMax - xMin)) * (width - pad.left - pad.right);
  const sy = (value: number) => pad.top + (height - pad.top - pad.bottom) * (1 - (value - yMin) / (yMax - yMin || 1));

  return (
    <figure className="viz-chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${props.yLabel} の推移`}>
        {niceTicks(yMin, yMax, 4).map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={sy(tick)} y2={sy(tick)} className="chart-grid" />
            <text x={pad.left - 8} y={sy(tick) + 3.5} className="chart-tick" textAnchor="end">
              {tickLabel(tick)}
            </text>
          </g>
        ))}
        {(props.markers ?? []).map((marker) => (
          <g key={`${marker.x}-${marker.label}`}>
            <line
              x1={sx(marker.x)}
              x2={sx(marker.x)}
              y1={pad.top}
              y2={height - pad.bottom}
              className={`viz-marker ${marker.tone === 'warn' ? 'warn' : ''}`}
            />
            <text x={sx(marker.x) + 4} y={pad.top + 10} className="viz-marker-label">
              {marker.label}
            </text>
          </g>
        ))}
        {series.map((entry) => {
          const path = entry.points
            .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
            .map((point, index) => `${index === 0 ? 'M' : 'L'}${sx(point.x).toFixed(1)},${sy(point.y).toFixed(1)}`)
            .join(' ');
          return (
            <g key={entry.id}>
              <path
                d={path}
                fill="none"
                stroke={entry.color}
                strokeWidth={2}
                strokeDasharray={entry.dashed ? '5 4' : undefined}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {entry.points.map((point, index) => (
                <circle key={index} cx={sx(point.x)} cy={sy(point.y)} r={3.4} fill={entry.color}>
                  <title>
                    {entry.label} · {point.x} 行 · {props.yLabel} {fmt(point.y, 2)}
                  </title>
                </circle>
              ))}
            </g>
          );
        })}
        <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="chart-axis" />
        <line x1={pad.left} x2={pad.left} y1={pad.top} y2={height - pad.bottom} className="chart-axis" />
        {[...new Set(xs)].slice(0, 12).map((tick) => (
          <text key={tick} x={sx(tick)} y={height - pad.bottom + 14} className="chart-tick" textAnchor="middle">
            {tick}
          </text>
        ))}
        <text x={(pad.left + width - pad.right) / 2} y={height - 8} className="chart-label" textAnchor="middle">
          {props.xLabel}
        </text>
        <text x={pad.left - 48} y={pad.top + 4} className="chart-label">
          {props.yLabel}
        </text>
      </svg>
      <figcaption>
        <span className="chart-legend">
          {series.map((entry) => (
            <span key={entry.id}>
              <i style={{ background: entry.color }} aria-hidden="true" />
              {entry.label}
            </span>
          ))}
        </span>
      </figcaption>
    </figure>
  );
}

/* ------------------------------- misc bits ----------------------------- */

/** Small legend / toggle chip used above charts. */
export function LegendToggle(props: {
  active: boolean;
  color: string;
  label: string;
  onToggle: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className={`viz-legend-chip ${props.active ? 'active' : ''}`}
      aria-pressed={props.active}
      onClick={props.onToggle}
      data-testid={props.testId}
    >
      <i style={{ background: props.active ? props.color : 'transparent', borderColor: props.color }} aria-hidden="true" />
      {props.label}
    </button>
  );
}

/** Metric switch used by VIS-01 / VIS-02. */
export function MetricSeg<T extends string>(props: {
  value: T;
  options: Array<{ value: T; label: string; hint?: string }>;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="seg" role="group" aria-label={props.ariaLabel}>
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={props.value === option.value}
          title={option.hint}
          onClick={() => props.onChange(option.value)}
          data-testid={`viz-seg-${option.value}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export const ALGORITHM_IDS: AlgorithmId[] = [...ALGORITHM_ORDER];
