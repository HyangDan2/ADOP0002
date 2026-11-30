import { useState } from 'react';
import { useModel } from '../../state/ModelProvider';
import { Modal } from '../../components/ui';
import { formatMoney, formatTimestamp, timeAgo } from '../../lib/format';

/** Snapshot history: manual checkpoints plus the automatic pre-import / pre-restore saves. */
export function HistoryDialog({ onClose }: { onClose: () => void }) {
  const { snapshots, takeSnapshot, restoreSnapshot, removeSnapshot, model, storageLabel } = useModel();
  const [label, setLabel] = useState('');
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);

  return (
    <Modal title="履歴（スナップショット）" titleJp="履歴" onClose={onClose} className="history-modal" testId="history-dialog">
      <p className="dialog-lead">
        モデル全体の控えを最大 12 件まで保持します。復元の直前にも現在の状態を自動で控えるので、やり直しができます。保存先: {storageLabel}
      </p>

      <div className="history-take">
        <input
          type="text"
          value={label}
          placeholder="メモ（任意）: 例 見積提出前"
          aria-label="スナップショットのメモ"
          onChange={(event) => setLabel(event.target.value)}
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            void takeSnapshot(label);
            setLabel('');
          }}
        >
          いまの状態を控える
        </button>
      </div>

      {snapshots.length === 0 ? (
        <p className="history-empty">まだスナップショットはありません。編集の区切りで控えておくと安全です。</p>
      ) : (
        <ul className="history-list">
          {snapshots.map((snapshot) => {
            const current = snapshot.modelId === model?.id;
            return (
              <li key={snapshot.id} className="history-item">
                <div className="history-main">
                  <strong>{snapshot.label}</strong>
                  <span className="history-meta">
                    {formatTimestamp(snapshot.at)} · {timeAgo(snapshot.at)} · {snapshot.itemCount} 品目
                    {snapshot.grandTotal !== undefined ? ` · ${formatMoney(snapshot.grandTotal, snapshot.currency)}` : ''}
                  </span>
                </div>
                <div className="history-actions">
                  {confirmRestore === snapshot.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => {
                          void restoreSnapshot(snapshot.id);
                          setConfirmRestore(null);
                          onClose();
                        }}
                      >
                        復元する
                      </button>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmRestore(null)}>
                        やめる
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!current}
                        onClick={() => setConfirmRestore(snapshot.id)}
                      >
                        復元
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="このスナップショットを削除"
                        onClick={() => void removeSnapshot(snapshot.id)}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
                        </svg>
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="dialog-note">スナップショットはこのブラウザの保存領域にだけ残ります。書き出すと JSON として持ち出せます。</p>
    </Modal>
  );
}
