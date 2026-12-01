import { useEffect, useMemo, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { ConfirmDialog, DetailDrawer, MasterDetail } from '../../components/MasterDetail';
import { Panel, formatMetric } from './shared';
import { sampleRowDefaults } from '../../engine/ml/sample';
import { defaultCategorical, coerceFeatureValue, defaultNumeric } from '../../engine/ml/schema';
import { datasetStats } from '../../engine/ml/revisions';
import { formatTimestamp } from '../../lib/format';
import { exportDatasetCsv, mlFileStem } from '../../lib/mlExport';
import { downloadText } from '../../lib/modelExport';
import type { DataRow, MlProject } from '../../engine/ml/types';

const COUNT_OPTIONS = [50, 100, 200, 500];
const PAGE_OPTIONS = [25, 50, 100];
const REVISION_LABEL: Record<string, string> = {
  generate: '生成',
  manual: '手入力',
  import: 'Import',
  update: '修正',
  delete: '削除',
  clear: '全削除',
  schema: 'スキーマ',
  restore: '復元',
};

type SortKey = 'index' | 'index-asc' | 'y-desc' | 'y-asc' | 'batch';

function initialValues(project: MlProject): Record<string, string> {
  const defaults = sampleRowDefaults(project);
  const values: Record<string, string> = {};
  for (const spec of project.features) {
    values[spec.id] =
      spec.type === 'numeric'
        ? String(defaults[spec.id] ?? defaultNumeric(spec))
        : String(defaults[spec.id] ?? defaultCategorical(spec));
  }
  return values;
}

/**
 * WO-02 Dataset CRUD — rows, CSV, revisions.
 *
 * The list is the master; a selected row is the detail; add / edit happens in a
 * detail drawer, deletion goes through a confirmation. Every write records a
 * dataset revision, and the retraining policy decides whether the champion is
 * re-fitted immediately or on request.
 */
export function DatasetTool() {
  const {
    project,
    run,
    training,
    retrainPolicy,
    datasetRevisions,
    generateRows,
    addManualRow,
    updateRow,
    deleteRows,
    importCsv,
    clearRows,
    notify,
  } = useMl();

  const [query, setQuery] = useState('');
  const [source, setSource] = useState<'all' | 'sample' | 'virtual' | 'manual' | 'csv'>('all');
  const [sort, setSort] = useState<SortKey>('index');
  const [pageSize, setPageSize] = useState(50);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ mode: 'add' } | { mode: 'edit'; id: string } | { mode: 'import' } | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [formY, setFormY] = useState('');
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [csvText, setCsvText] = useState('');
  const [csvResult, setCsvResult] = useState<{ added: number; errors: string[] } | null>(null);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmRowDelete, setConfirmRowDelete] = useState<string | null>(null);
  const [count, setCount] = useState(200);
  const [customCount, setCustomCount] = useState('250');
  const [showRevisions, setShowRevisions] = useState(true);

  useEffect(() => {
    setSelected(new Set());
    setFocusId(null);
    setPage(1);
  }, [project?.id]);

  const rows = project?.rows ?? [];
  const stats = project ? datasetStats(project) : null;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    let list = rows.filter((row) => {
      if (source !== 'all' && row.source !== source) return false;
      if (!needle) return true;
      if (String(row.y).toLowerCase().includes(needle)) return true;
      if (row.id.toLowerCase().includes(needle)) return true;
      return Object.values(row.values).some((value) => String(value).toLowerCase().includes(needle));
    });
    list = [...list];
    if (sort === 'index-asc') {
      /* keep stored order */
    } else if (sort === 'y-desc') list.sort((a, b) => b.y - a.y);
    else if (sort === 'y-asc') list.sort((a, b) => a.y - b.y);
    else if (sort === 'batch') list.sort((a, b) => b.batch - a.batch);
    else list.reverse();
    return list;
  }, [rows, query, source, sort]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const focused = focusId ? rows.find((row) => row.id === focusId) ?? null : null;

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const parsedCount = count === -1 ? Math.max(1, Math.floor(Number(customCount) || 0)) : count;

  const openAdd = () => {
    setForm(initialValues(project));
    setFormY('');
    setFormErrors([]);
    setDrawer({ mode: 'add' });
  };

  const openEdit = (row: DataRow) => {
    const values: Record<string, string> = {};
    for (const spec of project.features) values[spec.id] = String(row.values[spec.id] ?? '');
    setForm(values);
    setFormY(String(row.y));
    setFormErrors([]);
    setDrawer({ mode: 'edit', id: row.id });
  };

  const submitForm = async () => {
    const values: Record<string, string | number> = {};
    for (const spec of project.features) values[spec.id] = form[spec.id] ?? '';
    const y = Number(String(formY).replace(/[,\s]/g, ''));
    const result = drawer?.mode === 'edit' ? await updateRow(drawer.id, values, y) : await addManualRow(values, y);
    setFormErrors(result.errors);
    if (result.ok) setDrawer(null);
  };

  const downloadDataset = () => {
    downloadText(exportDatasetCsv(project), `${mlFileStem(project)}_dataset.csv`, 'text/csv');
    notify('データセットを CSV で書き出しました。');
  };

  const toggleRow = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelected((current) => {
      const next = new Set(current);
      const all = visible.every((row) => next.has(row.id));
      for (const row of visible) {
        if (all) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  };

  const allVisibleSelected = visible.length > 0 && visible.every((row) => selected.has(row.id));

  const revisionKind = (kind: string) => REVISION_LABEL[kind] ?? kind;

  return (
    <div className="tool-body ml-dataset">
      <div className="ds-summary">
        <div className="ds-summary-main">
          <span className="ml-eyebrow">Dataset</span>
          <b>
            {formatMetric(project.rows.length, 0)} 行 <em>· X {project.features.length} · Y {project.target.name}{project.target.unit ? ` (${project.target.unit})` : ''}</em>
          </b>
          <span className="ml-sub">
            {Object.entries(stats?.bySource ?? {})
              .map(([key, value]) => `${key} ${value}`)
              .join(' · ') || 'まだ実測行がありません'}
            {' · '}batch {stats?.batches ?? 0}
          </span>
        </div>
        <div className="ds-summary-side">
          {run?.operational ? (
            <Badge tone="soft">
              チャンピオン {run.operational.label} · RMSE {formatMetric(run.operational.test.rmse)}
            </Badge>
          ) : (
            <Badge tone="soft">未学習</Badge>
          )}
          <Badge tone={retrainPolicy === 'auto' ? 'accent' : 'warn'}>
            再学習 {retrainPolicy === 'auto' ? '自動' : '手動'}
          </Badge>
        </div>
        <div className="ds-columns" data-testid="dataset-columns">
          {project.features.map((feature) => (
            <span key={feature.id} className={`ds-col ${feature.type}`}>
              {feature.name}
              <i>{feature.type}</i>
            </span>
          ))}
          <span className="ds-col target">
            Y {project.target.name}
            {project.target.unit ? ` (${project.target.unit})` : ''}
          </span>
        </div>
      </div>

      <MasterDetail
        testId="dataset-master-detail"
        hasSelection={Boolean(focused)}
        onBack={() => setFocusId(null)}
        backLabel="データ一覧へ"
        master={
          <Panel
            title="実測データ"
            subtitle={`${filtered.length} 行を表示中${query || source !== 'all' ? '（絞り込み）' : ''}`}
            testId="dataset-table"
            actions={
              <>
                <button type="button" className="btn btn-sm btn-primary" onClick={openAdd} data-testid="open-manual-row">
                  行を追加
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setDrawer({ mode: 'import' })} data-testid="open-csv">
                  CSV Import
                </button>
                <button type="button" className="btn btn-sm" onClick={downloadDataset} disabled={rows.length === 0} data-testid="export-dataset">
                  CSV Export
                </button>
              </>
            }
          >
            <div className="md-toolbar ds-toolbar">
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
                placeholder="値・ID で検索"
                aria-label="データを検索"
                data-testid="dataset-search"
              />
              <select
                value={source}
                onChange={(event) => {
                  setSource(event.target.value as typeof source);
                  setPage(1);
                }}
                aria-label="取得元で絞り込み"
                data-testid="dataset-source"
              >
                <option value="all">すべての取得元</option>
                <option value="sample">sample</option>
                <option value="virtual">virtual</option>
                <option value="manual">manual</option>
                <option value="csv">csv</option>
              </select>
              <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)} aria-label="並べ替え" data-testid="dataset-sort">
                <option value="index">新しい順</option>
                <option value="index-asc">古い順</option>
                <option value="y-desc">{project.target.name} 高い順</option>
                <option value="y-asc">{project.target.name} 低い順</option>
                <option value="batch">batch 新しい順</option>
              </select>
              <select
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
                aria-label="表示件数"
              >
                {PAGE_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option} 件ずつ
                  </option>
                ))}
              </select>
            </div>

            {project.domain === 'parts-cost' ? (
              <div className="ml-generator-row ds-generator">
                <span className="ml-label">実測データ生成</span>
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
                <button type="button" className="btn btn-sm btn-primary" onClick={() => void generateRows(parsedCount)} data-testid="generate-rows">
                  {project.rows.length === 0 ? '生成してデータを作成' : '新規実測データ追加'}
                </button>
                {training.active ? (
                  <span className="ml-hint active">
                    再学習中 {training.done}/{training.total}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setConfirmClear(true)}
                  disabled={project.rows.length === 0}
                  data-testid="clear-rows"
                >
                  全削除
                </button>
              </div>
            ) : (
              <p className="ml-hint">
                サンプル生成は部品原価プロジェクト専用です。CSV Import か手入力で実測値を追加してください。
              </p>
            )}

            {selected.size > 0 ? (
              <div className="ds-bulk" data-testid="dataset-bulk">
                <span>
                  {selected.size} 行を選択中
                </span>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmBulk(true)} data-testid="bulk-delete">
                  選択した行を削除
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelected(new Set())}>
                  選択解除
                </button>
              </div>
            ) : null}

            <p className="ml-hint ds-scroll-hint">表は横にスクロールできます。列名をタップすると行の詳細が開きます。</p>
            <div className="ml-table-scroll">
              <table className="ml-table ds-table">
                <thead>
                  <tr>
                    <th className="check">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleAllVisible}
                        aria-label="表示中の行をすべて選択"
                        data-testid="select-all-rows"
                      />
                    </th>
                    <th className="num">#</th>
                    {project.features.map((feature) => (
                      <th key={feature.id} className={feature.type === 'numeric' ? 'num' : ''}>
                        {feature.name}
                      </th>
                    ))}
                    <th className="num">{project.target.name}</th>
                    <th>source</th>
                    <th className="num">batch</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => {
                    const index = rows.indexOf(row);
                    return (
                      <tr
                        key={row.id}
                        className={`${focusId === row.id ? 'selected-row' : ''} ${selected.has(row.id) ? 'checked-row' : ''}`}
                        onClick={() => setFocusId(row.id)}
                        data-testid={`dataset-row-${row.id}`}
                      >
                        <td className="check" onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selected.has(row.id)}
                            onChange={() => toggleRow(row.id)}
                            aria-label={`${index + 1} 行目を選択`}
                          />
                        </td>
                        <td className="num">{index + 1}</td>
                        {project.features.map((feature) => (
                          <td key={feature.id} className={feature.type === 'numeric' ? 'num' : ''}>
                            {String(row.values[feature.id] ?? '')}
                          </td>
                        ))}
                        <td className="num">
                          <b>{formatMetric(row.y, 1)}</b>
                        </td>
                        <td>{row.source}</td>
                        <td className="num">{row.batch}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filtered.length === 0 ? (
                <div className="empty-hint">
                  <strong>{rows.length === 0 ? '実測データがありません' : '条件に合う行がありません'}</strong>
                  <p>{rows.length === 0 ? '生成・CSV Import・手入力で追加してください。' : '検索語や取得元の条件を変えてください。'}</p>
                </div>
              ) : null}
            </div>

            <div className="ds-pager">
              <span>
                {filtered.length === 0 ? '0' : `${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, filtered.length)}`} /{' '}
                {filtered.length}
              </span>
              <button type="button" className="btn btn-sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} data-testid="page-prev">
                ← 前へ
              </button>
              <span>
                {currentPage} / {pageCount}
              </span>
              <button type="button" className="btn btn-sm" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} data-testid="page-next">
                次へ →
              </button>
            </div>
          </Panel>
        }
        detail={
          focused ? (
            <div className="md-detail-stack">
              <Panel
                title={`行 ${rows.indexOf(focused) + 1}`}
                subtitle={`id: ${focused.id}`}
                testId="dataset-row-detail"
                actions={
                  <>
                    <button type="button" className="btn btn-sm" onClick={() => openEdit(focused)} data-testid="edit-row">
                      修正
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmRowDelete(focused.id)} data-testid="delete-row">
                      削除
                    </button>
                  </>
                }
              >
                <dl className="md-key-values">
                  {project.features.map((feature) => (
                    <div key={feature.id}>
                      <dt>
                        {feature.name}
                        {feature.unit ? ` (${feature.unit})` : ''}
                      </dt>
                      <dd>{String(focused.values[feature.id] ?? '—')}</dd>
                    </div>
                  ))}
                  <div className="target">
                    <dt>{project.target.name}</dt>
                    <dd>
                      <b>{formatMetric(focused.y, 2)}</b>
                      {project.target.unit ? ` ${project.target.unit}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>source</dt>
                    <dd>{focused.source}</dd>
                  </div>
                  <div>
                    <dt>batch</dt>
                    <dd>{focused.batch}</dd>
                  </div>
                  <div>
                    <dt>記録時刻</dt>
                    <dd>{formatTimestamp(focused.at)}</dd>
                  </div>
                </dl>
              </Panel>
              <p className="ml-hint">
                修正・削除はデータセット改訂として記録されます。再学習は{retrainPolicy === 'auto' ? '自動で実行されます' : '手動です（学習画面から実行）'}。
              </p>
            </div>
          ) : undefined
        }
        empty={<div className="md-empty"><strong>行を選択してください</strong><p>表の行を選ぶと、値と取得元がここに出ます。</p></div>}
      />

      {showRevisions ? (
        <Panel
          title="Dataset Revisions"
          subtitle={`${datasetRevisions.length} 件 · 追加・修正・削除・Import・スキーマ変更を記録`}
          testId="dataset-revisions"
          actions={
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowRevisions(false)}>
              閉じる
            </button>
          }
        >
          {datasetRevisions.length === 0 ? (
            <p className="ml-hint">まだ改訂はありません。行を追加・修正すると、ここに履歴が残ります。</p>
          ) : (
            <ul className="md-revision-list">
              {datasetRevisions.map((revision) => (
                <li key={revision.id}>
                  <div>
                    <b>
                      #{revision.rev} {revisionKind(revision.kind)} · {revision.note}
                    </b>
                    <span className="ml-sub">
                      {formatTimestamp(revision.at)} · +{revision.added} / ~{revision.updated} / −{revision.removed} · {revision.rowsAfter} 行
                    </span>
                  </div>
                  <Badge tone="soft">{revisionKind(revision.kind)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowRevisions(true)} data-testid="show-revisions">
          データセット改訂履歴を表示（{datasetRevisions.length}）
        </button>
      )}

      {drawer ? (
        <DetailDrawer
          title={drawer.mode === 'import' ? 'CSV Import' : drawer.mode === 'edit' ? 'Edit Row' : 'Add Row'}
          subtitle={
            drawer.mode === 'import'
              ? '1 行目はヘッダー。列名は X の名前（または id）と Y の名前に合わせます。'
              : '型・範囲に合わない値は保存されません。'
          }
          onClose={() => setDrawer(null)}
          testId="row-drawer"
          footer={
            drawer.mode === 'import' ? (
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setDrawer(null)}>
                  閉じる
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    const result = await importCsv(csvText);
                    setCsvResult(result);
                    if (result.added > 0) setCsvText('');
                  }}
                  data-testid="import-csv"
                >
                  CSV を取り込む
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setDrawer(null)}>
                  キャンセル
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void submitForm()} data-testid="add-manual-row">
                  {drawer.mode === 'edit' ? '変更を保存' : '追加する'}
                </button>
              </>
            )
          }
        >
          {drawer.mode === 'import' ? (
            <>
              <textarea
                value={csvText}
                onChange={(event) => setCsvText(event.target.value)}
                rows={10}
                placeholder={`${project.features.map((feature) => feature.name).join(',')},${project.target.name}`}
                data-testid="csv-input"
              />
              {csvResult ? (
                <div className={csvResult.errors.length > 0 ? 'ml-warnings error' : 'ml-hint'} data-testid="csv-result">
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
            </>
          ) : (
            <>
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
                        value={form[feature.id] ?? ''}
                        onChange={(event) => setForm((current) => ({ ...current, [feature.id]: event.target.value }))}
                        data-testid={`manual-${feature.id}`}
                      />
                    ) : (
                      <select
                        value={form[feature.id] ?? ''}
                        onChange={(event) => setForm((current) => ({ ...current, [feature.id]: event.target.value }))}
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
                    value={formY}
                    onChange={(event) => setFormY(event.target.value)}
                    placeholder="実測値"
                    data-testid="manual-y"
                  />
                </label>
              </div>
              {formErrors.length > 0 ? (
                <ul className="ml-warnings error" data-testid="row-errors">
                  {formErrors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              ) : null}
              <div className="md-row-preview">
                {project.features.map((feature) => {
                  const value = coerceFeatureValue(feature, form[feature.id]);
                  return (
                    <Badge key={feature.id} tone={value === null ? 'danger' : 'soft'}>
                      {feature.name} {value === null ? '範囲外' : String(value)}
                    </Badge>
                  );
                })}
              </div>
            </>
          )}
        </DetailDrawer>
      ) : null}

      {confirmBulk ? (
        <ConfirmDialog
          title="Delete Selected Rows"
          body={<p>選択した {selected.size} 行をデータセットから削除します。この操作は取り消せません。</p>}
          onCancel={() => setConfirmBulk(false)}
          onConfirm={() => {
            const ids = [...selected];
            setConfirmBulk(false);
            setSelected(new Set());
            setFocusId(null);
            void deleteRows(ids);
          }}
        />
      ) : null}

      {confirmRowDelete ? (
        <ConfirmDialog
          title="Delete Row"
          body={<p>この実測行を削除します。この操作は取り消せません。</p>}
          onCancel={() => setConfirmRowDelete(null)}
          onConfirm={() => {
            const id = confirmRowDelete;
            setConfirmRowDelete(null);
            setFocusId(null);
            void deleteRows([id]);
          }}
        />
      ) : null}

      {confirmClear ? (
        <ConfirmDialog
          title="Clear Dataset"
          body={<p>{project.rows.length} 行の実測データをすべて削除します。学習済みの評価もクリアされます。</p>}
          confirmLabel="すべて削除"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            setConfirmClear(false);
            setSelected(new Set());
            setFocusId(null);
            void clearRows();
          }}
        />
      ) : null}
    </div>
  );
}
