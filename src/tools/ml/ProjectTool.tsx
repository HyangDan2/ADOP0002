import { useMemo, useRef, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { ConfirmDialog, DetailDrawer, MasterDetail, MasterDetailEmpty } from '../../components/MasterDetail';
import { Panel, formatMetric } from './shared';
import { ProjectCreateForm } from './ProjectCreateForm';
import { datasetStats } from '../../engine/ml/revisions';
import { formatTimestamp, timeAgo } from '../../lib/format';
import { downloadText } from '../../lib/modelExport';

/**
 * WO-02 Project CRUD — create, open, rename/describe, duplicate, import/export,
 * delete. Every project owns its data, history, registry and snapshots; opening
 * one replaces the whole derived state rather than merging it.
 */
export function ProjectTool() {
  const {
    project,
    projects,
    selectProject,
    createProject,
    createSampleProject,
    updateProject,
    duplicateProject,
    exportProject,
    importProject,
    deleteProject,
    schemaRevisions,
    datasetRevisions,
    registry,
    trainingRecords,
    snapshots,
    notify,
  } = useMl();

  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return projects;
    return projects.filter(
      (entry) => entry.name.toLowerCase().includes(needle) || entry.id.toLowerCase().includes(needle),
    );
  }, [projects, query]);

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const stats = datasetStats(project);
  const name = nameDraft ?? project.name;
  const description = descriptionDraft ?? project.description;

  const saveDetails = async () => {
    setBusy(true);
    const result = await updateProject({ name, description });
    setBusy(false);
    if (result.ok) {
      setNameDraft(null);
      setDescriptionDraft(null);
    } else if (result.errors?.length) {
      notify(result.errors[0]);
    }
  };

  const doExport = () => {
    const body = exportProject();
    if (!body) return;
    const stem = project.name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 50) || 'project';
    downloadText(body, `ADOP0002_${stem}.json`, 'application/json');
    notify('プロジェクトを JSON で書き出しました。');
  };

  const runImport = async () => {
    const result = await importProject(importText);
    if (result.ok) {
      setImportOpen(false);
      setImportText('');
      setImportErrors([]);
    } else {
      setImportErrors(result.errors);
    }
  };

  return (
    <div className="tool-body ml-project">
      <MasterDetail
        testId="project-master-detail"
        hasSelection
        master={
          <Panel
            title="プロジェクト"
            subtitle={`${projects.length} 件 · 選ぶとそのプロジェクトを開きます`}
            testId="project-list-panel"
            actions={
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setCreating(true)} data-testid="toggle-create">
                新規プロジェクト
              </button>
            }
          >
            <div className="md-toolbar">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="名前・ID で検索"
                aria-label="プロジェクトを検索"
                data-testid="project-search"
              />
              <button type="button" className="btn btn-sm" onClick={() => void createSampleProject()} data-testid="sample-project">
                サンプルを開く / 追加
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setImportOpen(true)} data-testid="open-import">
                Import
              </button>
            </div>
            <ul className="md-list" data-testid="project-rows">
              {filtered.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    className={`md-row ${entry.id === project.id ? 'active' : ''}`}
                    onClick={() => void selectProject(entry.id)}
                    aria-current={entry.id === project.id}
                    data-testid={`project-row-${entry.id}`}
                  >
                    <span className="md-row-main">
                      <b>{entry.name}</b>
                      <em>
                        {entry.rows} 行 · X {entry.features} · {entry.domain === 'parts-cost' ? '部品原価' : 'カスタム'}
                      </em>
                    </span>
                    <span className="md-row-side">
                      <i>{timeAgo(entry.updatedAt)}</i>
                      {entry.id === project.id ? <Badge tone="accent">開いている</Badge> : null}
                    </span>
                  </button>
                </li>
              ))}
              {filtered.length === 0 ? <li className="md-empty-row">一致するプロジェクトがありません。</li> : null}
            </ul>
          </Panel>
        }
        detail={
          <div className="md-detail-stack">
            <Panel
              title={project.name}
              subtitle={`id: ${project.id} · ${project.domain === 'parts-cost' ? '部品原価サンプル' : 'カスタム'}`}
              testId="project-detail"
              actions={
                <>
                  <button type="button" className="btn btn-sm" onClick={() => void duplicateProject()} data-testid="duplicate-project">
                    複製
                  </button>
                  <button type="button" className="btn btn-sm" onClick={doExport} data-testid="export-project">
                    Export
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setConfirmDelete(true)}
                    data-testid="delete-project"
                  >
                    削除
                  </button>
                </>
              }
            >
              <div className="md-form-grid">
                <label>
                  <span>プロジェクト名</span>
                  <input value={name} onChange={(event) => setNameDraft(event.target.value)} data-testid="project-rename" />
                </label>
                <label>
                  <span>説明</span>
                  <input
                    value={description}
                    onChange={(event) => setDescriptionDraft(event.target.value)}
                    placeholder="このプロジェクトで何を当てるか"
                    data-testid="project-description"
                  />
                </label>
              </div>
              <div className="md-detail-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void saveDetails()}
                  disabled={busy || (name === project.name && description === project.description)}
                  data-testid="save-project"
                >
                  {busy ? '保存中…' : '変更を保存'}
                </button>
                <span className="ml-hint">
                  {project.createdAt ? `作成 ${formatTimestamp(project.createdAt)} · ` : ''}更新 {formatTimestamp(project.updatedAt)}
                </span>
              </div>

              <div className="md-stat-strip">
                <div>
                  <span>実測行</span>
                  <b>{formatMetric(project.rows.length, 0)}</b>
                </div>
                <div>
                  <span>変数 X</span>
                  <b>{project.features.length}</b>
                </div>
                <div>
                  <span>モデル</span>
                  <b>{registry.versions.length}</b>
                </div>
                <div>
                  <span>学習記録</span>
                  <b>{trainingRecords.length}</b>
                </div>
                <div>
                  <span>スナップショット</span>
                  <b>{snapshots.length}</b>
                </div>
                <div>
                  <span>改訂</span>
                  <b>
                    {schemaRevisions.length} / {datasetRevisions.length}
                  </b>
                </div>
              </div>

              <h3 className="md-subhead">変数定義</h3>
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
                <div className="ml-schema-row target">
                  <b>Y {project.target.name}</b>
                  <span>numeric</span>
                  <span>{project.target.unit || '—'}</span>
                  <span>目的変数</span>
                </div>
              </div>
              <p className="ml-hint">
                {Object.entries(stats.bySource)
                  .map(([source, value]) => `${source} ${value}`)
                  .join(' · ') || 'まだ実測行がありません。'}
              </p>
            </Panel>
          </div>
        }
      />

      {creating ? (
        <DetailDrawer
          title="New Project"
          subtitle="X の数・型・範囲と、Y の名前を宣言します。"
          onClose={() => setCreating(false)}
          testId="project-create-drawer"
        >
          <ProjectCreateForm
            onCancel={() => setCreating(false)}
            onCreate={async (input) => {
              const result = await createProject(input);
              if (result.ok) setCreating(false);
              return result;
            }}
          />
        </DetailDrawer>
      ) : null}

      {importOpen ? (
        <DetailDrawer
          title="Import Project"
          subtitle="Export した JSON、またはプロジェクト文書をそのまま読み込みます。"
          onClose={() => setImportOpen(false)}
          testId="project-import-drawer"
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setImportOpen(false)}>
                キャンセル
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void runImport()} disabled={!importText.trim()} data-testid="run-import">
                読み込む
              </button>
            </>
          }
        >
          <div className="md-form-grid">
            <label>
              <span>ファイル</span>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  void file.text().then((text) => setImportText(text));
                }}
                data-testid="import-file"
              />
            </label>
          </div>
          <label className="md-textarea-label">
            <span>JSON</span>
            <textarea
              rows={12}
              value={importText}
              onChange={(event) => setImportText(event.target.value)}
              placeholder="{ &quot;schemaVersion&quot;: 1, &quot;project&quot;: { … } }"
              data-testid="import-text"
            />
          </label>
          {importErrors.length > 0 ? (
            <ul className="ml-warnings error" data-testid="import-errors">
              {importErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          ) : null}
        </DetailDrawer>
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title="Delete Project"
          body={
            <p>
              プロジェクト「{project.name}」と、そのデータ {project.rows.length} 行・モデル {registry.versions.length} 件・学習記録{' '}
              {trainingRecords.length} 件を削除します。この操作は取り消せません。
              {projects.length === 1 ? ' 最後のプロジェクトなので、削除後はサンプルが作られます。' : ''}
            </p>
          }
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            void deleteProject(project.id);
          }}
        />
      ) : null}

      {!project ? <MasterDetailEmpty /> : null}
    </div>
  );
}
