import { useRef, useState } from 'react';
import { useModel } from '../../state/ModelProvider';
import { Modal } from '../../components/ui';
import { compareScenarios } from '../../engine/cost/engine';
import {
  downloadBlob,
  downloadText,
  exportCsv,
  exportJson,
  exportXlsx,
  fileStem,
} from '../../lib/modelExport';
import type { ModelParseResult } from '../../lib/modelSchema';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { model, evaluation, notify } = useModel();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!model || !evaluation) return null;
  const stem = fileStem(model);

  const exportXlsxFile = async () => {
    setBusy('xlsx');
    setError(null);
    try {
      const blob = await exportXlsx(model, evaluation, compareScenarios(model));
      downloadBlob(blob, `${stem}.xlsx`);
      notify('Excel ブックを書き出しました。');
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '書き出しに失敗しました。');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal title="書き出し" titleJp="書出" onClose={onClose} className="export-modal" testId="export-dialog">
      <p className="dialog-lead">
        いま画面に出ている数値をそのまま書き出します。数式は文字列として併記し、金額は数値セルのまま残します。
      </p>
      <div className="export-list">
        <div className="export-row">
          <div className="export-info">
            <span className="export-label">JSON</span>
            <span className="export-desc">モデル全体。白花館に読み戻せます（カテゴリ・定数・シナリオを含む）。</span>
            <span className="export-file">{stem}.json</span>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => {
              downloadText(exportJson(model), `${stem}.json`, 'application/json');
              notify('JSON を書き出しました。');
              onClose();
            }}
          >
            書き出す
          </button>
        </div>
        <div className="export-row">
          <div className="export-info">
            <span className="export-label">CSV</span>
            <span className="export-desc">カテゴリ・品目・数量・単価・金額・構成比・数式・メモ。表計算ソフト向け。</span>
            <span className="export-file">{stem}.csv</span>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => {
              downloadText(exportCsv(model, evaluation), `${stem}.csv`, 'text/csv;charset=utf-8');
              notify('CSV を書き出しました。');
              onClose();
            }}
          >
            書き出す
          </button>
        </div>
        <div className="export-row">
          <div className="export-info">
            <span className="export-label">Excel (.xlsx)</span>
            <span className="export-desc">「原価シート」と「シナリオ比較」の 2 シート。ヘッダーは凍結されます。</span>
            <span className="export-file">{stem}.xlsx</span>
          </div>
          <button type="button" className="btn" disabled={busy === 'xlsx'} onClick={() => void exportXlsxFile()}>
            {busy === 'xlsx' ? '作成中…' : '書き出す'}
          </button>
        </div>
      </div>
      {error ? (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="dialog-note">書き出しはブラウザ内で完結します。ファイルがどこかへ送られることはありません。</p>
    </Modal>
  );
}

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { importModel, notify } = useModel();
  const [text, setText] = useState('');
  const [result, setResult] = useState<ModelParseResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    if (!text.trim()) {
      setResult({ ok: false, errors: ['JSON を貼り付けるか、ファイルを選んでください。'], warnings: [] });
      return;
    }
    setBusy(true);
    try {
      const parsed = await importModel(text);
      setResult(parsed);
      if (parsed.ok) {
        notify('モデルを読み込みました。');
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="読み込み" titleJp="読込" onClose={onClose} className="import-modal" testId="import-dialog">
      <p className="dialog-lead">
        白花館の JSON、またはこのアプリが書き出した JSON を読み込みます。読み込み前に現在のモデルは自動でスナップショットに残ります。
      </p>
      <div className="import-pick">
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          aria-label="JSON ファイルを選択"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setFileName(file.name);
            void file.text().then((value) => setText(value));
          }}
        />
        {fileName ? <span className="import-file">{fileName}</span> : null}
      </div>
      <label className="import-textarea">
        <span>JSON</span>
        <textarea
          value={text}
          spellCheck={false}
          rows={10}
          placeholder='{"kind":"adop0002.cost-model","version":1,"model":{…}}'
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {result && !result.ok ? (
        <div className="dialog-error" role="alert">
          <strong>読み込めませんでした</strong>
          <ul>
            {result.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {result?.ok && result.warnings.length > 0 ? (
        <div className="dialog-warn" role="status">
          <strong>読み込み時の補正</strong>
          <ul>
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="dialog-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          閉じる
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void load()}>
          {busy ? '読み込み中…' : '読み込む'}
        </button>
      </div>
    </Modal>
  );
}
