/**
 * WO-05 — export: JSON (round-trip), CSV (spreadsheet-shaped) and .xlsx.
 *
 * The .xlsx is written by hand as OOXML inside `jszip`: two sheets, styled
 * headers, real numeric cells (amounts stay numbers so the recipient can keep
 * calculating) and no formulas — the values the screen shows are the values the
 * file carries, which is what an audit asks for.
 */

import JSZip from 'jszip';
import type { CostModel, ModelEvaluation, ScenarioComparisonRow } from '../engine/cost/types';
import { formatPercent, formatQuantity } from './format';
import { serializeModel } from './modelSchema';

/* -------------------------------- helpers ------------------------------- */

export function columnName(index: number): string {
  let value = index;
  let name = '';
  while (value >= 0) {
    name = String.fromCharCode(65 + (value % 26)) + name;
    value = Math.floor(value / 26) - 1;
  }
  return name;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // XML 1.0 rejects most control characters.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

export type Cell = { value: string; style?: number } | { value: number; style?: number } | null;

function cellXml(reference: string, cell: Cell): string {
  if (cell === null) return '';
  if (typeof cell.value === 'number') {
    const style = cell.style !== undefined ? ` s="${cell.style}"` : '';
    return `<c r="${reference}"${style}><v>${Number.isFinite(cell.value) ? cell.value : 0}</v></c>`;
  }
  const style = cell.style !== undefined ? ` s="${cell.style}"` : '';
  return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.value)}</t></is></c>`;
}

export interface SheetDefinition {
  name: string;
  rows: Cell[][];
  /** 0-based column widths in Excel units. */
  widths?: number[];
  freezeRow?: number;
}

export function sheetXml(sheet: SheetDefinition): string {
  const rows = sheet.rows
    .map((row, rowIndex) => {
      const cells = row
        .map((cell, columnIndex) => cellXml(`${columnName(columnIndex)}${rowIndex + 1}`, cell))
        .join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');
  const cols = sheet.widths?.length
    ? `<cols>${sheet.widths
        .map(
          (width, index) =>
            `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`,
        )
        .join('')}</cols>`
    : '';
  const pane = sheet.freezeRow
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.freezeRow}" topLeftCell="A${sheet.freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const lastColumn = columnName(Math.max(0, (sheet.rows[0]?.length ?? 1) - 1));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
${pane}${cols}<dimension ref="A1:${lastColumn}${Math.max(1, sheet.rows.length)}"/>
<sheetData>${rows}</sheetData>
</worksheet>`;
}

/* ------------------------------ sheet content ---------------------------- */

function summaryRows(model: CostModel, evaluation: ModelEvaluation): Cell[][] {
  const currency = model.currency;
  const money = (value: number): Cell => ({ value, style: 2 });
  return [
    [{ value: 'HD2Lab 白花館（Shirobanakan）— 原価モデル', style: 3 }],
    [{ value: 'モデル', style: 1 }, { value: model.name }],
    [{ value: 'シナリオ', style: 1 }, { value: evaluation.scenarioName }],
    [{ value: '通貨', style: 1 }, { value: currency }],
    [{ value: '出力数量', style: 1 }, { value: `${formatQuantity(evaluation.outputUnits)} ${evaluation.outputUnitName}` }],
    [{ value: '総原価', style: 1 }, money(evaluation.grandTotal)],
    [{ value: `単位原価（1 ${evaluation.outputUnitName}）`, style: 1 }, money(evaluation.costPerOutput)],
    [{ value: '目標単位原価', style: 1 }, money(evaluation.margin.targetUnitCost)],
    [{ value: '目標との差', style: 1 }, money(evaluation.margin.costVariance)],
    [{ value: '売上（目標単価ベース）', style: 1 }, money(evaluation.margin.revenue)],
    [{ value: '粗利率', style: 1 }, { value: evaluation.margin.marginRate, style: 4 }],
    [{ value: '目標粗利率', style: 1 }, { value: evaluation.margin.targetMarginRate, style: 4 }],
    [{ value: '出力日時', style: 1 }, { value: new Date().toISOString() }],
    [],
  ];
}

