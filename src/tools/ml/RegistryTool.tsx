import { useMemo, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { ConfirmDialog, DetailDrawer, MasterDetail } from '../../components/MasterDetail';
import { Panel, formatMetric } from './shared';
import { versionIntegrity, type ModelVersion } from '../../engine/ml/registry';
import { formatTimestamp } from '../../lib/format';
import { ALGORITHM_META } from '../../engine/ml/types';

/**
 * WO-02 Model Registry — the versions training produced, and who is in service.
 *
 * Promotion needs a fitted model in this session: metadata alone cannot score a
 * new specification. Without one the control is disabled with the reason, rather
 * than pretending a promotion took effect.
 */
const WIDE_QUERY = 901;
const isWide = () => typeof window === 'undefined' || window.innerWidth >= WIDE_QUERY;

export function RegistryTool() {
  const {
    project,
    run,
    summary,
    registry,
    promoteModel,
    rollbackChampion,
    renameModel,
    deleteModel,
    notify,
  } = useMl();

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'champion' | 'archived'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ModelVersion | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [deleting, setDeleting] = useState<ModelVersion | null>(null);

  const versions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return registry.versions
      .filter((entry) => {
        if (filter === 'champion') return entry.id === registry.championVersionId;
        if (filter === 'archived') return entry.id !== registry.championVersionId;
        return true;
      })
      .filter((entry) => {
        if (!needle) return true;
        return (
          entry.name.toLowerCase().includes(needle) ||
          entry.label.toLowerCase().includes(needle) ||
          String(entry.version).includes(needle) ||
          entry.description.toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => b.version - a.version);
  }, [registry, query, filter]);

  const selected = selectedId
    ? registry.versions.find((entry) => entry.id === selectedId) ?? null
    : isWide()
      ? versions.find((entry) => entry.id === registry.championVersionId) ?? versions[0] ?? null
      : null;

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const champion = registry.versions.find((entry) => entry.id === registry.championVersionId) ?? null;
  const canRollback = registry.trail.some((id) => id !== registry.championVersionId);
  const fitted = (version: ModelVersion) => Boolean(run?.champions?.[version.algorithmId]);

  const startEdit = (version: ModelVersion) => {
    setEditing(version);
    setNameDraft(version.name);
    setDescriptionDraft(version.description);
  };

  const saveEdit = async () => {
    if (!editing) return;
    const result = await renameModel(editing.id, { name: nameDraft, description: descriptionDraft });
    if (result.ok) setEditing(null);
    else if (result.error) notify(result.error);
  };

  const promote = async (version: ModelVersion) => {
    const result = await promoteModel(version.id);
    if (!result.ok && result.error) notify(result.error);
  };

  return (
    <div className="tool-body ml-registry">
      <div className="rg-summary">
        <div>
          <span className="ml-eyebrow">Model Registry</span>
          <b>
            {registry.versions.length} モデル <em>· 運用中 {champion?.name ?? '—'}</em>
          </b>
          <span className="ml-sub">
            {champion
              ? `${champion.label} · RMSE ${formatMetric(champion.metrics.rmse)} · R² ${formatMetric(champion.metrics.r2, 3)} · 昇格 ${formatTimestamp(champion.promotedAt ?? champion.at)}`
              : 'まだモデルがありません。学習を実行すると、評価済みのモデルが登録されます。'}
          </span>
        </div>
        <div className="rg-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={async () => {
              const result = await rollbackChampion();
              if (!result.ok && result.error) notify(result.error);
            }}
            disabled={!canRollback}
            title={canRollback ? '直前のチャンピオンに戻します' : '戻せる以前のチャンピオンがありません'}
            data-testid="rollback-champion"
          >
            ↩ ロールバック
          </button>
        </div>
      </div>

      <MasterDetail
        testId="registry-master-detail"
        hasSelection={Boolean(selected)}
        onBack={() => setSelectedId(null)}
        backLabel="モデル一覧へ"
        master={
          <Panel
            title="Model Versions"
            subtitle={`${versions.length} 件を表示 · 新しいバージョンから`}
            testId="registry-list-panel"
          >
            <div className="md-toolbar">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="名前・アルゴリズム・バージョンで検索"
                aria-label="モデルを検索"
                data-testid="registry-search"
              />
              <select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)} aria-label="状態で絞り込み" data-testid="registry-filter">
                <option value="all">すべて</option>
                <option value="champion">運用中のみ</option>
                <option value="archived">アーカイブのみ</option>
              </select>
            </div>
            {versions.length === 0 ? (
              <p className="ml-hint">該当するモデルがありません。学習を実行すると v1 から登録されます。</p>
            ) : (
              <ul className="md-list rg-list" data-testid="registry-rows">
                {versions.map((version) => (
                  <li key={version.id}>
                    <button
                      type="button"
                      className={`md-row ${selected?.id === version.id ? 'active' : ''}`}
                      onClick={() => setSelectedId(version.id)}
                      aria-current={selected?.id === version.id}
                      data-testid={`registry-row-v${version.version}`}
                    >
                      <span className="md-row-main">
                        <b>
                          v{version.version} · {version.label}
                        </b>
                        <em>
                          round {version.round} · {version.rows} 行 · RMSE {formatMetric(version.metrics.rmse)} · R²{' '}
                          {formatMetric(version.metrics.r2, 3)}
                        </em>
                      </span>
                      <span className="md-row-side">
                        {version.id === registry.championVersionId ? <Badge tone="accent">運用中</Badge> : null}
                        <i>{formatTimestamp(version.at)}</i>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        }
        detail={
          selected ? (
            <div className="md-detail-stack">
              <Panel
                title={selected.name}
                subtitle={`v${selected.version} · ${ALGORITHM_META[selected.algorithmId].family} · round ${selected.round}`}
                testId="registry-detail"
                actions={
                  selected.id === registry.championVersionId ? (
                    <Badge tone="accent">運用チャンピオン</Badge>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!fitted(selected)}
                      title={fitted(selected) ? 'このモデルを運用チャンピオンにします' : 'このセッションに学習済みモデルがありません'}
                      onClick={() => void promote(selected)}
                      data-testid="promote-model"
                    >
                      チャンピオンに昇格
                    </button>
                  )
                }
              >
                <div className="md-stat-strip">
                  <div>
                    <span>Test RMSE</span>
                    <b>{formatMetric(selected.metrics.rmse)}</b>
                  </div>
                  <div>
                    <span>Test MAE</span>
                    <b>{formatMetric(selected.metrics.mae)}</b>
                  </div>
                  <div>
                    <span>Test R²</span>
                    <b>{formatMetric(selected.metrics.r2, 3)}</b>
                  </div>
                  <div>
                    <span>CV RMSE</span>
                    <b>{formatMetric(selected.metrics.cvRmse)}</b>
                  </div>
                  <div>
                    <span>学習行</span>
                    <b>{selected.rows}</b>
                  </div>
                  <div>
                    <span>変数 / 符号化</span>
                    <b>
                      {selected.featureCount} / {selected.encodedWidth}
                    </b>
                  </div>
                </div>

                <dl className="md-key-values">
                  <div>
                    <dt>アルゴリズム</dt>
                    <dd>{selected.label}</dd>
                  </div>
                  <div>
                    <dt>系統</dt>
                    <dd>{ALGORITHM_META[selected.algorithmId].family}</dd>
                  </div>
                  <div>
                    <dt>学習時刻</dt>
                    <dd>{formatTimestamp(selected.at)}</dd>
                  </div>
                  <div>
                    <dt>run</dt>
                    <dd className="mono">{selected.runId}</dd>
                  </div>
                  <div>
                    <dt>状態</dt>
                    <dd>{selected.id === registry.championVersionId ? '運用中' : 'アーカイブ'}</dd>
                  </div>
                  <div>
                    <dt>昇格</dt>
                    <dd>{selected.promotedAt ? formatTimestamp(selected.promotedAt) : '—'}</dd>
                  </div>
                  <div>
                    <dt>説明</dt>
                    <dd>{selected.description || '未設定'}</dd>
                  </div>
                </dl>

                <ul className="md-param-list">
                  {Object.entries(selected.params).map(([key, value]) => (
                    <li key={key}>
                      <span>{key}</span>
                      <b>{String(value)}</b>
                    </li>
                  ))}
                </ul>

                {!fitted(selected) ? (
                  <p className="dialog-warn" data-testid="registry-retrain-note">
                    このセッションには {selected.label} の学習済みモデルがありません（保存されているのは評価だけです）。昇格して予測に使うには、学習画面で再学習してください。
                  </p>
                ) : null}

                <div className="md-detail-actions">
                  <button type="button" className="btn btn-sm" onClick={() => startEdit(selected)} data-testid="edit-model">
                    名前・説明を変更
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setDeleting(selected)}
                    disabled={selected.id === registry.championVersionId}
                    title={selected.id === registry.championVersionId ? '運用チャンピオンは削除できません' : 'このバージョンを削除します'}
                    data-testid="delete-model"
                  >
                    削除
                  </button>
                </div>

                <h3 className="md-subhead">整合性</h3>
                {versionIntegrity(selected, project, summary).length === 0 ? (
                  <p className="ml-hint ok" data-testid="registry-integrity">
                    モデル記録・評価サマリー・プロジェクトの変数定義に矛盾はありません。
                  </p>
                ) : (
                  <ul className="ml-warnings" data-testid="registry-integrity">
                    {versionIntegrity(selected, project, summary).map((issue) => (
                      <li key={issue.message} className={issue.level === 'error' ? 'error' : ''}>
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          ) : undefined
        }
        empty={
          <div className="md-empty">
            <strong>モデルを選択してください</strong>
            <p>学習を実行すると、評価済みのモデルがバージョンとして登録されます。</p>
          </div>
        }
      />

      {editing ? (
        <DetailDrawer
          title="Edit Model"
          subtitle={`v${editing.version} · ${editing.label}`}
          onClose={() => setEditing(null)}
          testId="model-edit-drawer"
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
                キャンセル
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void saveEdit()} data-testid="save-model">
                保存する
              </button>
            </>
          }
        >
          <div className="md-form-grid">
            <label>
              <span>モデル名</span>
              <input value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} data-testid="model-name" />
            </label>
          </div>
          <label className="md-textarea-label">
            <span>説明</span>
            <textarea
              rows={4}
              value={descriptionDraft}
              onChange={(event) => setDescriptionDraft(event.target.value)}
              placeholder="このモデルを使う理由、注意点など"
              data-testid="model-description"
            />
          </label>
        </DetailDrawer>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="Delete Model Version"
          body={
            <p>
              「{deleting.name}」をレジストリから削除します。評価記録と学習履歴は残りますが、このモデルへは戻せなくなります。
            </p>
          }
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            const version = deleting;
            setDeleting(null);
            const result = await deleteModel(version.id);
            if (!result.ok && result.error) notify(result.error);
            if (selectedId === version.id) setSelectedId(null);
          }}
        />
      ) : null}
    </div>
  );
}
