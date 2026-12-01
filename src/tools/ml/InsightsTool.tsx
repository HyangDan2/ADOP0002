import { useEffect, useMemo, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { Panel, formatMetric } from './shared';
import { analyzeMlRun, type MlInsight } from '../../engine/ml/insight';
import { analyzeMlWithGateway } from '../../adapters/mlAi';
import { loadAiSettings, profileFor, sessionApiKey } from '../../adapters/aiAdapter';
import { downloadBlob, downloadText } from '../../lib/modelExport';
import { formatTimestamp } from '../../lib/format';
import { exportDatasetCsv, exportLeaderboardCsv, exportMlXlsx, exportRunJson, mlFileStem } from '../../lib/mlExport';

const KIND_LABEL: Record<MlInsight['kind'], string> = {
  champion: 'チャンピオン',
  family: '系統比較',
  residual: '残差',
  features: '特徴量',
  retraining: '再学習',
  data: 'データ',
};

export function InsightsTool(props: { onOpenConnection: () => void }) {
  const { project, run, evolution, snapshots, saveSnapshot, restoreSnapshot, deleteSnapshot } = useMl();
  const [insights, setInsights] = useState<MlInsight[]>([]);
  const [origin, setOrigin] = useState<'local-ml' | 'ai'>('local-ml');
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [exporting, setExporting] = useState(false);

  const local = useMemo(() => (run && project ? analyzeMlRun(run, project, evolution) : []), [run, project, evolution]);

  useEffect(() => {
    setInsights(local);
    setOrigin('local-ml');
    setFallbackReason(null);
  }, [local]);

  const settings = loadAiSettings();
  const localOnly = settings.provider === 'local' || !settings.enabled;
  const engine = localOnly
    ? 'ローカル解析'
    : `${profileFor(settings.provider)?.label ?? settings.provider}${sessionApiKey.present() ? '' : '（キー未入力）'}`;

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const analyzeWithAi = async () => {
    if (!run) return;
    setBusy(true);
    try {
      const result = await analyzeMlWithGateway(run, project, evolution);
      setInsights(result.insights);
      setOrigin(result.origin);
      setFallbackReason(result.fallbackReason ?? null);
    } finally {
      setBusy(false);
    }
  };

  const exportXlsx = async () => {
    setExporting(true);
    try {
      const blob = await exportMlXlsx(project, run, evolution);
      downloadBlob(blob, `${mlFileStem(project)}.xlsx`);
    } finally {
      setExporting(false);
    }
  };

  const stem = mlFileStem(project);

  return (
    <div className="tool-body ml-insights">
      <Panel
        title="AI ゲートウェイ分析"
        subtitle="実際の評価結果（指標・残差・寄与・再学習差分）だけを根拠に解釈します。生の実測行は送信しません。"
        actions={
          <>
            <Badge tone="soft">{engine}</Badge>
            <button type="button" className="btn btn-sm" onClick={props.onOpenConnection} data-testid="open-connection">
              接続設定
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void analyzeWithAi()} disabled={busy || !run} data-testid="analyze-ai">
              {busy ? '分析中…' : 'AI で分析'}
            </button>
          </>
        }
        testId="insights-panel"
      >
        {!run ? (
          <p className="ml-hint">学習を実行すると、評価結果にもとづくインサイトがここに並びます。</p>
        ) : null}
        {fallbackReason ? (
          <p className="ml-fallback" data-testid="ai-fallback" role="status">
            {fallbackReason}
          </p>
        ) : localOnly && run ? (
          <p className="ml-hint" data-testid="local-mode-hint">
            AI 接続は未設定です。「AI で分析」を押すと、結果の数値だけを使ったローカル解析を表示します。
          </p>
        ) : null}
        <div className="ml-origin-line">
          <Badge tone={origin === 'ai' ? 'accent' : 'soft'}>
            {origin === 'ai' ? 'AI の回答' : 'ローカル解析'}
          </Badge>
          <span>{insights.length} 件のインサイト</span>
        </div>
        <ul className="ml-insight-list" data-testid="insight-list">
          {insights.map((insight) => (
            <li key={insight.id} className={`ml-insight ${insight.kind}`}>
              <div className="ml-insight-head">
                <span className="ml-insight-kind">{KIND_LABEL[insight.kind]}</span>
                <b>{insight.title}</b>
                <span className="ml-insight-confidence">確度 {Math.round(insight.confidence * 100)}%</span>
              </div>
              <p>{insight.detail}</p>
              {insight.evidence.length > 0 ? (
                <ul className="ml-insight-evidence">
                  {insight.evidence.map((line) => (
                    <li key={line}>
                      <code>{line}</code>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      </Panel>

      <div className="ml-data-grid">
        <Panel title="エクスポート" subtitle="画面に出ている数値だけを、そのままファイルにします。">
          <div className="ml-export-list">
            <button
              type="button"
              className="btn"
              onClick={() => downloadText(exportRunJson(project, run, evolution), `${stem}.json`, 'application/json')}
              data-testid="export-json"
            >
              JSON（プロジェクト + 評価 + 履歴 + データ）
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => downloadText(exportLeaderboardCsv(run), `${stem}_leaderboard.csv`, 'text/csv')}
              data-testid="export-csv"
            >
              CSV（リーダーボード）
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => downloadText(exportDatasetCsv(project), `${stem}_dataset.csv`, 'text/csv')}
              data-testid="export-dataset-csv"
            >
              CSV（実測データセット）
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void exportXlsx()} disabled={exporting} data-testid="export-xlsx">
              {exporting ? 'XLSX を作成中…' : 'XLSX（概要 / リーダーボード / 再学習履歴）'}
            </button>
          </div>
          <p className="ml-hint">
            モデル本体（木構造や係数）は再学習で再現できるため出力に含めません。評価指標・分割 seed・履歴が監査の対象です。
          </p>
        </Panel>

        <Panel title="スナップショット" subtitle="いまのプロジェクトと評価サマリーを保存し、あとで復元できます。">
          <div className="ml-snapshot-take">
            <input
              value={snapshotLabel}
              onChange={(event) => setSnapshotLabel(event.target.value)}
              placeholder="ラベル（任意）"
              aria-label="スナップショットのラベル"
              data-testid="snapshot-label"
            />
            <button
              type="button"
              className="btn"
              onClick={() => {
                void saveSnapshot(snapshotLabel);
                setSnapshotLabel('');
              }}
              data-testid="save-snapshot"
            >
              保存
            </button>
          </div>
          {snapshots.length === 0 ? (
            <p className="ml-hint">まだスナップショットはありません。</p>
          ) : (
            <ul className="ml-snapshot-list">
              {snapshots.map((snapshot) => (
                <li key={snapshot.id}>
                  <div>
                    <b>{snapshot.label}</b>
                    <span className="ml-sub">
                      {snapshot.rows} 行 · {snapshot.championLabel} · RMSE {formatMetric(snapshot.championRmse)} ·{' '}
                      {formatTimestamp(snapshot.at)}
                    </span>
                  </div>
                  <div className="ml-snapshot-actions">
                    <button type="button" className="btn btn-sm" onClick={() => void restoreSnapshot(snapshot.id)}>
                      復元
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => void deleteSnapshot(snapshot.id)}>
                      削除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {evolution.length > 0 ? (
        <Panel title="再学習の記録" subtitle="判定・差分・理由をそのまま残しています。">
          <div className="ml-table-scroll">
            <table className="ml-table">
              <thead>
                <tr>
                  <th>回</th>
                  <th className="num">行数</th>
                  <th>判定</th>
                  <th>候補 → チャンピオン</th>
                  <th className="num">RMSE</th>
                  <th className="num">差分</th>
                  <th>理由</th>
                </tr>
              </thead>
              <tbody>
                {[...evolution]
                  .sort((a, b) => b.round - a.round)
                  .map((entry) => (
                    <tr key={entry.id}>
                      <td className="num">{entry.round}</td>
                      <td className="num">{entry.rows}</td>
                      <td>
                        <Badge tone={entry.decision === 'PROMOTED' ? 'accent' : entry.decision === 'FAILED' ? 'danger' : 'warn'}>
                          {entry.decision}
                        </Badge>
                      </td>
                      <td>
                        {entry.candidateLabel} → <b>{entry.championLabel}</b>
                      </td>
                      <td className="num">{formatMetric(entry.championRmse)}</td>
                      <td className="num">{entry.deltaPercent === null ? '—' : `${entry.deltaPercent.toFixed(2)}%`}</td>
                      <td className="ml-reason-cell">{entry.reason}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
