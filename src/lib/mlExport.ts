/**
 * Export for the ML platform: JSON snapshot, CSV leaderboard/dataset, and a
 * three-sheet .xlsx.
 *
 * The workbook reuses the OOXML writer the cost sheet already had — real numeric
 * cells, styled headers, no formulas — so what the dashboard shows is what the
 * file carries.
 */

import JSZip from 'jszip';
import { escapeXml, sheetXml, type Cell, type SheetDefinition } from './modelExport';
import type { EvolutionEntry, MlProject, TrainingRun } from '../engine/ml/types';
import { ALGORITHM_META, FAMILY_LABEL } from '../engine/ml/types';

function csvCell(value: string | number): string {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function stamp(): string {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

export function mlFileStem(project: MlProject): string {
  const safe = project.name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 50) || 'ml-project';
  return `ADOP0002_${safe}_${stamp()}`;
}

export function exportRunJson(project: MlProject, run: TrainingRun | null, evolution: EvolutionEntry[]): string {
  const operational = run?.operational;
  return JSON.stringify(
    {
      schemaVersion: 1,
      application: 'HD2Lab 白花館 — Auto-ML Modeling Studio',
      exportedAt: new Date().toISOString(),
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        target: project.target,
        features: project.features,
        rows: project.rows.length,
        seed: project.seed,
      },
      run: run
        ? {
            id: run.id,
            at: run.at,
            round: run.round,
            rows: run.rows,
            featureCount: run.featureCount,
            encodedWidth: run.encodedWidth,
            split: {
              seed: run.split.seed,
              folds: run.split.folds,
              holdout: run.split.holdout,
              train: run.split.trainIndices.length,
              test: run.split.testIndices.length,
            },
            champion: operational
              ? {
                  algorithm: operational.algorithmId,
                  label: operational.label,
                  retained: operational.retained,
                  test: operational.test,
                  cvRmse: operational.cvRmse,
                }
              : null,
            leaderboard: run.results.map((result) => ({
              algorithm: result.id,
              label: result.label,
              family: result.family,
              status: result.status,
              encoding: result.encoding,
              params: result.params,
              test: result.test,
              cv: {
                meanRmse: result.cv.meanRmse,
                stdRmse: result.cv.stdRmse,
                meanMae: result.cv.meanMae,
                meanR2: result.cv.meanR2,
                stdR2: result.cv.stdR2,
                folds: result.cv.folds,
              },
              fitMs: result.fitMs,
              importance: result.importance,
              error: result.error ?? null,
            })),
            warnings: run.warnings,
          }
        : null,
      evolution,
      dataset: project.rows.map((row) => ({ ...row.values, [project.target.name]: row.y, source: row.source, batch: row.batch })),
    },
    null,
    2,
  );
}

