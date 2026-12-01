import { useState } from 'react';
import { Modal } from './ui';
import { useMl } from '../state/MlProvider';

/**
 * WO-03 — Global Settings.
 *
 * The toolbar keeps six things only: drawer toggle, product identity, active
 * project, theme, AI connection and this panel. Everything that used to hang off
 * the kebab menu (storage, reset, links) lives here.
 */
export function GlobalSettings(props: {
  onClose: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenConnection: () => void;
}) {
  const { storageLabel, retrainPolicy, setRetrainPolicy, resetAll, project, projects } = useMl();
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <Modal
      title="Global Settings"
      titleJp="全体設定"
      onClose={props.onClose}
      className="md-settings"
      testId="global-settings"
      footer={
        <button type="button" className="btn" onClick={props.onClose} data-testid="settings-close">
          閉じる
        </button>
      }
    >
      <h3>表示</h3>
      <div className="md-setting-row">
        <div>
          <b>テーマ</b>
          <p>白磁（ライト）と墨影（ダーク）を切り替えます。</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={props.onToggleTheme} data-testid="settings-theme">
          {props.theme === 'dark' ? '白磁に切り替え' : '墨影に切り替え'}
        </button>
      </div>

      <h3>保存</h3>
      <div className="md-setting-row">
        <div>
          <b>保存先</b>
          <p>{storageLabel}</p>
        </div>
      </div>
      <div className="md-setting-row">
        <div>
          <b>データ変更後の再学習</b>
          <p>
            実測行の追加・修正・削除のあと、自動で再学習するかどうか。手動の場合でも学習画面から実行できます。
          </p>
        </div>
        <div className="seg" role="group" aria-label="再学習ポリシー">
          <button
            type="button"
            aria-pressed={retrainPolicy === 'auto'}
            onClick={() => void setRetrainPolicy('auto')}
            data-testid="policy-auto"
          >
            自動
          </button>
          <button
            type="button"
            aria-pressed={retrainPolicy === 'manual'}
            onClick={() => void setRetrainPolicy('manual')}
            data-testid="policy-manual"
          >
            手動
          </button>
        </div>
      </div>

      <h3>接続</h3>
      <div className="md-setting-row">
        <div>
          <b>AI 接続</b>
          <p>任意。未接続でもローカル解析が同じ画面で答えます。</p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            props.onClose();
            props.onOpenConnection();
          }}
          data-testid="settings-connection"
        >
          接続設定
        </button>
      </div>

      <h3>危険な操作</h3>
      <div className="md-setting-row">
        <div>
          <b>保存データを初期化</b>
          <p>
            全 {projects.length} プロジェクトのデータ・モデル・学習履歴を消し、サンプルプロジェクトだけを作り直します。
            {project ? ` 現在開いているのは「${project.name}」です。` : ''}
          </p>
        </div>
        {confirmReset ? (
          <span className="md-inline-confirm">
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => {
                setConfirmReset(false);
                props.onClose();
                void resetAll();
              }}
              data-testid="confirm-accept"
            >
              初期化する
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmReset(false)}>
              やめる
            </button>
          </span>
        ) : (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirmReset(true)} data-testid="reset-data">
            初期化…
          </button>
        )}
      </div>

      <h3>HD2Lab</h3>
      <ul className="md-settings-links">
        <li>
          <a href="https://hyangdan2.github.io/" target="_blank" rel="noreferrer">
            HD2Lab Web-HQ
          </a>
        </li>
        <li>
          <a href="https://hyangdan2.github.io/ApplicationHub/" target="_blank" rel="noreferrer">
            ApplicationHub
          </a>
        </li>
        <li>
          <a href="https://github.com/HyangDan2/ADOP0002" target="_blank" rel="noreferrer">
            GitHub リポジトリ
          </a>
        </li>
      </ul>
      <p className="ml-foot-note">HD2Lab 白花館 — Auto-ML Modeling Studio · Phase 2 UAT Correction</p>
    </Modal>
  );
}
