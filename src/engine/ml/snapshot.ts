/**
 * WO-02 Snapshot integrity.
 *
 * A snapshot stores the project (schema + rows) and the evaluation summary
 * together. They were written in one transaction, so a mismatch means the record
 * was altered afterwards — worth surfacing before a restore overwrites the
 * current project.
 */

import type { Snapshot } from './types';

export interface SnapshotIssue {
  level: 'error' | 'warning';
  message: string;
}

export function snapshotIntegrity(snapshot: Snapshot): SnapshotIssue[] {
  const issues: SnapshotIssue[] = [];
  if (snapshot.rows !== snapshot.project.rows.length) {
    issues.push({
      level: 'error',
      message: `保存時の行数 ${snapshot.rows} と、スナップショット内のデータ ${snapshot.project.rows.length} 行が一致しません。`,
    });
  }
  if (snapshot.project.features.length === 0) {
    issues.push({ level: 'error', message: '変数定義がありません。' });
  }
  if (snapshot.championRmse !== null && !Number.isFinite(snapshot.championRmse)) {
    issues.push({ level: 'error', message: 'チャンピオンの RMSE が不正です。' });
  }
  if (snapshot.summary) {
    const operational = snapshot.summary.operational;
    if (operational && operational.label !== snapshot.championLabel) {
      issues.push({ level: 'error', message: '評価サマリーのチャンピオン名と見出しが一致しません。' });
    }
    if (snapshot.summary.rows !== snapshot.rows) {
      issues.push({
        level: 'warning',
        message: `評価サマリーは ${snapshot.summary.rows} 行で学習されています（保存時 ${snapshot.rows} 行）。`,
      });
    }
  } else if (snapshot.championLabel !== '未学習') {
    issues.push({ level: 'warning', message: 'チャンピオン名はあるのに評価サマリーがありません。' });
  }
  const batch = snapshot.project.rows.reduce((max, row) => Math.max(max, row.batch), 0);
  if (batch < 0) issues.push({ level: 'warning', message: 'batch 番号が不正です。' });
  return issues;
}