export function exportLeaderboardCsv(run: TrainingRun | null): string {
  const lines: string[] = [];
  if (!run) return '\uFEFFランキング,（未学習）\r\n';
  lines.push(['順位', 'アルゴリズム', '系統', '状態', 'Test RMSE', 'Test MAE', 'Test R²', 'CV RMSE', 'CV 標準偏差', 'Train ms', '符号化'].map(csvCell).join(','));
  const ranked = [...run.results].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'ok' ? -1 : 1;
    return a.test.rmse - b.test.rmse;
  });
  ranked.forEach((result, index) => {
    lines.push(
      [
        index + 1,
        result.label,
        FAMILY_LABEL[result.family],
        result.status === 'ok' ? 'OK' : result.error ?? 'FAILED',
        Number.isFinite(result.test.rmse) ? result.test.rmse.toFixed(4) : '',
        Number.isFinite(result.test.mae) ? result.test.mae.toFixed(4) : '',
        Number.isFinite(result.test.r2) ? result.test.r2.toFixed(6) : '',
        Number.isFinite(result.cv.meanRmse) ? result.cv.meanRmse.toFixed(4) : '',
        Number.isFinite(result.cv.stdRmse) ? result.cv.stdRmse.toFixed(4) : '',
        result.fitMs.toFixed(0),
        result.encoding,
      ]
        .map(csvCell)
        .join(','),
    );
  });
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function exportDatasetCsv(project: MlProject): string {
  const header = [...project.features.map((feature) => feature.name), project.target.name, 'source', 'batch'];
  const lines = [header.map(csvCell).join(',')];
  for (const row of project.rows) {
    const cells = project.features.map((feature) => row.values[feature.id] as string | number);
    lines.push([...cells, row.y, row.source, row.batch].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3"><font><sz val="11"/><name val="Yu Gothic"/></font><font><b/><sz val="11"/><name val="Yu Gothic"/></font><font><b/><sz val="14"/><name val="Yu Gothic"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7F0E9"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"><alignment vertical="center"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export function buildMlXlsxParts(project: MlProject, run: TrainingRun | null, evolution: EvolutionEntry[]): Record<string, string> {
  const header = (labels: string[]): Cell[] => labels.map((label) => ({ value: label, style: 1 }));
  const targetUnit = project.target.unit;

  const overview: Cell[][] = [
    [{ value: 'HD2Lab 白花館 — Auto-ML Modeling Studio', style: 3 }],
    [{ value: 'プロジェクト', style: 1 }, { value: project.name }],
    [{ value: '目的変数', style: 1 }, { value: `${project.target.name}${targetUnit ? ` (${targetUnit})` : ''}` }],
    [{ value: '説明変数', style: 1 }, { value: `${project.features.length} 変数` }],
    [{ value: '実測行数', style: 1 }, { value: project.rows.length }],
    [{ value: '出力日時', style: 1 }, { value: new Date().toISOString() }],
    [],
    header(['指標', '値']),
  ];
  if (run?.operational) {
    overview.push(
      [{ value: 'チャンピオン', style: 1 }, { value: run.operational.label }],
      [{ value: '運用', style: 1 }, { value: run.operational.retained ? '前回チャンピオン維持' : '今回の最良候補' }],
      [{ value: 'Test RMSE', style: 1 }, { value: run.operational.test.rmse, style: 2 }],
      [{ value: 'Test MAE', style: 1 }, { value: run.operational.test.mae, style: 2 }],
      [{ value: 'Test R²', style: 1 }, { value: run.operational.test.r2, style: 4 }],
      [{ value: 'CV RMSE 平均', style: 1 }, { value: run.operational.cvRmse ?? 0, style: 2 }],
      [{ value: '分割', style: 1 }, { value: `seed ${run.split.seed} / ${run.split.folds} 分割 / holdout ${run.split.holdout}` }],
    );
  } else {
    overview.push([{ value: '状態', style: 1 }, { value: '未学習' }]);
  }

  const leaderboard: Cell[][] = [
    header(['順位', 'アルゴリズム', '系統', '状態', 'Test RMSE', 'Test MAE', 'Test R²', 'CV RMSE', 'CV 標準偏差', '学習 ms']),
  ];
  const ranked = [...(run?.results ?? [])].sort((a, b) => a.test.rmse - b.test.rmse);
  ranked.forEach((result, index) => {
    leaderboard.push([
      { value: index + 1 },
      { value: result.label },
      { value: FAMILY_LABEL[result.family] },
      { value: result.status === 'ok' ? 'OK' : result.error ?? 'FAILED' },
      { value: Number.isFinite(result.test.rmse) ? result.test.rmse : 0, style: 2 },
      { value: Number.isFinite(result.test.mae) ? result.test.mae : 0, style: 2 },
      { value: Number.isFinite(result.test.r2) ? result.test.r2 : 0, style: 4 },
      { value: Number.isFinite(result.cv.meanRmse) ? result.cv.meanRmse : 0, style: 2 },
      { value: Number.isFinite(result.cv.stdRmse) ? result.cv.stdRmse : 0, style: 2 },
      { value: Math.round(result.fitMs) },
    ]);
  });

  const history: Cell[][] = [
    header(['回', '日時', '行数', '判定', '候補', '候補 RMSE', '前回 RMSE', 'チャンピオン', 'チャンピオン RMSE', '差分 %', '理由']),
  ];
  for (const entry of evolution) {
    history.push([
      { value: entry.round },
      { value: entry.at },
      { value: entry.rows },
      { value: entry.decision },
      { value: entry.candidateLabel },
      { value: entry.candidateRmse ?? 0, style: 2 },
      { value: entry.previousRmseOnNewData ?? entry.previousRmse ?? 0, style: 2 },
      { value: entry.championLabel },
      { value: entry.championRmse ?? 0, style: 2 },
      { value: entry.deltaPercent ?? 0, style: 2 },
      { value: entry.reason },
    ]);
  }

  const sheets: SheetDefinition[] = [
    { name: '概要', rows: overview, widths: [22, 60, 18, 18, 18, 18, 18, 18, 18, 18, 40] },
    { name: 'リーダーボード', rows: leaderboard, widths: [6, 26, 14, 12, 16, 16, 12, 16, 16, 10], freezeRow: 1 },
    { name: '再学習履歴', rows: history, widths: [6, 22, 8, 18, 26, 14, 14, 26, 16, 10, 60], freezeRow: 1 },
  ];

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${sheets
  .map(
    (_, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  )
  .join('\n')}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${sheets
    .map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join('')}</sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${escapeXml(project.name)}</dc:title>
<dc:creator>HD2Lab 白花館</dc:creator>
<cp:lastModifiedBy>HD2Lab 白花館</cp:lastModifiedBy>
<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:modified>
</cp:coreProperties>`;

  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>HD2Lab 白花館</Application></Properties>`;

  const parts: Record<string, string> = {
    '[Content_Types].xml': contentTypes,
    '_rels/.rels': rootRels,
    'docProps/core.xml': core,
    'docProps/app.xml': app,
    'xl/workbook.xml': workbook,
    'xl/_rels/workbook.xml.rels': workbookRels,
    'xl/styles.xml': STYLES,
  };
  sheets.forEach((sheet, index) => {
    parts[`xl/worksheets/sheet${index + 1}.xml`] = sheetXml(sheet);
  });
  return parts;
}

export async function exportMlXlsx(project: MlProject, run: TrainingRun | null, evolution: EvolutionEntry[]): Promise<Blob> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(buildMlXlsxParts(project, run, evolution))) {
    zip.file(path, content);
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

export const ALGORITHM_LABELS = Object.fromEntries(
  Object.entries(ALGORITHM_META).map(([id, meta]) => [id, meta.label]),
) as Record<keyof typeof ALGORITHM_META, string>;
