import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  buildXlsxParts,
  exportCsv,
  exportXlsx,
  fileStem,
} from '../../src/lib/modelExport';
import { evaluateModel, compareScenarios, roundTo } from '../../src/engine/cost/engine';
import { createSaasSample } from '../../src/engine/cost/samples';
import { parseModelDocument, serializeModel, validateModel } from '../../src/lib/modelSchema';

const model = createSaasSample();
const evaluation = evaluateModel(model);
const comparison = compareScenarios(model);

describe('JSON export / import', () => {
  it('round-trips a model without losing structure', () => {
    const text = serializeModel(model);
    const parsed = parseModelDocument(text);
    expect(parsed.ok).toBe(true);
    expect(parsed.errors).toEqual([]);
    const imported = parsed.model!;
    expect(imported.name).toBe(model.name);
    expect(imported.categories).toHaveLength(model.categories.length);
    expect(imported.items).toHaveLength(model.items.length);
    expect(imported.items[4].formula).toBe(model.items[4].formula);
    expect(imported.scenarios).toHaveLength(3);
    expect(imported.economics.targetUnitPrice).toBe(220000);
    expect(evaluateModel(imported).grandTotal).toBe(evaluation.grandTotal);
  });

  it('accepts a bare model object (no wrapper)', () => {
    const parsed = parseModelDocument(JSON.stringify(model));
    expect(parsed.ok).toBe(true);
    expect(parsed.model?.items[0].code).toBe('ENG_LABOR');
  });

  it('rejects broken JSON with a readable error', () => {
    const parsed = parseModelDocument('{ not json');
    expect(parsed.ok).toBe(false);
    expect(parsed.errors[0]).toContain('JSON');
  });

  it('rejects a document without categories', () => {
    const parsed = validateModel({ schemaVersion: 1, items: [] });
    expect(parsed.ok).toBe(false);
  });

  it('repairs ids and unknown categories instead of losing rows', () => {
    const parsed = validateModel({
      schemaVersion: 1,
      name: 'repair',
      categories: [{ id: 'c1', name: 'A' }],
      items: [
        { id: 'x', code: 'A1', categoryId: 'missing', quantity: '3', unitCost: 10 },
        { id: 'x', code: 'A2', categoryId: 'c1', quantity: 1, unitCost: 5, formula: '= SUM(' },
      ],
      constants: [{ key: 'BAD KEY', value: 1 }],
      scenarios: [],
      economics: { outputUnits: 0, outputUnitName: '', targetUnitPrice: 10, targetMarginRate: 2 },
    });
    expect(parsed.ok).toBe(true);
    const repaired = parsed.model!;
    expect(repaired.items).toHaveLength(2);
    expect(repaired.items[0].categoryId).toBe('c1');
    expect(repaired.items[0].quantity).toBe(3);
    expect(repaired.items[1].id).not.toBe(repaired.items[0].id);
    expect(repaired.items[1].formula).toBe('= SUM(');
    expect(repaired.constants).toHaveLength(0);
    expect(repaired.scenarios.map((scenario) => scenario.kind)).toEqual(
      expect.arrayContaining(['base', 'optimistic', 'conservative']),
    );
    expect(repaired.economics.outputUnits).toBe(1);
    expect(repaired.economics.targetMarginRate).toBe(0.95);
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });
});

describe('CSV export', () => {
  const csv = exportCsv(model, evaluation);

  it('starts with a UTF-8 BOM and the model header', () => {
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('モデル,Cloud SaaS AI プラットフォーム 月次原価');
  });

  it('contains every row and the grand total', () => {
    expect(csv).toContain('ENG_LABOR');
    expect(csv).toContain('ALLOC_FEE');
    expect(csv).toContain(String(evaluation.grandTotal));
    expect(csv.split('\r\n').filter((line) => line.includes('CLOUD_GPU'))).toHaveLength(1);
  });

  it('quotes fields that contain commas', () => {
    const quoted = exportCsv(
      { ...model, name: 'A, B "quoted"' },
      evaluation,
    );
    expect(quoted).toContain('"A, B ""quoted"""');
  });
});

describe('XLSX export', () => {
  const parts = buildXlsxParts(model, evaluation, comparison);

  it('contains the OOXML parts Excel requires', () => {
    for (const path of [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
      'docProps/core.xml',
    ]) {
      expect(parts[path], path).toBeTruthy();
    }
    expect(parts['xl/workbook.xml']).toContain('原価シート');
    expect(parts['xl/workbook.xml']).toContain('シナリオ比較');
  });

  it('writes item rows as text and amounts as real numbers', () => {
    const sheet = parts['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('ENG_LABOR');
    expect(sheet).toContain(`<v>${evaluation.grandTotal}</v>`);
    expect(sheet).toContain('<v>357.2</v>');
    // Percent cells use style 4; money cells style 2.
    expect(sheet).toMatch(/s="4"/);
  });

  it('escapes XML-sensitive characters', () => {
    const tricky = { ...model, name: 'A & B <C> "D"' };
    const escaped = buildXlsxParts(tricky, evaluation, comparison)['xl/worksheets/sheet1.xml'];
    expect(escaped).toContain('A &amp; B &lt;C&gt; &quot;D&quot;');
    expect(escaped).not.toContain('<C>');
  });

  it('produces a valid zip that contains the same XML', async () => {
    const blob = await exportXlsx(model, evaluation, comparison);
    expect(blob.size).toBeGreaterThan(1000);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheet).toContain('<sheetData>');
    expect(sheet).toContain('ENG_LABOR');
    expect(zip.file('[Content_Types].xml')).toBeTruthy();
    expect(roundTo(evaluation.grandTotal)).toBe(22073684);
  });

  it('names files with a date and a safe slug', () => {
    const stem = fileStem(model);
    expect(stem.startsWith('ADOP0002_')).toBe(true);
    expect(stem).toMatch(/\d{4}-\d{2}-\d{2}$/);
    expect(stem).not.toContain(' ');
  });
});
