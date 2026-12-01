/**
 * UAT P3 display-consistency fixes, engine half.
 *
 * F-01 — the champion card and the leaderboard must not quote two different
 *        RMSEs for "the champion" without saying which model each is.
 * F-02 — the insight's "2σ 超" count must be taken over every residual, so it
 *        agrees with the VIS-05 tile instead of capping at the evidence list.
 */

import { describe, expect, it } from 'vitest';
import { analyzeMlRun, championComparison, residualDiagnostics } from '../../src/engine/ml/insight';
import { stdDev } from '../../src/engine/ml/metrics';
import { createSampleProject } from '../../src/engine/ml/sample';
import type { Metrics } from '../../src/engine/ml/types';
import { makeRun } from './fixtures';

const project = createSampleProject(20261130);

/** A previous champion kept in service, re-scored lower than this round's best. */
const retainedOperational: Metrics = { n: 20, mae: 1100, rmse: 1568, r2: 0.988 };

describe('F-01 — operational champion vs this round\'s candidate', () => {
  const run = makeRun({
    residuals: [...Array(16).fill(0), 10, -10, 11, -11],
    operationalTest: retainedOperational,
    retained: true,
    candidateRmse: 2442,
  });

  it('keeps the two scores apart in one comparison object', () => {
    const comparison = championComparison(run);
    expect(comparison.operational?.label).toBe('勾配ブースティング');
    expect(comparison.operational?.retained).toBe(true);
    expect(comparison.operational?.test?.rmse).toBe(1568);
    expect(comparison.candidate?.rmse).toBe(2442);
    expect(comparison.retrainedChampion?.test.rmse).toBe(2442);
    expect(comparison.diverges).toBe(true);
  });

  it('states the operational score as the champion, and names the candidate as a candidate', () => {
    const insight = analyzeMlRun(run, project).find((entry) => entry.kind === 'champion');
    expect(insight).toBeDefined();
    expect(insight!.title).toContain('現行チャンピオンを維持');
    expect(insight!.title).toContain('勾配ブースティング');
    // The model in service is quoted first…
    expect(insight!.detail).toContain('運用モデル');
    expect(insight!.detail).toContain('1,568');
    // …and the retrained copy of the same algorithm is never presented as it.
    expect(insight!.detail).toContain('今回の最良候補');
    expect(insight!.detail).toContain('2,442');
    expect(insight!.detail).toContain('別のモデル');
    expect(insight!.evidence[0]).toContain('運用モデル');
    expect(insight!.evidence.join(' ')).toContain('今回再学習');
  });

  it('has nothing to disambiguate when the round promoted its own candidate', () => {
    const promoted = makeRun({
      residuals: [...Array(16).fill(0), 10, -10, 11, -11],
      operationalTest: { n: 20, mae: 2100, rmse: 2442, r2: 0.971 },
      retained: false,
      candidateRmse: 2442,
    });
    const comparison = championComparison(promoted);
    expect(comparison.diverges).toBe(false);
    const insight = analyzeMlRun(promoted, project).find((entry) => entry.kind === 'champion');
    expect(insight!.title).toContain('チャンピオン');
    expect(insight!.title).not.toContain('維持');
    expect(insight!.detail).toContain('今回の学習では');
    expect(insight!.detail).not.toContain('今回の最良候補');
  });
});

describe('F-02 — 2σ outlier count covers every residual', () => {
  const residuals = [...Array(16).fill(0), 10, -10, 11, -11];
  const run = makeRun({ residuals, operationalTest: retainedOperational, retained: true });
  const sigma = stdDev(residuals);
  const expected = residuals.filter((value) => Math.abs(value) > sigma * 2).length;

  it('counts more than the three rows kept as evidence', () => {
    expect(expected).toBeGreaterThan(3);
    const diagnostics = residualDiagnostics(run);
    expect(diagnostics).not.toBeNull();
    expect(diagnostics!.outlierCount2sd).toBe(expected);
    // Evidence stays short; only the count is complete.
    expect(diagnostics!.outliers).toHaveLength(3);
  });

  it('uses that count in the insight sentence', () => {
    const insight = analyzeMlRun(run, project).find((entry) => entry.kind === 'residual');
    expect(insight).toBeDefined();
    expect(insight!.detail).toContain(`外れ残差は ${expected} 件`);
    expect(insight!.detail).not.toContain('外れ残差は 3 件');
  });

  it('matches the VIS-05 tile definition', () => {
    // Same formula the diagnostics view uses: |residual| > 2 × sdResidual.
    const diagnostics = residualDiagnostics(run)!;
    const tile = diagnostics.residuals.filter((value) => Math.abs(value) > 2 * diagnostics.sdResidual).length;
    expect(diagnostics.outlierCount2sd).toBe(tile);
  });
});
