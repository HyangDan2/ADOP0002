import { useMemo, useState } from 'react';
import { useMl } from '../../state/MlProvider';
import { Badge } from '../../components/ui';
import { ConfirmDialog, MasterDetail } from '../../components/MasterDetail';
import { Panel, formatMetric, formatSigned } from './shared';
import { formatTimestamp } from '../../lib/format';

/**
 * WO-02 Training History — what each round used and what it decided.
 *
 * Results are read-only by design. A round that the current evaluation summary
 * or the operating champion depends on cannot be deleted; the guard explains why
 * instead of failing silently.
 */
const WIDE_QUERY = 901;
const isWide = () => typeof window === 'undefined' || window.innerWidth >= WIDE_QUERY;

export function HistoryTool() {
  const { project, trainingRecords, registry, summary, deleteTrainingRecord, notify } = useMl();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);

  const records = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return trainingRecords;
    return trainingRecords.filter(
      (record) =>
        String(record.round).includes(needle) ||
        record.championLabel.toLowerCase().includes(needle) ||
        record.note.toLowerCase().includes(needle) ||
        record.decision.toLowerCase().includes(needle),
    );
  }, [trainingRecords, query]);

  const selected = selectedId
    ? trainingRecords.find((record) => record.id === selectedId) ?? null
    : isWide()
      ? records[0] ?? null
      : null;

  if (!project) {
    return (
      <div className="tool-body">
        <div className="loading-pane">プロジェクトを読み込んでいます…</div>
      </div>
    );
  }

  const blocked = (record: (typeof trainingRecords)[number]): string | null => {
    if (record.runId === summary?.runId) return '現在の評価サマリーが参照している学習回です。';
    if (registry.championVersionId && record.versionIds.includes(registry.championVersionId)) {
      return '運用チャンピオンのモデルを参照しています。';
    }
    return null;
  };

  return (
    <div className="tool-body ml-history">
      <MasterDetail
        testId="history-master-detail"
        hasSelection={Boolean(selected)}
        onBack={() => setSelectedId(null)}
        backLabel="学習履歴へ"
        master={
          <Panel
            title="Training History"
            subtitle={`${records.length} 回 · 学習設定と評価結果は書き換えできません`}
            testId="history-list-panel"
          >
            <div className="md-toolbar">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="回・チャンピオン・判定で検索"
                aria-label="学習履歴を検索"
                data-testid="history-search"
              />
            </div>
            {records.length === 0 ? (
              <p className="ml-hint">まだ学習履歴がありません。学習画面で実行すると、ここに記録されます。</p>
            ) : (
              <ul className="md-list" data-testid="history-rows">
                {records.map((record) => (
                  <li key={record.id}>
                    <button
                      type="button"
                      className={`md-row ${selected?.id === record.id ? 'active' : ''}`}
                      onClick={() => setSelectedId(record.id)}
                      aria-current={selected?.id === record.id}
                      data-testid={`history-row-${record.round}`}
                    >
                      <span className="md-row-main">
                        <b>
                          第 {record.round} 回 · {record.championLabel}
                        </b>
                        <em>
                          {record.rows} 行 · {record.note} · {formatTimestamp(record.at)}
                        </em>
                      </span>
                      <span className="md-row-side">
                        <i>RMSE {formatMetric(record.championRmse)}</i>
                        <Badge tone={record.decision === 'PROMOTED' ? 'accent' : record.decision === 'FAILED' ? 'danger' : 'warn'}>
                          {record.decision === 'PROMOTED' ? '昇格' : record.decision === 'FAILED' ? '失敗' : '前回維持'}
                        </Badge>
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
                title={`Round ${selected.round}`}
                subtitle={`${formatTimestamp(selected.at)} · ${selected.note}`}
                testId="history-detail"
                actions={
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setDeleting(selected.id)}
                    disabled={Boolean(blocked(selected))}
                    title={blocked(selected) ?? 'この学習記録を削除します'}
                    data-testid="delete-history"
                  >
                    記録を削除
                  </button>
                }
              >
                {blocked(selected) ? (
                  <p className="dialog-warn" data-testid="history-protected">
                    この記録は削除できません: {blocked(selected)}
                  </p>
                ) : null}
                <div className="md-stat-strip">
                  <div>
                    <span>判定</span>
                    <b>{selected.decision === 'PROMOTED' ? '昇格' : selected.decision === 'FAILED' ? '失敗' : '前回維持'}</b>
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
                    <span>学習行</span>
                    <b>{selected.rows}</b>
                  </div>
                  <div>
                    <span>時間</span>
                    <b>{formatMetric(selected.elapsedMs, 0)} ms</b>
                  </div>
                  <div>
                    <span>生成モデル</span>
                    <b>{selected.versionIds.length}</b>
                  </div>
                </div>

                <dl className="md-key-values">
                  <div>
                    <dt>CV 分割</dt>
                    <dd>{selected.folds}</dd>
                  </div>
                  <div>
                    <dt>holdout</dt>
                    <dd>{Math.round(selected.holdout * 100)}%</dd>
                  </div>
                  <div>
                    <dt>seed</dt>
                    <dd>{selected.seed}</dd>
                  </div>
                  <div>
                    <dt>変数 / 符号化</dt>
                    <dd>
                      {selected.featureCount} / {selected.encodedWidth}
                    </dd>
                  </div>
                  <div>
                    <dt>run</dt>
                    <dd className="mono">{selected.runId}</dd>
                  </div>
                </dl>

                {selected.warnings.length > 0 ? (
                  <ul className="ml-warnings">
                    {selected.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                ) : null}

                <h3 className="md-subhead">アルゴリズム別の評価</h3>
                <div className="ml-table-scroll">
                  <table className="ml-table">
                    <thead>
                      <tr>
                        <th>アルゴリズム</th>
                        <th className="num">RMSE</th>
                        <th className="num">MAE</th>
                        <th className="num">R²</th>
                        <th className="num">CV RMSE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...selected.algorithms]
                        .sort((a, b) => (a.rmse ?? Infinity) - (b.rmse ?? Infinity))
                        .map((entry) => (
                          <tr key={entry.id} className={entry.id === selected.championId ? 'champion-row' : ''}>
                            <td>
                              <b>{entry.label}</b>
                              {entry.id === selected.championId ? <span className="ml-crown">チャンピオン</span> : null}
                            </td>
                            <td className="num">{formatMetric(entry.rmse)}</td>
                            <td className="num">{formatMetric(entry.mae)}</td>
                            <td className="num">{formatMetric(entry.r2, 3)}</td>
                            <td className="num">{formatMetric(entry.cvRmse)}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                <h3 className="md-subhead">この回が生んだモデル</h3>
                {selected.versionIds.length === 0 ? (
                  <p className="ml-hint">モデルは登録されていません（すべて失敗、または記録前のデータ）。</p>
                ) : (
                  <ul className="md-chip-list">
                    {selected.versionIds.map((id) => {
                      const version = registry.versions.find((entry) => entry.id === id);
                      if (!version) return null;
                      return (
                        <li key={id}>
                          <Badge tone={version.id === registry.championVersionId ? 'accent' : 'soft'}>
                            v{version.version} {version.label}
                          </Badge>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Panel>
            </div>
          ) : undefined
        }
        empty={
          <div className="md-empty">
            <strong>学習記録を選択してください</strong>
            <p>実行ごとの設定・評価・判定をここで読み返せます。</p>
          </div>
        }
      />

      {deleting ? (
        <ConfirmDialog
          title="Delete Training Record"
          body={
            <p>
              第 {selected?.round} 回の学習記録と、その回に生まれたアーカイブ済みモデルを削除します。データや現在の評価サマリーは変わりません。
            </p>
          }
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            const id = deleting;
            setDeleting(null);
            const result = await deleteTrainingRecord(id);
            if (!result.ok && result.error) notify(result.error);
            if (selectedId === id) setSelectedId(null);
          }}
        />
      ) : null}

      {trainingRecords.length > 0 ? (
        <p className="ml-foot-note">
          最新の判定差: {formatSigned(trainingRecords[0]?.championRmse ?? null, 1)} RMSE · 記録は最大 100 回まで保持します。
        </p>
      ) : null}
    </div>
  );
}
