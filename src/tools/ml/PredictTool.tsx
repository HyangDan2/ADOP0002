import { useMemo, useState } from 'react';
import { useMl, type PredictionResult } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { Panel, formatMetric } from './shared';
import { defaultCategorical, defaultNumeric } from '../../engine/ml/schema';
import { ALGORITHM_META } from '../../engine/ml/types';
import { formatClockTime } from '../../lib/format';

export function PredictTool() {
  const { project, run, canPredict, predict, training, train } = useMl();
  const [values, setValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<PredictionResult | null>(null);
  const [history, setHistory] = useState<Array<{ id: string; at: string; label: string; value: number; lower: number; upper: number }>>([]);
  const [error, setError] = useState<string | null>(null);

  const defaults = useMemo(() => {
    const next: Record<string, string> = {};
    if (!project) return next;
    for (const spec of project.features) {
      next[spec.id] = spec.type === 'numeric' ? String(defaultNumeric(spec)) : defaultCategorical(spec);
    }
    return next;
  }, [project]);

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const effective = { ...defaults, ...values };
  const champion = run?.championId ? run.results.find((entry) => entry.id === run.championId) ?? null : null;
  const unit = project.target.unit;

  const submit = () => {
    setError(null);
    const input: Record<string, string | number> = {};
    for (const spec of project.features) {
      const raw = effective[spec.id];
      if (spec.type === 'numeric') {
        const numeric = Number(String(raw).replace(/[,\s]/g, ''));
        if (!Number.isFinite(numeric)) {
          setError(`${spec.name}: 数値を入力してください。`);
          return;
        }
        if (numeric < (spec.min ?? -Infinity) || numeric > (spec.max ?? Infinity)) {
          setError(`${spec.name}: ${formatMetric(spec.min ?? 0, 2)} – ${formatMetric(spec.max ?? 0, 2)} の範囲で入力してください。`);
          return;
        }
        input[spec.id] = numeric;
      } else {
        if (!spec.categories.includes(String(raw))) {
          setError(`${spec.name}: 許容された水準を選んでください。`);
          return;
        }
        input[spec.id] = String(raw);
      }
    }
    const predicted = predict(input);
    if (!predicted) {
      setError('このセッションに学習済みモデルがありません。学習を実行してください。');
      return;
    }
    setResult(predicted);
    setHistory((current) =>
      [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          at: new Date().toISOString(),
          label: project.features
            .map((spec) => `${spec.name}=${input[spec.id]}`)
            .join(' · '),
          value: predicted.value,
          lower: predicted.lower,
          upper: predicted.upper,
        },
        ...current,
      ].slice(0, 8),
    );
  };

  return (
    <div className="tool-body ml-predict">
      <Panel
        title="新しい仕様から予測する"
        subtitle={`${project.features.length} 変数の X を入力すると、運用チャンピオンが ${project.target.name} を推定します。`}
        actions={
          champion ? (
            <Badge tone="accent">
              チャンピオン {champion.label}
            </Badge>
          ) : (
            <Badge tone="warn">未学習</Badge>
          )
        }
        testId="predict-form"
      >
        {!canPredict ? (
          <div className="ml-predict-locked" data-testid="predict-locked">
            <p>
              このセッションには学習済みモデルがありません（保存済みの評価サマリーのみ）。予測には再学習が必要です。
              {project.rows.length >= 12 ? ' 学習は約 1 秒で完了します。' : ' 先に実測データを 12 行以上用意してください。'}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              disabled={training.active || project.rows.length < 12}
              onClick={() => void train()}
              data-testid="train-from-predict"
            >
              {training.active ? '学習中…' : '学習してチャンピオンを作る'}
            </button>
          </div>
        ) : null}

        <div className="ml-infer-grid">
          {project.features.map((spec) => (
            <label key={spec.id}>
              <span>
                {spec.name}
                {spec.unit ? ` (${spec.unit})` : ''}
              </span>
              {spec.type === 'numeric' ? (
                <input
                  type="number"
                  value={effective[spec.id] ?? ''}
                  min={spec.min}
                  max={spec.max}
                  step="any"
                  onChange={(event) => setValues((current) => ({ ...current, [spec.id]: event.target.value }))}
                  data-testid={`predict-${spec.id}`}
                />
              ) : (
                <select
                  value={effective[spec.id] ?? ''}
                  onChange={(event) => setValues((current) => ({ ...current, [spec.id]: event.target.value }))}
                  data-testid={`predict-${spec.id}`}
                >
                  {spec.categories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              )}
              {spec.type === 'numeric' ? (
                <em className="ml-range-hint">
                  {formatMetric(spec.min ?? 0, 2)} – {formatMetric(spec.max ?? 0, 2)}
                </em>
              ) : null}
            </label>
          ))}
        </div>

        <div className="ml-form-actions">
          <button type="button" className="btn btn-ghost" onClick={() => setValues({})}>
            既定値に戻す
          </button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={!canPredict} data-testid="predict-submit">
            {project.target.name} を予測
          </button>
        </div>
        {error ? <p className="ml-warning-line error">{error}</p> : null}
      </Panel>

      {result ? (
        <Panel title="予測結果" testId="predict-result">
          <div className="ml-prediction">
            <div className="ml-prediction-main">
              <span className="ml-eyebrow">推定 {project.target.name}</span>
              <strong data-testid="predicted-value">
                {formatMetric(result.value, 1)}
                {unit ? <em> {unit}</em> : null}
              </strong>
              <span className="ml-interval" data-testid="predicted-interval">
                95% 予測区間 {formatMetric(result.lower, 1)} – {formatMetric(result.upper, 1)} {unit}
              </span>
            </div>
            <dl className="ml-prediction-meta">
              <div>
                <dt>モデル</dt>
                <dd>{result.label}</dd>
              </div>
              <div>
                <dt>系統</dt>
                <dd>{ALGORITHM_META[result.algorithmId].family}</dd>
              </div>
              <div>
                <dt>学習行数</dt>
                <dd>{result.rows}</dd>
              </div>
              <div>
                <dt>残差 σ</dt>
                <dd>{formatMetric(result.residualSd)}</dd>
              </div>
            </dl>
          </div>
          {result.contributions.length > 0 ? (
            <div className="ml-contributions">
              <h3>係数寄与（標準化済み特徴 × 係数）</h3>
              <ul>
                {result.contributions.map((entry) => (
                  <li key={entry.label}>
                    <span>{entry.label}</span>
                    <span className={`num ${entry.impact >= 0 ? 'positive' : 'negative'}`}>
                      {entry.impact >= 0 ? '+' : '−'}
                      {formatMetric(Math.abs(entry.impact), 1)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Panel>
      ) : null}

      {history.length > 0 ? (
        <Panel
          title="このセッションの予測履歴"
          subtitle="最新 8 件 · 入力と結果は書き換えず、新しい予測として追加されます"
          actions={
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setHistory([])} data-testid="clear-predictions">
              すべて消去
            </button>
          }
        >
          <ul className="ml-prediction-history">
            {history.map((entry) => (
              <li key={entry.id} data-testid={`prediction-entry-${entry.id}`}>
                <span className="ml-history-time">{formatClockTime(entry.at)}</span>
                <span className="ml-history-label">{entry.label}</span>
                <b>
                  {formatMetric(entry.value, 1)} {unit}
                </b>
                <span className="ml-sub">
                  ({formatMetric(entry.lower, 0)} – {formatMetric(entry.upper, 0)})
                </span>
                <button
                  type="button"
                  className="icon-btn tiny danger"
                  aria-label="この予測履歴を削除"
                  onClick={() => setHistory((current) => current.filter((item) => item.id !== entry.id))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
