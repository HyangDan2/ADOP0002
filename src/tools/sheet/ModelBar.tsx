import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useModel } from '../../state/ModelProvider';
import { timeAgo } from '../../lib/format';
import { DraftInput } from './cells';
import { ExportDialog, ImportDialog } from './TransferDialogs';
import { HistoryDialog } from './HistoryDialog';

const SAVE_LABEL: Record<string, string> = {
  idle: '待機',
  dirty: '未保存の変更',
  saving: '保存中…',
  saved: '保存済み',
  error: '保存できません',
};

function Menu(props: {
  label: string;
  title: string;
  children: ReactNode;
  icon?: ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="menu-wrap" ref={ref}>
      <button
        type="button"
        className="btn btn-sm"
        aria-expanded={open}
        aria-haspopup="menu"
        title={props.title}
        onClick={() => setOpen((value) => !value)}
        data-testid={props.testId}
      >
        {props.icon}
        <span className="chip-label">{props.label}</span>
        <span aria-hidden="true" className="caret">
          ▾
        </span>
      </button>
      {open ? (
        <div className="menu" role="menu" onClick={() => setOpen(false)}>
          {props.children}
        </div>
      ) : null}
    </div>
  );
}

export function ModelBar() {
  const {
    model,
    models,
    saveState,
    saveError,
    storageLabel,
    selectModel,
    duplicateCurrent,
    createBlank,
    createFromSample,
    removeModel,
    update,
  } = useModel();
  const [dialog, setDialog] = useState<'export' | 'import' | 'history' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!model) return null;

  return (
    <div className="model-bar">
      <div className="model-identity">
        <span className="model-label">モデル</span>
        <DraftInput
          value={model.name}
          ariaLabel="モデル名"
          className="model-name-input"
          onCommit={(next) => {
            const name = next.trim();
            if (name) update((current) => ({ ...current, name }));
          }}
          testId="model-name"
        />
        <span className={`save-state ${saveState === 'saved' ? 'ok' : saveState === 'error' ? 'err' : ''}`} title={saveError ?? storageLabel}>
          <span className={`save-dot ${saveState}`} aria-hidden="true" />
          {SAVE_LABEL[saveState]}
          {saveState === 'saved' ? ` · ${timeAgo(model.updatedAt)}` : ''}
        </span>
      </div>

      <div className="model-actions">
        <label className="model-select">
          <span className="visually-hidden">モデルを切り替え</span>
          <select
            value={model.id}
            aria-label="モデルを切り替え"
            onChange={(event) => void selectModel(event.target.value)}
            data-testid="model-select"
          >
            {models.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}（{entry.itemCount} 品目）
              </option>
            ))}
          </select>
        </label>

        <Menu
          label="新規"
          title="新しいモデル / サンプルを追加"
          icon={
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 5v14M5 12h14" strokeLinecap="round" />
            </svg>
          }
          testId="new-model-menu"
        >
          <button type="button" role="menuitem" onClick={() => void createBlank()}>
            <span className="menu-jp">白紙</span>
            <span>空のモデル</span>
          </button>
          <button type="button" role="menuitem" onClick={() => void createFromSample('saas')}>
            <span className="menu-jp">SaaS</span>
            <span>Cloud SaaS AI プラットフォーム</span>
          </button>
          <button type="button" role="menuitem" onClick={() => void createFromSample('hardware')}>
            <span className="menu-jp">BOM</span>
            <span>精密光学ユニット</span>
          </button>
          <div className="menu-sep" />
          <button type="button" role="menuitem" onClick={() => void duplicateCurrent()}>
            <span className="menu-jp">複製</span>
            <span>このモデルを複製</span>
          </button>
        </Menu>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setDialog('import')}
          title="JSON を読み込む"
          data-testid="import-button"
        >
          <span className="chip-label">読込</span>
          <span className="chip-short">読</span>
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setDialog('export')}
          title="JSON / CSV / Excel を書き出す"
          data-testid="export-button"
        >
          <span className="chip-label">書出</span>
          <span className="chip-short">書</span>
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setDialog('history')}
          title="スナップショット履歴"
          data-testid="history-button"
        >
          <span className="chip-label">履歴</span>
          <span className="chip-short">履</span>
        </button>

        <Menu label="その他" title="モデルの管理" testId="model-more-menu">
          <div className="menu-group">モデル</div>
          {confirmDelete ? (
            <button
              type="button"
              role="menuitem"
              className="menu-danger"
              onClick={() => {
                setConfirmDelete(false);
                void removeModel(model.id);
              }}
            >
              <span className="menu-jp">削除</span>
              <span>本当に削除する（{model.name}）</span>
            </button>
          ) : (
            <button type="button" role="menuitem" className="menu-danger" onClick={() => setConfirmDelete(true)}>
              <span className="menu-jp">削除</span>
              <span>このモデルを削除</span>
            </button>
          )}
          {confirmDelete ? (
            <button type="button" role="menuitem" onClick={() => setConfirmDelete(false)}>
              <span className="menu-jp">取消</span>
              <span>削除をやめる</span>
            </button>
          ) : null}
          <div className="menu-sep" />
          <div className="menu-group">保存</div>
          <div className="menu-note">保存先: {storageLabel}</div>
        </Menu>
      </div>

      {dialog === 'export' ? <ExportDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'import' ? <ImportDialog onClose={() => setDialog(null)} /> : null}
      {dialog === 'history' ? <HistoryDialog onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