function costRows(model: CostModel, evaluation: ModelEvaluation): Cell[][] {
  const header: Cell[] = [
    { value: 'カテゴリ', style: 1 },
    { value: 'コード', style: 1 },
    { value: '品目', style: 1 },
    { value: '単位', style: 1 },
    { value: '数量', style: 1 },
    { value: '単価', style: 1 },
    { value: '金額', style: 1 },
    { value: '構成比', style: 1 },
    { value: '数式', style: 1 },
    { value: 'メモ', style: 1 },
  ];
  const rows: Cell[][] = [header];
  for (const category of model.categories) {
    const members = evaluation.items.filter((item) => item.categoryId === category.id);
    if (members.length === 0) continue;
    for (const item of members) {
      rows.push([
        { value: category.name },
        { value: item.code },
        { value: item.name },
        { value: item.unit },
        { value: item.quantity },
        { value: item.unitCost, style: 5 },
        { value: item.amount, style: 2 },
        { value: item.share, style: 4 },
        { value: item.formula ?? '' },
        { value: model.items.find((entry) => entry.id === item.itemId)?.notes ?? '' },
      ]);
    }
    const subtotal = evaluation.categories.find((entry) => entry.categoryId === category.id);
    rows.push([
      { value: `${category.name} 小計`, style: 1 },
      null,
      null,
      null,
      null,
      null,
      { value: subtotal?.subtotal ?? 0, style: 2 },
      { value: subtotal?.share ?? 0, style: 4 },
      null,
      null,
    ]);
  }
  rows.push([]);
  rows.push([
    { value: '総原価', style: 1 },
    null,
    null,
    null,
    null,
    null,
    { value: evaluation.grandTotal, style: 2 },
    { value: 1, style: 4 },
    null,
    null,
  ]);
  return rows;
}

function comparisonRows(model: CostModel, rows: ScenarioComparisonRow[]): Cell[][] {
  const header: Cell[] = [
    { value: '指標', style: 1 },
    ...rows.map((row) => ({ value: row.scenarioName, style: 1 })),
  ];
  const table: Cell[][] = [header];
  table.push([
    { value: '総原価' },
    ...rows.map((row) => ({ value: row.grandTotal, style: 2 })),
  ]);
  table.push([
    { value: `単位原価（1 ${model.economics.outputUnitName}）` },
    ...rows.map((row) => ({ value: row.costPerOutput, style: 2 })),
  ]);
  table.push([
    { value: 'Base との差' },
    ...rows.map((row) => ({ value: row.deltaTotal, style: 2 })),
  ]);
  table.push([
    { value: 'Base 比' },
    ...rows.map((row) => ({ value: row.deltaRate, style: 4 })),
  ]);
  table.push([
    { value: '粗利率' },
    ...rows.map((row) => ({ value: row.marginRate, style: 4 })),
  ]);
  table.push([
    { value: '目標原価内' },
    ...rows.map((row) => ({ value: row.onTarget ? 'はい' : 'いいえ' })),
  ]);
  return table;
}

/* --------------------------------- parts -------------------------------- */

export const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

export const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

export const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

