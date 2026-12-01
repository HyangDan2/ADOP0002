import { useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { ConfirmDialog, DetailDrawer, MasterDetail } from '../../components/MasterDetail';
import { Panel, formatMetric } from './shared';
import { formatTimestamp } from '../../lib/format';
import type { Snapshot } from '../../engine/ml/types';
import { snapshotIntegrity } from '../../engine/ml/snapshot';

/**
 * WO-02 Snapshot CRUD — save, rename, restore, delete, and check that the data
 * and model summary stored together still agree.
 */
const WIDE_QUERY = 901;
const isWide = () => typeof window === 'undefined' || window.innerWidth >= WIDE_QUERY;

export function SnapshotsTool() {
  const { project, snapshots, saveSnapshot, renameSnapshot, restoreSnapshot, deleteSnapshot, notify } = useMl();
  const [label, setLabel] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Snapshot | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleting, setDeleting] = useState<Snapshot | null>(null);
  const [restoring, setRestoring] = useState<Snapshot | null>(null);

  const selected = selectedId
    ? snapshots.find((snapshot) => snapshot.id === selectedId) ?? null
    : isWide()
      ? snapshots[0] ?? null
      : null;

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  return (
    <div className="tool-body ml-snapshots">
      <MasterDetail
        testId="snapshots-master-detail"
        hasSelection={Boolean(selected)}
        onBack={() => setSelectedId(null)}
        backLabel="スナップショット一覧へ"
        master={
          <Panel
            title="Snapshots"
            subtitle={`${snapshots.length} 件 · 新しい 8 件まで保持されます`}
            testId="snapshot-list-panel"
          >
            <div className="ml-snapshot-take">
              <input
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="ラベル（任意）"
                aria-label="スナップショットのラベル"
                data-testid="snapshot-label"
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  void saveSnapshot(label);
                  setLabel('');
                }}
                data-testid="save-snapshot"
              >
                保存
              </button>
            </div>
            {snapshots.length === 0 ? (
              <p className="ml-hint">まだスナップショットはありません。「保存」でいまのプロジェクトと評価を残せます。</p>
            ) : (
              <ul className="md-list ml-snapshot-list" data-testid="snapshot-rows">
                {snapshots.map((snapshot) => {
                  const issues = snapshotIntegrity(snapshot);
                  return (
                    <li key={snapshot.id}>
                      <button
                        type="button"
                        className={`md-row ${selected?.id === snapshot.id ? 'active' : ''}`}
                        onClick={() => setSelectedId(snapshot.id)}
                        aria-current={selected?.id === snapshot.id}
                      >
                        <span className="md-row-main">
                          <b>{snapshot.label}</b>
                          <span className="ml-sub">
                            {snapshot.rows} 行 · {snapshot.championLabel} · RMSE {formatMetric(snapshot.championRmse)} ·{' '}
                            {formatTimestamp(snapshot.at)}
                          </span>
                        </span>
                        <span className="md-row-side">
                          {issues.length === 0 ? <Badge tone="soft">整合</Badge> : <Badge tone="warn">要確認</Badge>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        }
        detail={
          selected ? (
            <div className="md-detail-stack">
              <Panel
                title={selected.label}
                subtitle={`${formatTimestamp(selected.at)} · id: ${selected.id}`}
                testId="snapshot-detail"
                actions={
                  <>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setRenaming(selected);
                        setRenameDraft(selected.label);
                      }}
                      data-testid="rename-snapshot"
                    >
                      名前を変更
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setRestoring(selected)} data-testid="restore-snapshot">
                      復元
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDeleting(selected)} data-testid="delete-snapshot">
                      削除
                    </button>
                  </>
                }
              >
                <div className="md-stat-strip">
                  <div>
                    <span>行数</span>
                    <b>{selected.rows}</b>
                  </div>
                  <div>
                    <span>変数 X</span>
                    <b>{selected.project.features.length}</b>
                  </div>
                  <div>
                    <span>チャンピオン</span>
                    <b>{selected.championLabel}</b>
                  </div>
                  <div>
                    <span>RMSE</span>
                    <b>{formatMetric(selected.championRmse)}</b>
                  </div>
                  <div>
                    <span>再学習</span>
                    <b>{selected.evolution.length} 回</b>
                  </div>
                  <div>
                    <span>評価</span>
                    <b>{selected.summary ? `第 ${selected.summary.round} 回` : 'なし'}</b>
                  </div>
                </div>

                <h3 className="md-subhead">データとモデルの整合性</h3>
                {snapshotIntegrity(selected).length === 0 ? (
                  <p className="ml-hint ok" data-testid="snapshot-integrity">
                    データ行数・変数定義・評価サマリーは保存時のまま一致しています。復元するとこの状態に戻ります。
                  </p>
                ) : (
                  <ul className="ml-warnings" data-testid="snapshot-integrity">
                    {snapshotIntegrity(selected).map((issue) => (
                      <li key={issue.message} className={issue.level === 'error' ? 'error' : ''}>{issue.message}</li>
                    ))}
                  </ul>
                )}

                <dl className="md-key-values">
                  <div>
                    <dt>目的変数</dt>
                    <dd>
                      {selected.project.target.name}
                      {selected.project.target.unit ? ` (${selected.project.target.unit})` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>判定</dt>
                    <dd>
                      {(() => {
                        const decision = selected.evolution[selected.evolution.length - 1]?.decision;
                        if (!decision) return '—';
                        return decision === 'PROMOTED' ? '昇格' : decision === 'FAILED' ? '失敗' : '前回維持';
                      })()}
                    </dd>
                  </div>
                  <div>
                    <dt>プロジェクト id</dt>
                    <dd className="mono">{selected.projectId}</dd>
                  </div>
                </dl>

                <p className="ml-hint">
                  復元すると、データセット・変数定義・評価サマリーが保存時の状態に戻ります。モデル本体は保存していないため、予測には再学習が必要です。
                </p>
              </Panel>
            </div>
          ) : undefined
        }
        empty={
          <div className="md-empty">
            <strong>スナップショットを選択してください</strong>
            <p>保存した時点のデータ・変数・評価を確認し、復元できます。</p>
          </div>
        }
      />

      {renaming ? (
        <DetailDrawer
          title="Rename Snapshot"
          subtitle={renaming.label}
          onClose={() => setRenaming(null)}
          testId="snapshot-rename-drawer"
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setRenaming(null)}>
                キャンセル
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const target = renaming;
                  setRenaming(null);
                  await renameSnapshot(target.id, renameDraft);
                }}
                data-testid="save-snapshot-name"
              >
                保存する
              </button>
            </>
          }
        >
          <div className="md-form-grid">
            <label>
              <span>ラベル</span>
              <input value={renameDraft} onChange={(event) => setRenameDraft(event.target.value)} data-testid="snapshot-name" />
            </label>
          </div>
        </DetailDrawer>
      ) : null}

      {restoring ? (
        <ConfirmDialog
          title="Restore Snapshot"
          body={
            <p>
              「{restoring.label}」の状態（{restoring.rows} 行・{restoring.project.features.length} 変数）に戻します。現在のデータセットと評価は置き換わります。
            </p>
          }
          confirmLabel="復元する"
          onCancel={() => setRestoring(null)}
          onConfirm={() => {
            const target = restoring;
            setRestoring(null);
            void restoreSnapshot(target.id);
          }}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="Delete Snapshot"
          body={<p>「{deleting.label}」を削除します。この操作は取り消せません。</p>}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const target = deleting;
            setDeleting(null);
            void deleteSnapshot(target.id);
            notify('スナップショットを削除しました。');
            if (selectedId === target.id) setSelectedId(null);
          }}
        />
      ) : null}
    </div>
  );
}
