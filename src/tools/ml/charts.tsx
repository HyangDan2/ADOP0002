import type { ReactNode } from 'react';

/**
 * Small, dependency-free SVG charts.
 *
 * They draw the numbers the engine produced — no smoothing, no sampled
 * "illustrative" series — and use the theme's CSS variables so light/dark swaps
 * carry through.
 */

const W = 640;
const H = 300;
const PAD = { left: 58, right: 16, top: 16, bottom: 38 };

function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) return [min];
  const span = max - min;
  const rough = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((value) => value >= rough) ?? magnitude * 10;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let value = start; value <= max + step * 0.001; value += step) ticks.push(value);
  return ticks;
}

function formatTick(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  if (abs >= 10) return value.toFixed(0);
  if (abs >= 1) return value.toFixed(1);
  if (abs === 0) return '0';
  return value.toFixed(2);
}

interface Scale {
  x: (value: number) => number;
  y: (value: number) => number;
}

function makeScale(xMin: number, xMax: number, yMin: number, yMax: number): Scale {
  const xSpan = xMax - xMin || 1;
  const ySpan = yMax - yMin || 1;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  return {
    x: (value) => PAD.left + ((value - xMin) / xSpan) * plotW,
    y: (value) => PAD.top + plotH - ((value - yMin) / ySpan) * plotH,
  };
}

function Axes(props: {
  scale: Scale;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  xLabel: string;
  yLabel: string;
  yTicks?: number[];
  xTicks?: number[];
}) {
  const yTicks = props.yTicks ?? niceTicks(props.yMin, props.yMax, 4);
  const xTicks = props.xTicks ?? niceTicks(props.xMin, props.xMax, 5);
  return (
    <g>
      {yTicks.map((tick) =>
        tick >= props.yMin - 1e-9 && tick <= props.yMax + 1e-9 ? (
          <g key={`y-${tick}`}>
            <line x1={PAD.left} x2={W - PAD.right} y1={props.scale.y(tick)} y2={props.scale.y(tick)} className="chart-grid" />
            <text x={PAD.left - 8} y={props.scale.y(tick) + 3.5} className="chart-tick" textAnchor="end">
              {formatTick(tick)}
            </text>
          </g>
        ) : null,
      )}
      {xTicks.map((tick) =>
        tick >= props.xMin - 1e-9 && tick <= props.xMax + 1e-9 ? (
          <g key={`x-${tick}`}>
            <line x1={props.scale.x(tick)} x2={props.scale.x(tick)} y1={PAD.top} y2={H - PAD.bottom} className="chart-grid" />
            <text x={props.scale.x(tick)} y={H - PAD.bottom + 14} className="chart-tick" textAnchor="middle">
              {formatTick(tick)}
            </text>
          </g>
        ) : null,
      )}
      <line x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} className="chart-axis" />
      <line x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={H - PAD.bottom} className="chart-axis" />
      <text x={(PAD.left + W - PAD.right) / 2} y={H - 6} className="chart-label" textAnchor="middle">
        {props.xLabel}
      </text>
      <text x={14} y={(PAD.top + H - PAD.bottom) / 2} className="chart-label" textAnchor="middle" transform={`rotate(-90 14 ${(PAD.top + H - PAD.bottom) / 2})`}>
        {props.yLabel}
      </text>
    </g>
  );
}

export function ScatterPlot(props: {
  points: Array<{ x: number; y: number }>;
  xLabel: string;
  yLabel: string;
  diagonal?: boolean;
  caption?: ReactNode;
  testId?: string;
}) {
  const values = props.points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  if (values.length === 0) return <div className="empty-hint">プロットできるデータがありません。</div>;
  const xs = values.map((point) => point.x);
  const ys = values.map((point) => point.y);
  const min = Math.min(...xs, ...ys);
  const max = Math.max(...xs, ...ys);
  const pad = (max - min) * 0.04 || 1;
  const scale = makeScale(min - pad, max + pad, min - pad, max + pad);
  return (
    <figure className="chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${props.xLabel} と ${props.yLabel} の散布図`}>
        <Axes scale={scale} xMin={min - pad} xMax={max + pad} yMin={min - pad} yMax={max + pad} xLabel={props.xLabel} yLabel={props.yLabel} />
        {props.diagonal ? (
          <line x1={scale.x(min - pad)} y1={scale.y(min - pad)} x2={scale.x(max + pad)} y2={scale.y(max + pad)} className="chart-diagonal" />
        ) : null}
        {values.map((point, index) => (
          <circle key={index} cx={scale.x(point.x)} cy={scale.y(point.y)} r={3.4} className="chart-dot" />
        ))}
      </svg>
      {props.caption ? <figcaption>{props.caption}</figcaption> : null}
    </figure>
  );
}

