import { useMemo, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { Panel, formatMetric } from './shared';
import { ProjectCreateForm } from './ProjectCreateForm';
import { sampleRowDefaults } from '../../engine/ml/sample';
import { defaultCategorical, defaultNumeric } from '../../engine/ml/schema';
import { formatTimestamp } from '../../lib/format';

const COUNT_OPTIONS = [50, 100, 200, 500];

export function DataTool() {
  const {
    project,
    projects,
    run,
    training,
    createSampleProject,
    createProject,
    selectProject,
    deleteProject,
    renameProject,
    generateRows,
    addManualRow,
    importCsv,
    clearRows,
  } = useMl();
  const [count, setCount] = useState(200);
  const [customCount, setCustomCount] = useState('250');
  const [creating, setCreating] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [manual, setManual] = useState<Record<string, string>>({});
  const [manualY, setManualY] = useState('');
  const [manualErrors, setManualErrors] = useState<string[]>([]);
  const [csvText, setCsvText] = useState('');
  const [csvResult, setCsvResult] = useState<{ added: number; errors: string[] } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const initialManual = useMemo(() => {
    if (!project) return {} as Record<string, string>;
    const defaults = sampleRowDefaults(project);
    const values: Record<string, string> = {};
    for (const spec of project.features) {
      values[spec.id] = String(defaults[spec.id] ?? (spec.type === 'numeric' ? defaultNumeric(spec) : defaultCategorical(spec)));
    }
    return values;
  }, [project]);

  const effectiveManual = { ...initialManual, ...manual };

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const bySource = project.rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.source] = (acc[row.source] ?? 0) + 1;
    return acc;
  }, {});

  const parsedCount = count === -1 ? Math.max(1, Math.floor(Number(customCount) || 0)) : count;

  const submitManual = async () => {
    const values: Record<string, string | number> = {};
    for (const spec of project.features) values[spec.id] = effectiveManual[spec.id] ?? '';
    const y = Number(String(manualY).replace(/[,\s]/g, ''));
    const result = await addManualRow(values, y);
    setManualErrors(result.errors);
    if (result.ok) {
      setManual({});
      setManualY('');
    }
  };

  return (
    <div className="tool-body ml-data">
      <Panel
        title="モデリング・プロジェクト"
        subtitle="X の数・型・範囲と、Y の名前を宣言します。"
        actions={
          <div className="ml-project-actions">
            <select
              value={project.id}
              onChange={(event) => void selectProject(event.target.value)}
              aria-label="プロジェクトを切り替え"
              data-testid="project-select"
            >
              {projects.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}（{entry.rows} 行）
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={() => setCreating((open) => !open)} data-testid="toggle-create">
              {creating ? '作成フォームを閉じる' : '新規プロジェクト'}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void createSampleProject()} data-testid="sample-project">
              サンプルを追加
            </button>
          </div>
        }
        testId="project-panel"
      >
        <div className="ml-project-head">
          <label className="ml-name-field">
            <span>プロジェクト名</span>
            <input
              value={nameDraft ?? project.name}
              onChange={(event) => setNameDraft(event.target.value)}
              onBlur={() => {
                if (nameDraft !== null && nameDraft.trim() && nameDraft !== project.name) void renameProject(nameDraft);
                setNameDraft(null);
              }}
              data-testid="project-rename"
            />
          </label>
          <div className="ml-badges">
            <Badge tone="soft">{project.rows.length} 行</Badge>
            <Badge tone="soft">X {project.features.length} 変数</Badge>
            <Badge tone="soft">Y {project.target.name}{project.target.unit ? ` (${project.target.unit})` : ''}</Badge>
            <Badge>{project.domain === 'parts-cost' ? '部品原価サンプル' : 'カスタム'}</Badge>
          </div>
        </div>
        <p className="ml-description">{project.description}</p>

        <div className="ml-schema-table">
          <div className="ml-schema-head">
            <span>変数</span>
            <span>型</span>
            <span>単位</span>
            <span>許容値</span>
          </div>
          {project.features.map((feature) => (
            <div key={feature.id} className="ml-schema-row" data-testid={`schema-${feature.id}`}>
              <b>{feature.name}</b>
              <span>{feature.type}</span>
              <span>{feature.unit || '—'}</span>
              <span>
                {feature.type === 'numeric'
                  ? `${formatMetric(feature.min ?? 0, 2)} – ${formatMetric(feature.max ?? 0, 2)}`
                  : feature.categories.join(' / ')}
              </span>
            </div>
          ))}
        </div>

        <div className="ml-project-footer">
          <span>
            データ内訳: {Object.entries(bySource).map(([source, value]) => `${source} ${value}`).join(' · ') || 'なし'}
          </span>
          {confirmClear ? (
            <span className="ml-danger-actions">
              <button type="button" className="btn btn-sm btn-danger" onClick={() => { setConfirmClear(false); void clearRows(); }}>
                実測データを全削除
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmClear(false)}>
                やめる
              </button>
            </span>
          ) : (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmClear(true)} disabled={project.rows.length === 0}>
              実測データを削除
            </button>
          )}
          <span className="ml-project-id">id: {project.id}</span>
        </div>

        {creating ? (
          <ProjectCreateForm
            onCancel={() => setCreating(false)}
            onCreate={async (input) => {
              const result = await createProject(input);
              if (result.ok) setCreating(false);
              return result;
            }}
          />
        ) : null}
      </Panel>

      <Panel
        title="実測データの生成と追加"
        subtitle="真のプロセス（線形 + 非線形 + 交互作用 + ノイズ）から新しい実測値を生成し、データセットに追記します。"
        testId="generator-panel"
      >
        {project.domain === 'parts-cost' ? (
          <>
            <div className="ml-generator-row">
              <span className="ml-label">生成行数</span>
              <div className="seg" role="group" aria-label="生成行数">
                {COUNT_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={count === option}
                    onClick={() => setCount(option)}
                    data-testid={`count-${option}`}
                  >
                    {option}
                  </button>
                ))}
                <button type="button" aria-pressed={count === -1} onClick={() => setCount(-1)}>
                  カスタム
                </button>
              </div>
              {count === -1 ? (
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={customCount}
                  onChange={(event) => setCustomCount(event.target.value)}
                  className="ml-count-input"
                  aria-label="カスタム行数"
                />
              ) : null}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void generateRows(parsedCount)}
                data-testid="generate-rows"
              >
                {project.rows.length === 0 ? '生成してデータを作成' : '新規実測データ追加'}
              </button>
            </div>
            <p className="ml-hint">
              現在 {project.rows.length} 行。初回生成はデータ作成、2 回目以降は「新規実測データ追加」として
              追記され、自動で再学習（データ追記 → 全モデル再学習 → 統一 holdout で評価 → チャンピオン比較）が走ります。
            </p>
            {training.active ? (
              <p className="ml-hint active">
                再学習中: {training.done} / {training.total} アルゴリズム
              </p>
            ) : null}
          </>
        ) : (
          <p className="ml-hint">
            サンプル生成は部品原価プロジェクト専用です。カスタムプロジェクトには CSV インポートまたは手入力で実測値を追加してください。
          </p>
        )}
      </Panel>

      <div className="ml-data-grid">
        <Panel title="手入力で 1 行追加" subtitle="型・範囲に合わない値は保存されません。">
          <div className="ml-manual-form">
            {project.features.map((feature) => (
              <label key={feature.id}>
                <span>
                  {feature.name}
                  {feature.unit ? ` (${feature.unit})` : ''}
                </span>
                {feature.type === 'numeric' ? (
                  <input
                    type="number"
                    value={effectiveManual[feature.id] ?? ''}
                    onChange={(event) => setManual((current) => ({ ...current, [feature.id]: event.target.value }))}
                    data-testid={`manual-${feature.id}`}
                  />
                ) : (
                  <select
                    value={effectiveManual[feature.id] ?? ''}
                    onChange={(event) => setManual((current) => ({ ...current, [feature.id]: event.target.value }))}
                    data-testid={`manual-${feature.id}`}
                  >
                    {feature.categories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            ))}
            <label>
              <span>
                {project.target.name}
                {project.target.unit ? ` (${project.target.unit})` : ''}
              </span>
              <input
                type="number"
                value={manualY}
                onChange={(event) => setManualY(event.target.value)}
                placeholder="実測値"
                data-testid="manual-y"
              />
            </label>
            <button type="button" className="btn btn-primary" onClick={() => void submitManual()} data-testid="add-manual-row">
              追加
            </button>
          </div>
          {manualErrors.length > 0 ? (
            <ul className="ml-warnings error">
              {manualErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          ) : null}
        </Panel>

        <Panel title="CSV インポート" subtitle="1 行目はヘッダー。列名は X の名前（または id）と Y の名前に合わせます。">
          <textarea
            value={csvText}
            onChange={(event) => setCsvText(event.target.value)}
            rows={7}
            placeholder={`${project.features.map((feature) => feature.name).join(',')},${project.target.name}`}
            data-testid="csv-input"
          />
          <div className="ml-form-actions">
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const result = await importCsv(csvText);
                setCsvResult(result);
                if (result.added > 0) setCsvText('');
              }}
              data-testid="import-csv"
            >
              CSV を取り込む
            </button>
          </div>
          {csvResult ? (
            <div className={csvResult.errors.length > 0 ? 'ml-warnings error' : 'ml-hint'}>
              {csvResult.added} 行を追加しました。
              {csvResult.errors.length > 0 ? (
                <ul>
                  {csvResult.errors.slice(0, 5).map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </Panel>
      </div>

      <Panel
        title="実測データ"
        subtitle={`${project.rows.length} 行 · 新しい順に表示`}
        actions={
          run?.operational ? (
            <Badge tone="soft">
              チャンピオン {run.operational.label} · RMSE {formatMetric(run.operational.test.rmse)}
            </Badge>
          ) : null
        }
        testId="dataset-table"
      >
        {project.rows.length === 0 ? (
          <div className="empty-hint">
            <strong>実測データがありません</strong>
            <p>上の生成ボタンで 200 行を作るか、CSV・手入力で追加してください。</p>
          </div>
        ) : (
          <div className="ml-table-scroll">
            <table className="ml-table">
              <thead>
                <tr>
                  <th>#</th>
                  {project.features.map((feature) => (
                    <th key={feature.id}>{feature.name}</th>
                  ))}
                  <th className="num">{project.target.name}</th>
                  <th>source</th>
                  <th className="num">batch</th>
                </tr>
              </thead>
              <tbody>
                {[...project.rows]
                  .slice(-20)
                  .reverse()
                  .map((row, index) => (
                    <tr key={row.id}>
                      <td className="num">{project.rows.length - index}</td>
                      {project.features.map((feature) => (
                        <td key={feature.id} className={feature.type === 'numeric' ? 'num' : ''}>
                          {row.values[feature.id]}
                        </td>
                      ))}
                      <td className="num">
                        <b>{formatMetric(row.y, 1)}</b>
                      </td>
                      <td>{row.source}</td>
                      <td className="num">{row.batch}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {projects.length > 1 ? (
        <Panel title="そのほかのプロジェクト" subtitle="切り替え・削除">
          <ul className="ml-project-list">
            {projects.map((entry) => (
              <li key={entry.id}>
                <span>
                  <b>{entry.name}</b> · {entry.rows} 行 · X {entry.features} · {formatTimestamp(entry.updatedAt)}
                </span>
                <span className="ml-project-actions">
                  <button type="button" className="btn btn-sm" onClick={() => void selectProject(entry.id)} disabled={entry.id === project.id}>
                    開く
                  </button>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => void deleteProject(entry.id)}>
                    削除
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