export const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3">
<font><sz val="11"/><name val="Yu Gothic"/></font>
<font><b/><sz val="11"/><name val="Yu Gothic"/></font>
<font><b/><sz val="14"/><name val="Yu Gothic"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE7F0E9"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"><alignment vertical="center"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export function buildXlsxParts(
  model: CostModel,
  evaluation: ModelEvaluation,
  comparison: ScenarioComparisonRow[],
): Record<string, string> {
  const summary = summaryRows(model, evaluation);
  const costs = costRows(model, evaluation);
  const sheet1: SheetDefinition = {
    name: '原価シート',
    rows: [...summary, ...costs],
    widths: [22, 20, 34, 10, 12, 14, 16, 10, 40, 40],
    freezeRow: summary.length,
  };
  const sheet2: SheetDefinition = {
    name: 'シナリオ比較',
    rows: comparisonRows(model, comparison),
    widths: [28, 18, 18, 18, 18, 18],
  };
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${escapeXml(sheet1.name)}" sheetId="1" r:id="rId1"/><sheet name="${escapeXml(sheet2.name)}" sheetId="2" r:id="rId2"/></sheets>
</workbook>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${escapeXml(model.name)}</dc:title>
<dc:creator>HD2Lab 白花館</dc:creator>
<cp:lastModifiedBy>HD2Lab 白花館</cp:lastModifiedBy>
<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:modified>
</cp:coreProperties>`;
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>HD2Lab 白花館</Application></Properties>`;

  return {
    '[Content_Types].xml': CONTENT_TYPES,
    '_rels/.rels': ROOT_RELS,
    'docProps/core.xml': core,
    'docProps/app.xml': app,
    'xl/workbook.xml': workbook,
    'xl/_rels/workbook.xml.rels': WORKBOOK_RELS,
    'xl/styles.xml': STYLES_XML,
    'xl/worksheets/sheet1.xml': sheetXml(sheet1),
    'xl/worksheets/sheet2.xml': sheetXml(sheet2),
  };
}

export async function exportXlsx(
  model: CostModel,
  evaluation: ModelEvaluation,
  comparison: ScenarioComparisonRow[],
): Promise<Blob> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(buildXlsxParts(model, evaluation, comparison))) {
    zip.file(path, content);
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

/* ---------------------------------- CSV --------------------------------- */

function csvCell(value: string | number): string {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function exportCsv(model: CostModel, evaluation: ModelEvaluation): string {
  const lines: string[] = [];
  lines.push(['モデル', model.name].map(csvCell).join(','));
  lines.push(['シナリオ', evaluation.scenarioName].map(csvCell).join(','));
  lines.push(['通貨', model.currency].map(csvCell).join(','));
  lines.push(['出力数量', evaluation.outputUnits, evaluation.outputUnitName].map(csvCell).join(','));
  lines.push(['総原価', evaluation.grandTotal].map(csvCell).join(','));
  lines.push([`単位原価（1 ${evaluation.outputUnitName}）`, evaluation.costPerOutput].map(csvCell).join(','));
  lines.push(['目標単位原価', evaluation.margin.targetUnitCost].map(csvCell).join(','));
  lines.push(['粗利率', formatPercent(evaluation.margin.marginRate, 2)].map(csvCell).join(','));
  lines.push('');
  lines.push(
    ['カテゴリ', 'コード', '品目', '単位', '数量', '単価', '金額', '構成比', '数式', 'メモ']
      .map(csvCell)
      .join(','),
  );
  for (const category of model.categories) {
    for (const item of evaluation.items.filter((entry) => entry.categoryId === category.id)) {
      const source = model.items.find((entry) => entry.id === item.itemId);
      lines.push(
        [
          category.name,
          item.code,
          item.name,
          item.unit,
          item.quantity,
          item.unitCost,
          item.amount,
          formatPercent(item.share, 2),
          item.formula ?? '',
          source?.notes ?? '',
        ]
          .map(csvCell)
          .join(','),
      );
    }
    const subtotal = evaluation.categories.find((entry) => entry.categoryId === category.id);
    lines.push(['', '', `${category.name} 小計`, '', '', '', subtotal?.subtotal ?? 0, formatPercent(subtotal?.share ?? 0, 2), '', ''].map(csvCell).join(','));
  }
  lines.push('');
  lines.push(['総原価', '', '', '', '', '', evaluation.grandTotal, '100%', '', ''].map(csvCell).join(','));
  // Excel needs the BOM to read UTF-8 Japanese without a dialog.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/* ------------------------------- downloads ------------------------------ */

export function fileStem(model: CostModel): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const safe = model.name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) || 'cost-model';
  return `ADOP0002_${safe}_${stamp}`;
}

export function exportJson(model: CostModel): string {
  return serializeModel(model);
}

export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadText(text: string, filename: string, mime: string): void {
  downloadBlob(new Blob([text], { type: mime }), filename);
}
