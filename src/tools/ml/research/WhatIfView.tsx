import { useEffect, useMemo, useState } from 'react';
import { useMl } from '../../../state/MlProvider';
import { Badge, EmptyHint } from '../../../components/ui';
import { Panel, formatMetric, formatSigned } from '../shared';
import { defaultCategorical, defaultNumeric } from '../../../engine/ml/schema';
import { holdoutRows, quantile } from '../../../engine/ml/viz';
import type { FeatureSpec } from '../../../engine/ml/types';
import { loadBaselines, newBaselineId, saveBaselines, type WhatIfBaseline } from '../../../lib/vizBaselines';
import { ChartFrame, Glossary, HBarChart, HelpTip, colorForAlgorithm, fmt } from './vizKit';

function specDefaults(spec: FeatureSpec): string | number {
  return spec.type === 'numeric' ? defaultNumeric(spec) : defaultCategorical(spec);
}

function modeOf(values: string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

function coerce(spec: FeatureSpec, raw: string | number | undefined): number | string {
  if (spec.type === 'categorical') return String(raw ?? spec.categories[0] ?? '');
  const numeric = Number(String(raw ?? '').replace(/[,\s]/g, ''));
  if (!Number.isFinite(numeric)) return spec.min ?? 0;
  const min = spec.min ?? -Infinity;
  const max = spec.max ?? Infinity;
  return Math.min(max, Math.max(min, numeric));
}

/**
 * VIS-06 What-if Simulator.
 *
 * The form is generated from the project schema, the prediction is the champion
 * model itself, and the comparison against the saved baseline (money and %) is
 * shown next to every algorithm still fitted in this session.
 */
export function WhatIfView() {
  const { project, run, predict, predictAll, canPredict, notify, train, training } = useMl();
  const [values, setValues] = useState<Record<string, string | number>>({});
  const [baselines, setBaselines] = useState<WhatIfBaseline[]>([]);
  const [baselineId, setBaselineId] = useState<string | null>(null);
  const [label, setLabel] = useState('');

  useEffect(() => {
    if (!project) return;
    const source = run ? holdoutRows(project, run) : project.rows;
    const next: Record<string, string | number> = {};
    for (const spec of project.features) {
      if (spec.type === 'categorical') {
        const levels = source.map((row) => String(row.values[spec.id] ?? '')).filter(Boolean);
        next[spec.id] = modeOf(levels) || spec.categories[0] || '';
      } else {
        const numbers = source.map((row) => Number(row.values[spec.id])).filter((value) => Number.isFinite(value));
        next[spec.id] = numbers.length > 0 ? quantile(numbers, 0.5) : specDefaults(spec);
      }
    }
    setValues(next);
    setBaselines(loadBaselines(project.id));
    setBaselineId(null);
    setLabel('');
  }, [project, run]);

  const effective = useMemo(() => {
    if (!project) return {};
    const next: Record<string, string | number> = {};
    for (const spec of project.features) next[spec.id] = coerce(spec, values[spec.id]);
    return next;
  }, [project, values]);

  /** The value as typed, so clamping does not eat a keystroke while typing. */
  const shown = (spec: FeatureSpec): string => {
    const raw = values[spec.id];
    // An empty field stays empty while the user retypes; only a missing entry
    // falls back to the coerced default.
    return raw !== undefined ? String(raw) : String(effective[spec.id] ?? '');
  };

  const prediction = useMemo(() => (canPredict ? predict(effective) : null), [canPredict, predict, effective]);
  const allPredictions = useMemo(() => (canPredict ? predictAll(effective) : []), [canPredict, predictAll, effective]);

  const baseline = baselines.find((entry) => entry.id === baselineId) ?? null;
  const baselinePrediction = useMemo(() => {
    if (!baseline || !canPredict) return null;
    return predict(baseline.values);
  }, [baseline, canPredict, predict]);

  const delta = prediction && baselinePrediction ? prediction.value - baselinePrediction.value : null;
  const deltaPercent =
    prediction && baselinePrediction && baselinePrediction.value !== 0
      ? ((prediction.value - baselinePrediction.value) / Math.abs(baselinePrediction.value)) * 100
      : null;

  const baselineAll = useMemo(() => {
    if (!baseline || !canPredict) return [];
    return predictAll(baseline.values);
  }, [baseline, canPredict, predictAll]);

  const comparison = useMemo(() => {
    const map = new Map(baselineAll.map((entry) => [entry.algorithmId, entry.value]));
    return allPredictions.map((entry) => {
      const base = map.get(entry.algorithmId) ?? null;
      return {
        ...entry,
        baselineValue: base,
        delta: base !== null ? entry.value - base : null,
        deltaPercent: base !== null && base !== 0 ? ((entry.value - base) / Math.abs(base)) * 100 : null,
      };
    });
  }, [allPredictions, baselineAll]);

  if (!project) return null;
  if (!run) {
    return <EmptyHint title="モデルがまだありません">データを用意して学習すると、仕様を動かしながら原価を試算できます。</EmptyHint>;
  }

  const unit = project.target.unit;
  const setValue = (spec: FeatureSpec, raw: string) => {
    setValues((current) => ({ ...current, [spec.id]: spec.type === 'numeric' ? raw : raw }));
  };

  const saveBaseline = () => {
    const spec: WhatIfBaseline = {
      id: newBaselineId(),
      label: label.trim() || `基準 ${baselines.length + 1} · ${new Date().toLocaleTimeString('ja-JP')}`,
      values: { ...effective },
      predicted: prediction?.value ?? null,
      at: new Date().toISOString(),
    };
    const next = saveBaselines(project.id, [spec, ...baselines]);
    setBaselines(next);
    setBaselineId(spec.id);
    setLabel('');
    notify(`基準仕様「${spec.label}」を保存しました。`);
  };

  const removeBaseline = (id: string) => {
    const next = saveBaselines(
      project.id,
      baselines.filter((entry) => entry.id !== id),
    );
    setBaselines(next);
    if (baselineId === id) setBaselineId(null);
  };

  return (
    <>
      <Glossary
        items={[
          { term: 'What-if', body: '仕様を動かすと、その場で原価の予測が変わります。入力はプロジェクトの X 定義から自動生成されます。' },
          { term: '基準仕様', body: '比較の基準になる仕様。保存・復元でき、全アルゴリズムの予測差もこの基準で計算します。' },
          { term: '予測区間', body: '残差 σ から作る 95% 目安（±1.96σ）。モデルの当たり外れの幅を示します。' },
        ]}
      />

      <div className="ml-whatif">
        <Panel
          title="仕様を動かす"
          subtitle={`${project.features.length} 変数 · ${run.operational?.label ?? 'チャンピオン'} がその場で推定します。`}
          actions={
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setValues({})} data-testid="whatif-reset">
              既定値に戻す
            </button>
          }
          testId="vis-whatif-form"
        >
          <div className="viz-whatif-grid">
            {project.features.map((spec) => (
              <label key={spec.id} className="viz-whatif-field">
                <span>
                  {spec.name}
                  {spec.unit ? ` (${spec.unit})` : ''}
                </span>
                {spec.type === 'numeric' ? (
                  <>
                    <input
                      type="range"
                      min={spec.min ?? 0}
                      max={spec.max ?? 100}
                      step="any"
                      value={Number(effective[spec.id] ?? 0)}
                      onChange={(event) => setValue(spec, event.target.value)}
                      data-testid={`whatif-range-${spec.id}`}
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      value={shown(spec)}
                      onChange={(event) => setValue(spec, event.target.value)}
                      data-testid={`whatif-${spec.id}`}
                    />
                    <em className="ml-range-hint">
                      {formatMetric(spec.min ?? null, 2)} – {formatMetric(spec.max ?? null, 2)}
                    </em>
                  </>
                ) : (
                  <select
                    value={String(effective[spec.id] ?? '')}
                    onChange={(event) => setValue(spec, event.target.value)}
                    data-testid={`whatif-${spec.id}`}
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
          </div>
        </Panel>

        <Panel title="予測" subtitle="入力の変更は即時に反映されます。" testId="vis-whatif-result">
          <div className="viz-whatif-result">
            <div className="viz-whatif-main">
              <span className="ml-eyebrow">推定 {project.target.name}</span>
              <strong data-testid="whatif-value">
                {prediction ? formatMetric(prediction.value, 1) : '—'}
                {unit ? <em> {unit}</em> : null}
              </strong>
              {prediction ? (
                <span className="ml-interval" data-testid="whatif-interval">
                  95% 予測区間 {formatMetric(prediction.lower, 1)} – {formatMetric(prediction.upper, 1)} {unit}
                </span>
              ) : (
                <>
                  <span className="ml-interval">
                    このセッションに学習済みモデルがありません（保存済みサマリーのみ）。再学習すると試算できます。
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void train()}
                    disabled={training.active || project.rows.length < 12}
                    data-testid="whatif-retrain"
                  >
                    {training.active ? '学習中…' : '再学習して試算する'}
                  </button>
                </>
              )}
            </div>
            <div className="viz-whatif-delta" data-testid="whatif-delta">
              <span className="ml-eyebrow">
                基準との差 <HelpTip term="基準仕様">比較の基準として保存した仕様。下で選ぶと全アルゴリズムの差が再計算されます。</HelpTip>
              </span>
              {baseline && baselinePrediction ? (
                <>
                  <b className={(delta ?? 0) > 0 ? 'up' : (delta ?? 0) < 0 ? 'down' : ''}>
                    {delta === null ? '—' : `${formatSigned(delta, 1)} ${unit}`}
                  </b>
                  <span className={(deltaPercent ?? 0) > 0 ? 'up' : (deltaPercent ?? 0) < 0 ? 'down' : ''}>
                    {deltaPercent === null ? '' : `${formatSigned(deltaPercent, 2)}%`}
                  </span>
                  <span className="ml-sub">
                    {baseline.label} · {formatMetric(baselinePrediction.value, 1)} {unit}
                  </span>
                </>
              ) : (
                <span className="ml-sub">基準仕様を保存すると、金額と % の差が出ます。</span>
              )}
            </div>
          </div>
        </Panel>

        <Panel
          title="基準仕様"
          subtitle="比較の基準を保存・復元します（このブラウザに保存）。"
          testId="vis-whatif-baseline"
        >
          <div className="ml-snapshot-take">
            <input
              type="text"
              value={label}
              placeholder="例: 標準仕様 (SUS304 / Precision / 85cm³)"
              onChange={(event) => setLabel(event.target.value)}
              data-testid="whatif-baseline-label"
              aria-label="基準仕様の名前"
            />
            <button type="button" className="btn btn-primary" onClick={saveBaseline} data-testid="whatif-baseline-save">
              現在の仕様を基準に保存
            </button>
          </div>
          {baselines.length === 0 ? (
            <p className="ml-hint">保存された基準はまだありません。</p>
          ) : (
            <ul className="ml-snapshot-list">
              {baselines.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <b>{entry.label}</b>
                    <span className="ml-sub">
                      {formatMetric(entry.predicted, 1)} {unit} · {new Date(entry.at).toLocaleString('ja-JP')}
                    </span>
                  </div>
                  <div className="ml-snapshot-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        const next: Record<string, string | number> = {};
                        for (const spec of project.features) next[spec.id] = coerce(spec, entry.values[spec.id]);
                        setValues(next);
                        setBaselineId(entry.id);
                      }}
                      data-testid={`whatif-baseline-restore-${entry.id}`}
                    >
                      仕様を復元
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-pressed={baselineId === entry.id}
                      onClick={() => setBaselineId(baselineId === entry.id ? null : entry.id)}
                      data-testid={`whatif-baseline-compare-${entry.id}`}
                    >
                      {baselineId === entry.id ? '比較中' : '比較に使う'}
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => removeBaseline(entry.id)}>
                      削除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        title="全アルゴリズムの予測比較"
        subtitle={
          baseline
            ? `基準「${baseline.label}」との差。このセッションで学習したモデルのみ表示します。`
            : 'このセッションで学習した全モデルの予測値。基準を選ぶと差も表示します。'
        }
        actions={<Badge tone="soft">{allPredictions.length} モデル</Badge>}
        testId="vis-whatif-compare"
      >
        {allPredictions.length === 0 ? (
          <EmptyHint title="比較できるモデルがありません">再学習すると、すべてのアルゴリズムで同じ仕様を予測します。</EmptyHint>
        ) : (
          <>
            <ChartFrame title={`${project.target.name} の予測（アルゴリズム別）`} testId="vis-whatif-chart">
              <HBarChart
                bars={allPredictions.map((entry) => ({
                  id: entry.algorithmId,
                  label: entry.label,
                  value: entry.value,
                  color: colorForAlgorithm(entry.algorithmId),
                  emphasis: entry.isChampion ? 'champion' : null,
                  note: entry.isChampion ? '運用中' : undefined,
                }))}
                valueLabel={`予測 ${project.target.name}${unit ? ` (${unit})` : ''}`}
                format={(value) => fmt(value, 0)}
                baseline={baselinePrediction?.value ?? null}
                baselineLabel="基準"
                testId="vis-whatif-bars"
                labelWidth={190}
              />
            </ChartFrame>
            <div className="ml-table-scroll">
              <table className="ml-table">
                <thead>
                  <tr>
                    <th>アルゴリズム</th>
                    <th className="num">予測</th>
                    {baseline ? <th className="num">基準</th> : null}
                    {baseline ? <th className="num">差</th> : null}
                    {baseline ? <th className="num">差 %</th> : null}
                    <th className="num">残差 σ</th>
                    <th>運用</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.map((entry) => (
                    <tr key={entry.algorithmId} data-testid={`whatif-row-${entry.algorithmId}`}>
                      <td>
                        <b>{entry.label}</b>
                      </td>
                      <td className="num">{formatMetric(entry.value)}</td>
                      {baseline ? <td className="num">{formatMetric(entry.baselineValue)}</td> : null}
                      {baseline ? <td className="num">{formatSigned(entry.delta, 1)}</td> : null}
                      {baseline ? (
                        <td className={`num ${(entry.deltaPercent ?? 0) > 0 ? 'good' : ''}`}>
                          {entry.deltaPercent === null ? '—' : `${formatSigned(entry.deltaPercent, 2)}%`}
                        </td>
                      ) : null}
                      <td className="num">{formatMetric(entry.residualSd)}</td>
                      <td>{entry.isChampion ? <Badge tone="accent">運用中</Badge> : <span className="ml-sub">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="ml-hint">
              モデルごとに予測が割れる幅は、その仕様が学習データのどこに位置するかの目安になります。差が大きい仕様は、実測を足して確かめる価値があります。
            </p>
          </>
        )}
      </Panel>
    </>
  );
}