export function ResidualPlot(props: {
  points: Array<{ predicted: number; residual: number }>;
  band?: number;
  xLabel?: string;
  caption?: ReactNode;
  testId?: string;
}) {
  const values = props.points.filter((point) => Number.isFinite(point.predicted) && Number.isFinite(point.residual));
  if (values.length === 0) return <div className="empty-hint">残差データがありません。</div>;
  const xs = values.map((point) => point.predicted);
  const ys = values.map((point) => point.residual);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yBound = Math.max(Math.abs(Math.min(...ys)), Math.abs(Math.max(...ys)), 1);
  const xPad = (xMax - xMin) * 0.04 || 1;
  const scale = makeScale(xMin - xPad, xMax + xPad, -yBound * 1.15, yBound * 1.15);
  const band = props.band ?? 0;
  return (
    <figure className="chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="予測値と残差の散布図">
        <Axes
          scale={scale}
          xMin={xMin - xPad}
          xMax={xMax + xPad}
          yMin={-yBound * 1.15}
          yMax={yBound * 1.15}
          xLabel={props.xLabel ?? '予測値'}
          yLabel="残差 (実測 − 予測)"
        />
        {band > 0 ? (
          <>
            <rect
              x={PAD.left}
              y={scale.y(band)}
              width={W - PAD.left - PAD.right}
              height={Math.max(0, scale.y(-band) - scale.y(band))}
              className="chart-band"
            />
            <line x1={PAD.left} x2={W - PAD.right} y1={scale.y(band)} y2={scale.y(band)} className="chart-band-line" />
            <line x1={PAD.left} x2={W - PAD.right} y1={scale.y(-band)} y2={scale.y(-band)} className="chart-band-line" />
          </>
        ) : null}
        <line x1={PAD.left} x2={W - PAD.right} y1={scale.y(0)} y2={scale.y(0)} className="chart-zero" />
        {values.map((point, index) => (
          <circle key={index} cx={scale.x(point.predicted)} cy={scale.y(point.residual)} r={3.2} className="chart-dot residual" />
        ))}
      </svg>
      {props.caption ? <figcaption>{props.caption}</figcaption> : null}
    </figure>
  );
}

export interface LineSeries {
  label: string;
  points: Array<{ x: number; y: number }>;
  color: string;
}

export function LineChart(props: {
  series: LineSeries[];
  xLabel: string;
  yLabel: string;
  caption?: ReactNode;
  testId?: string;
  yMinZero?: boolean;
}) {
  const all = props.series.flatMap((series) => series.points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
  if (all.length === 0) return <div className="empty-hint">履歴がまだありません。</div>;
  const xs = all.map((point) => point.x);
  const ys = all.map((point) => point.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = props.yMinZero ? 0 : Math.min(...ys) * 0.95;
  const yMax = Math.max(...ys) * 1.05;
  const xPad = xMax === xMin ? 1 : 0;
  const scale = makeScale(xMin - xPad, xMax + xPad, yMin, yMax);
  return (
    <figure className="chart" data-testid={props.testId}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${props.yLabel} の推移`}>
        <Axes scale={scale} xMin={xMin - xPad} xMax={xMax + xPad} yMin={yMin} yMax={yMax} xLabel={props.xLabel} yLabel={props.yLabel} />
        {props.series.map((series) => {
          const points = series.points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
          if (points.length === 0) return null;
          const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${scale.x(point.x).toFixed(1)},${scale.y(point.y).toFixed(1)}`).join(' ');
          return (
            <g key={series.label}>
              <path d={path} fill="none" stroke={series.color} strokeWidth={2.1} strokeLinejoin="round" strokeLinecap="round" />
              {points.map((point, index) => (
                <circle key={index} cx={scale.x(point.x)} cy={scale.y(point.y)} r={3} fill={series.color} />
              ))}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span className="chart-legend">
          {props.series.map((series) => (
            <span key={series.label}>
              <i style={{ background: series.color }} aria-hidden="true" />
              {series.label}
            </span>
          ))}
        </span>
        {props.caption}
      </figcaption>
    </figure>
  );
}

export function ProgressBar(props: { done: number; total: number; label?: string }) {
  const ratio = props.total > 0 ? Math.min(1, props.done / props.total) : 0;
  return (
    <div className="ml-progress" role="progressbar" aria-valuemin={0} aria-valuemax={props.total} aria-valuenow={props.done}>
      <div className="ml-progress-track">
        <div className="ml-progress-fill" style={{ width: `${ratio * 100}%` }} />
      </div>
      <span className="ml-progress-label">
        {props.label ?? `${props.done} / ${props.total}`}
      </span>
    </div>
  );
}
