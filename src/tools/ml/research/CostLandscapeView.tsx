import { useMemo, useState } from 'react';
import { useMl } from '../../../state/MlProvider';
import { Badge, EmptyHint } from '../../../components/ui';
import { Panel, formatMetric } from '../shared';
import {
  championOf,
  holdoutRows,
  quantile,
  responseSurface,
  type ResponseSurface,
} from '../../../engine/ml/viz';
import type { FeatureSpec } from '../../../engine/ml/types';
import { ChartFrame, Glossary, HeatmapChart, HelpTip, Surface3DChart, fmt } from './vizKit';

const GRID_OPTIONS = [9, 13, 21];

function medianOf(values: number[]): number {
  return quantile(values, 0.5);
}

function modeOf(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/**
 * VIS-04 Cost Landscape — the model's own surface.
 *
 * Every cell is one real prediction for one specification. The grid also carries
 * the observed support and the convex hull of the (x, y) data, so a cell that the
 * training data never covered is drawn as such instead of being sold as fact.
 */
export function CostLandscapeView() {
  const { project, run, train, training } = useMl();
  const [xId, setXId] = useState<string | null>(null);
  const [yId, setYId] = useState<string | null>(null);
  const [gridSize, setGridSize] = useState(13);
  const [specRange, setSpecRange] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string | number>>({});

  const champion = useMemo(() => championOf(run), [run]);
  const rows = useMemo(() => (project && run ? holdoutRows(project, run) : []), [project, run]);

  const numericFeatures = useMemo<FeatureSpec[]>(
    () => (project?.features ?? []).filter((spec) => spec.type === 'numeric'),
    [project],
  );
  const axes = useMemo(() => {
    const first = xId ?? numericFeatures[0]?.id ?? null;
    const second = yId ?? numericFeatures.find((spec) => spec.id !== first)?.id ?? null;
    return { x: first, y: second };
  }, [xId, yId, numericFeatures]);

  const otherFeatures = useMemo<FeatureSpec[]>(
    () => (project?.features ?? []).filter((spec) => spec.type !== 'numeric' || (spec.id !== axes.x && spec.id !== axes.y)),
    [project, axes.x, axes.y],
  );


  const defaults = useMemo<Record<string, string | number>>(() => {
    if (!project) return {};
    const source = rows.length > 0 ? rows : project.rows;
    const values: Record<string, string | number> = {};
    for (const spec of project.features) {
      if (spec.type === 'categorical') {
        const levels = source.map((row) => String(row.values[spec.id] ?? '')).filter(Boolean);
        values[spec.id] = modeOf(levels) || spec.categories[0] || '';
      } else {
        const numbers = source
          .map((row) => Number(row.values[spec.id]))
          .filter((value) => Number.isFinite(value));
        values[spec.id] = numbers.length > 0 ? medianOf(numbers) : (spec.min ?? 0);
      }
    }
    return values;
  }, [project, rows]);

  const fixed = useMemo(() => {
    const effective: Record<string, string | number> = { ...defaults, ...overrides };
    if (axes.x) delete effective[axes.x];
    if (axes.y) delete effective[axes.y];
    return effective;
  }, [defaults, overrides, axes.x, axes.y]);

  const surface = useMemo<ResponseSurface | null>(() => {
    if (!project || !champion || !axes.x || !axes.y) return null;
    return responseSurface(project, champion, rows, axes.x, axes.y, fixed, { gridSize, useSpecRange: specRange });
  }, [project, champion, rows, axes.x, axes.y, fixed, gridSize, specRange]);

  if (!project) return null;
  if (!run) return <EmptyHint title="学習がまだです">学習後に、2 変数の応答曲面を描けます。</EmptyHint>;
  if (!champion) {
    return (
      <Panel title="応答曲面には再学習が必要です" subtitle="曲面はモデルに実在する点を予測して描くため、読み込まれたモデルが必要です。">
        <p className="ml-hint">保存済みの評価サマリーだけでは予測できません。再学習すると曲面を作れます。</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void train()}
          disabled={training.active || project.rows.length < 12}
          data-testid="vis-landscape-retrain"
        >
          {training.active ? '学習中…' : '再学習して曲面を作る'}
        </button>
      </Panel>
    );
  }
  if (numericFeatures.length < 2) {
    return <EmptyHint title="数値変数が 2 つ必要です">プロジェクトの X に数値変数を 2 つ以上用意してください。</EmptyHint>;
  }

  const unit = project.target.unit;
  const outsideRatio = surface
    ? surface.extrapolated.flat().filter(Boolean).length / (surface.xValues.length * surface.yValues.length)
    : 0;
  const hullRatio = surface
    ? surface.inHull.flat().filter((value) => !value).length / (surface.xValues.length * surface.yValues.length)
    : 0;
  const sparseCells = surface ? surface.support.flat().filter((count) => count === 0).length : 0;

  return (
    <>
      <Glossary
        items={[
          { term: '応答曲面', body: '2 つの変数を動かしたときの予測値を格子状に並べたもの。1 セル = 1 つの実際の予測。' },
          { term: '外挿', body: '観測した最小〜最大の外側。学習データの根拠がないため、赤枠で警告します。' },
          { term: '凸包外', body: '2 変数の観測点が作る範囲の外側。値はあっても近くに実測がありません（斜線）。' },
          { term: '固定値', body: '曲面に使わない残りの変数。中央値（数値）／最頻値（カテゴリ）を既定にし、ここで変えられます。' },
        ]}
      />

      <Panel
        title="コスト地形"
        subtitle={`${run.operational?.label ?? 'チャンピオン'} の予測を ${gridSize}×${gridSize} の格子で描きます。残りの変数は下の固定値。`}
        actions={
          <>
            <label className="ml-inline">
              横軸
              <select
                value={axes.x ?? ''}
                onChange={(event) => setXId(event.target.value)}
                data-testid="vis-surface-x"
                aria-label="横軸の変数"
              >
                {numericFeatures.map((spec) => (
                  <option key={spec.id} value={spec.id} disabled={spec.id === axes.y}>
                    {spec.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="ml-inline">
              縦軸
              <select
                value={axes.y ?? ''}
                onChange={(event) => setYId(event.target.value)}
                data-testid="vis-surface-y"
                aria-label="縦軸の変数"
              >
                {numericFeatures.map((spec) => (
                  <option key={spec.id} value={spec.id} disabled={spec.id === axes.x}>
                    {spec.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="seg" role="group" aria-label="格子の細かさ">
              {GRID_OPTIONS.map((size) => (
                <button
                  key={size}
                  type="button"
                  aria-pressed={gridSize === size}
                  onClick={() => setGridSize(size)}
                  data-testid={`vis-surface-grid-${size}`}
                >
                  {size}×{size}
                </button>
              ))}
            </div>
          </>
        }
        testId="vis-landscape"
      >
        {!surface ? (
          <EmptyHint title="曲面を作れません">選択した 2 変数の holdout 行が不足しています。</EmptyHint>
        ) : (
          <>
            <div className="viz-chip-row">
              <Badge tone="soft">
                観測範囲 {surface.xName} {fmt(surface.observed.xMin, 1)}–{fmt(surface.observed.xMax, 1)} · {surface.yName}{' '}
                {fmt(surface.observed.yMin, 1)}–{fmt(surface.observed.yMax, 1)}
              </Badge>
              <Badge tone={outsideRatio > 0 ? 'danger' : 'soft'}>外挿 {Math.round(outsideRatio * 100)}%</Badge>
              <Badge tone={hullRatio > 0.2 ? 'warn' : 'soft'}>凸包外 {Math.round(hullRatio * 100)}%</Badge>
              <Badge tone={sparseCells > 0 ? 'warn' : 'soft'}>
                実測ゼロのセル {sparseCells} / {surface.xValues.length * surface.yValues.length}
              </Badge>
              <label className="ml-inline">
                <input
                  type="checkbox"
                  checked={specRange}
                  onChange={(event) => setSpecRange(event.target.checked)}
                  data-testid="vis-surface-spec-range"
                />
                仕様範囲まで広げる
              </label>
            </div>

            {outsideRatio > 0 ? (
              <p className="viz-note warn">
                格子の {Math.round(outsideRatio * 100)}% が観測範囲の外側です。モデルはその領域を学習していないため、予測は外挿になります。
                データを追加するか「仕様範囲まで広げる」を切って観測範囲だけを見てください。
              </p>
            ) : null}
            {hullRatio > 0.15 ? (
              <p className="viz-note">
                斜線のセルは 2 変数の凸包の外側（近くに実測がない組み合わせ）です。値は出ていますが根拠が薄い領域です。
              </p>
            ) : null}

            <div className="viz-landscape-grid">
              <ChartFrame title={`2D ヒートマップ（${unit || project.target.name}）`} testId="vis-heatmap">
                <HeatmapChart surface={surface} format={(value) => fmt(value, 0)} testId="vis-heatmap-svg" />
              </ChartFrame>
              <ChartFrame title={`3D 応答曲面（${unit || project.target.name}）`} testId="vis-surface3d">
                <Surface3DChart surface={surface} format={(value) => fmt(value, 0)} testId="vis-surface3d-svg" />
              </ChartFrame>
            </div>

            <div className="viz-legend-row">
              <span className="viz-key">
                <i className="viz-key-heat" aria-hidden="true" /> 予測値（{formatMetric(surface.zMin, 0)} – {formatMetric(surface.zMax, 0)}）
              </span>
              <span className="viz-key">
                <i className="viz-key-hatch" aria-hidden="true" /> 凸包外（未観測）
              </span>
              <span className="viz-key">
                <i className="viz-key-outside" aria-hidden="true" /> 観測範囲外（外挿）
              </span>
            </div>
          </>
        )}
      </Panel>

      {otherFeatures.length > 0 ? (
        <Panel
          title="固定する変数"
          subtitle="曲面に使わない変数の値を決めます。既定は holdout の中央値（数値）と最頻値（カテゴリ）。"
          testId="vis-landscape-fixed"
        >
          <div className="viz-fixed-grid">
            {otherFeatures.map((spec) => (
              <label key={spec.id} className="viz-fixed-field">
                <span>
                  {spec.name}
                  {spec.unit ? ` (${spec.unit})` : ''}
                </span>
                {spec.type === 'numeric' ? (
                  <>
                    <input
                      type="number"
                      value={overrides[spec.id] !== undefined ? String(overrides[spec.id]) : String(fixed[spec.id] ?? '')}
                      step="any"
                      min={spec.min}
                      max={spec.max}
                      onChange={(event) =>
                        setOverrides((current) => ({ ...current, [spec.id]: event.target.value }))
                      }
                      data-testid={`vis-fixed-${spec.id}`}
                    />
                    <input
                      type="range"
                      aria-label={`${spec.name} のスライダー`}
                      min={spec.min ?? 0}
                      max={spec.max ?? 100}
                      step="any"
                      value={Number(fixed[spec.id] ?? 0)}
                      onChange={(event) =>
                        setOverrides((current) => ({ ...current, [spec.id]: event.target.value }))
                      }
                      data-testid={`vis-fixed-range-${spec.id}`}
                    />
                    <em className="ml-range-hint">
                      仕様 {formatMetric(spec.min ?? null, 2)}–{formatMetric(spec.max ?? null, 2)}
                    </em>
                  </>
                ) : (
                  <select
                    value={String(fixed[spec.id] ?? '')}
                    onChange={(event) => setOverrides((current) => ({ ...current, [spec.id]: event.target.value }))}
                    data-testid={`vis-fixed-${spec.id}`}
                  >
                    {spec.categories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            ))}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setOverrides({})}
              data-testid="vis-fixed-reset"
            >
              既定値に戻す
            </button>
          </div>
          <p className="ml-hint">
            <HelpTip term="固定値と曲面の関係">
              曲面の各セルは「横軸・縦軸の値をこのセルに、残りをここで固定した値に」置いた 1 つの仕様です。固定値を変えると曲面全体が動きます。
            </HelpTip>
          </p>
        </Panel>
      ) : null}
    </>
  );
}
