import { useEffect, useMemo, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { ConfirmDialog, DetailDrawer, MasterDetail } from '../../components/MasterDetail';
import { Panel, formatMetric } from './shared';
import { blankFeature, slugId } from '../../engine/ml/schema';
import { schemaImpact } from '../../engine/ml/revisions';
import { formatTimestamp } from '../../lib/format';
import type { FeatureSpec, TargetSpec } from '../../engine/ml/types';

interface DraftVariable {
  name: string;
  type: 'numeric' | 'categorical';
  unit: string;
  min: string;
  max: string;
  categories: string;
}

function toDraft(spec: FeatureSpec): DraftVariable {
  return {
    name: spec.name,
    type: spec.type,
    unit: spec.unit,
    min: spec.min === undefined ? '0' : String(spec.min),
    max: spec.max === undefined ? '100' : String(spec.max),
    categories: spec.categories.join(', '),
  };
}

function parseCategories(text: string): string[] {
  return [...new Set(text.split(/[,、/|]+/).map((value) => value.trim()).filter(Boolean))];
}

/**
 * WO-02 Schema CRUD — X variables (add / edit / delete / reorder) and Y, with
 * the impact of each pending change shown before it is applied.
 *
 * The page edits a draft. "変更を適用" is the only write; it reports how many
 * measured rows the new types and ranges would drop, records a schema revision,
 * and clears the evaluation because a model fitted on the old encoding cannot
 * score the new one.
 */
export function SchemaTool() {
  const { project, schemaRevisions, updateSchema, revertSchemaRevision, notify, retrainPolicy } = useMl();

  const [features, setFeatures] = useState<FeatureSpec[]>([]);
  const [target, setTarget] = useState<TargetSpec>({ name: 'Y', unit: '' });
  const [editing, setEditing] = useState<{ index: number | 'new' } | null>(null);
  const [draft, setDraft] = useState<DraftVariable>(toDraft(blankFeature(0)));
  const [removeIndex, setRemoveIndex] = useState<number | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [revertId, setRevertId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!project) return;
    setFeatures(JSON.parse(JSON.stringify(project.features)) as FeatureSpec[]);
    setTarget({ ...project.target });
  }, [project?.id, project?.updatedAt, project]);

  const impact = useMemo(() => (project ? schemaImpact(project, features, target) : null), [project, features, target]);

  const dirty = useMemo(() => {
    if (!project) return false;
    return (
      JSON.stringify(project.features) !== JSON.stringify(features) ||
      project.target.name !== target.name ||
      project.target.unit !== target.unit
    );
  }, [project, features, target]);

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const openNew = () => {
    const spec = blankFeature(features.length);
    setDraft({ ...toDraft(spec), name: '' });
    setEditing({ index: 'new' });
  };

  const openEdit = (index: number) => {
    setDraft(toDraft(features[index]));
    setEditing({ index });
  };

  const commitDraft = () => {
    if (!editing) return;
    const name = draft.name.trim();
    if (!name) {
      notify('変数名を入力してください。');
      return;
    }
    const taken = new Set(features.map((spec) => spec.id));
    const existing = editing.index === 'new' ? null : features[editing.index as number];
    const next: FeatureSpec =
      draft.type === 'categorical'
        ? {
            id: existing?.id ?? slugId(name, taken),
            name,
            type: 'categorical',
            unit: draft.unit.trim(),
            categories: parseCategories(draft.categories),
          }
        : {
            id: existing?.id ?? slugId(name, taken),
            name,
            type: 'numeric',
            unit: draft.unit.trim(),
            min: Number(draft.min),
            max: Number(draft.max),
            categories: [],
          };
    if (next.type === 'categorical' && next.categories.length < 2) {
      notify('カテゴリ変数には 2 つ以上の水準が必要です。');
      return;
    }
    if (next.type === 'numeric' && !(Number.isFinite(next.min) && Number.isFinite(next.max) && (next.min as number) < (next.max as number))) {
      notify('数値範囲は min < max になるように入力してください。');
      return;
    }
    setFeatures((current) =>
      editing.index === 'new'
        ? [...current, next]
        : current.map((spec, position) => (position === editing.index ? next : spec)),
    );
    setEditing(null);
  };

  const move = (index: number, direction: -1 | 1) => {
    const next = [...features];
    const to = index + direction;
    if (to < 0 || to >= next.length) return;
    [next[index], next[to]] = [next[to], next[index]];
    setFeatures(next);
  };

  const remove = (index: number) => {
    setFeatures((current) => current.filter((_, position) => position !== index));
    setRemoveIndex(null);
  };

  const apply = async () => {
    setBusy(true);
    await updateSchema(features, target, '変数定義の変更');
    setBusy(false);
    setApplyOpen(false);
  };

  const reset = () => {
    setFeatures(JSON.parse(JSON.stringify(project.features)) as FeatureSpec[]);
    setTarget({ ...project.target });
  };

  return (
    <div className="tool-body ml-schema">
      <MasterDetail
        testId="schema-master-detail"
        hasSelection
        master={
          <Panel
            title="Variables X"
            subtitle={`${features.length} 変数 · 並び順が入力フォームと CSV の列順になります`}
            testId="schema-list-panel"
            actions={
              <button type="button" className="btn btn-sm btn-primary" onClick={openNew} data-testid="add-variable">
                X を追加
              </button>
            }
          >
            <ul className="md-list" data-testid="variable-rows">
              {features.map((spec, index) => (
                <li key={spec.id}>
                  <div className={`md-row ${dirty ? 'pending' : ''}`} data-testid={`variable-row-${spec.id}`}>
                    <button type="button" className="md-row-main as-button" onClick={() => openEdit(index)}>
                      <b>
                        {index + 1}. {spec.name}
                        {spec.unit ? <em className="unit"> ({spec.unit})</em> : null}
                      </b>
                      <em>
                        {spec.type === 'numeric'
                          ? `${formatMetric(spec.min ?? 0, 2)} – ${formatMetric(spec.max ?? 0, 2)}`
                          : spec.categories.join(' / ')}
                      </em>
                    </button>
                    <span className="md-row-side">
                      <Badge tone="soft">{spec.type}</Badge>
                      <button type="button" className="icon-btn tiny" aria-label={`${spec.name} を上へ`} onClick={() => move(index, -1)} disabled={index === 0}>
                        ↑
                      </button>
                      <button
                        type="button"
                        className="icon-btn tiny"
                        aria-label={`${spec.name} を下へ`}
                        onClick={() => move(index, 1)}
                        disabled={index === features.length - 1}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="icon-btn tiny danger"
                        aria-label={`${spec.name} を削除`}
                        onClick={() => setRemoveIndex(index)}
                        disabled={features.length <= 1}
                        data-testid={`remove-variable-${spec.id}`}
                      >
                        ×
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <p className="ml-hint">変数を選ぶと編集できます。変更は「変更を適用」を押すまで保存されません。</p>
          </Panel>
        }
        detail={
          <div className="md-detail-stack">
            <Panel
              title="変更の影響"
              subtitle="適用前に、失われる可能性のある実測行を示します。"
              testId="schema-impact"
              actions={dirty ? <Badge tone="warn">未適用の変更</Badge> : <Badge tone="soft">変更なし</Badge>}
            >
              <div className="md-stat-strip">
                <div>
                  <span>現在の行</span>
                  <b>{impact?.totalRows ?? project.rows.length}</b>
                </div>
                <div>
                  <span>保持できる行</span>
                  <b>{impact ? impact.keptRows.length : project.rows.length}</b>
                </div>
                <div className={impact && impact.droppedCount > 0 ? 'warn' : ''}>
                  <span>失われる行</span>
                  <b>{impact?.droppedCount ?? 0}</b>
                </div>
                <div>
                  <span>追加 / 削除</span>
                  <b>
                    +{impact?.added.length ?? 0} / −{impact?.removed.length ?? 0}
                  </b>
                </div>
              </div>

              {impact && impact.invalid.length > 0 ? (
                <ul className="ml-warnings error" data-testid="schema-errors">
                  {impact.invalid.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              ) : null}

              {impact && impact.droppedCount > 0 ? (
                <p className="dialog-warn" data-testid="schema-drop-warning">
                  型・範囲・水準に合わない {impact.droppedCount} 行がデータセットから削除されます（例:{' '}
                  {impact.droppedRowIds.slice(0, 3).join(', ')}）。適用すると学習済みモデルと評価はクリアされます。
                </p>
              ) : null}

              {impact?.renamed.length ? (
                <p className="ml-hint">
                  名前の変更: {impact.renamed.map((entry) => `${entry.from} → ${entry.to}`).join(' · ')}
                </p>
              ) : null}
              {impact?.retyped.length ? (
                <p className="ml-hint">型・範囲の変更: {impact.retyped.map((entry) => entry.name).join(' · ')}</p>
              ) : null}
              {impact?.added.length ? (
                <p className="ml-hint">
                  追加: {impact.added.map((entry) => entry.name).join(' · ')}（既存行は値が無いため、追加後に削除される場合があります）
                </p>
              ) : null}

              <div className="md-form-grid">
                <label>
                  <span>目的変数 Y の名前</span>
                  <input
                    value={target.name}
                    onChange={(event) => setTarget({ ...target, name: event.target.value })}
                    data-testid="target-name-input"
                  />
                </label>
                <label>
                  <span>Y の単位</span>
                  <input
                    value={target.unit}
                    onChange={(event) => setTarget({ ...target, unit: event.target.value })}
                    placeholder="JPY など"
                    data-testid="target-unit-input"
                  />
                </label>
              </div>

              <div className="md-detail-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!dirty || Boolean(impact?.invalid.length)}
                  onClick={() => setApplyOpen(true)}
                  data-testid="apply-schema"
                >
                  変更を適用
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={reset} disabled={!dirty}>
                  取り消す
                </button>
                <span className="ml-hint">
                  適用後は再学習{retrainPolicy === 'auto' && project.rows.length >= 12 ? 'を自動で実行します' : 'が必要です'}。
                </span>
              </div>
            </Panel>

            <Panel title="Schema Revisions" subtitle={`${schemaRevisions.length} 件 · 適用するたびに 1 件増えます`} testId="schema-revisions">
              {schemaRevisions.length === 0 ? (
                <p className="ml-hint">まだ改訂はありません。変数定義を変更すると、ここに履歴が残ります。</p>
              ) : (
                <ul className="md-revision-list">
                  {schemaRevisions.map((revision) => (
                    <li key={revision.id}>
                      <div>
                        <b>
                          #{revision.rev} {revision.note}
                        </b>
                        <span className="ml-sub">
                          {formatTimestamp(revision.at)} · X {revision.features.length} · {revision.rowCount} 行
                          {revision.droppedRows > 0 ? ` · 除外 ${revision.droppedRows} 行` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setRevertId(revision.id)}
                        data-testid={`revert-schema-${revision.rev}`}
                      >
                        この定義へ戻す
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        }
      />

      {editing ? (
        <DetailDrawer
          title={editing.index === 'new' ? 'Add Variable X' : 'Edit Variable X'}
          subtitle="型・単位・許容値を決めます。"
          onClose={() => setEditing(null)}
          testId="variable-drawer"
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                キャンセル
              </button>
              <button type="button" className="btn btn-primary" onClick={commitDraft} data-testid="commit-variable">
                {editing.index === 'new' ? '追加する' : '反映する'}
              </button>
            </>
          }
        >
          <div className="md-form-grid">
            <label>
              <span>変数名</span>
              <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} data-testid="variable-name" />
            </label>
            <label>
              <span>型</span>
              <select
                value={draft.type}
                onChange={(event) => setDraft({ ...draft, type: event.target.value as DraftVariable['type'] })}
                data-testid="variable-type"
              >
                <option value="numeric">numeric</option>
                <option value="categorical">categorical</option>
              </select>
            </label>
            <label>
              <span>単位</span>
              <input
                value={draft.unit}
                onChange={(event) => setDraft({ ...draft, unit: event.target.value })}
                placeholder="cm3 / JPY など"
                data-testid="variable-unit"
              />
            </label>
          </div>
          {draft.type === 'numeric' ? (
            <div className="md-form-grid">
              <label>
                <span>最小値</span>
                <input type="number" value={draft.min} onChange={(event) => setDraft({ ...draft, min: event.target.value })} data-testid="variable-min" />
              </label>
              <label>
                <span>最大値</span>
                <input type="number" value={draft.max} onChange={(event) => setDraft({ ...draft, max: event.target.value })} data-testid="variable-max" />
              </label>
            </div>
          ) : (
            <label className="md-textarea-label">
              <span>水準（カンマ区切り）</span>
              <input
                value={draft.categories}
                onChange={(event) => setDraft({ ...draft, categories: event.target.value })}
                placeholder="A, B, C"
                data-testid="variable-categories"
              />
            </label>
          )}
          <p className="ml-hint">numeric は標準化、categorical は one-hot（最初の水準が基準）で学習されます。</p>
        </DetailDrawer>
      ) : null}

      {removeIndex !== null ? (
        <ConfirmDialog
          title="Remove Variable"
          body={
            <p>
              変数「{features[removeIndex]?.name}」を定義から外します。入力フォーム・CSV・学習からこの列が消えます。
              既存の実測行は保持されますが、この変数の値は使われなくなります。
            </p>
          }
          confirmLabel="外す"
          onCancel={() => setRemoveIndex(null)}
          onConfirm={() => remove(removeIndex)}
        />
      ) : null}

      {applyOpen && impact ? (
        <ConfirmDialog
          title="Apply Schema Change"
          body={
            <>
              <p>
                変数 {project.features.length} → {features.length}、Y「{project.target.name}」→「{target.name}」に変更します。
                {impact.droppedCount > 0
                  ? ` 型・範囲に合わない ${impact.droppedCount} 行（現在 ${impact.totalRows} 行）が削除されます。`
                  : ' すべての実測行を保持できます。'}
              </p>
              <p className="dialog-note">適用後、学習済みモデル・評価・再学習履歴はクリアされます。</p>
            </>
          }
          confirmLabel="適用する"
          onCancel={() => setApplyOpen(false)}
          onConfirm={() => void apply()}
        />
      ) : null}

      {revertId ? (
        <ConfirmDialog
          title="Restore Schema Revision"
          body={<p>選択した改訂の変数定義に戻します。現在のデータに合わない行は除外され、新しい改訂として記録されます。</p>}
          confirmLabel="戻す"
          onCancel={() => setRevertId(null)}
          onConfirm={() => {
            const id = revertId;
            setRevertId(null);
            void revertSchemaRevision(id);
          }}
        />
      ) : null}

      {busy ? <span className="visually-hidden">適用中</span> : null}
    </div>
  );
}
