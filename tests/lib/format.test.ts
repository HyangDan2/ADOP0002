/**
 * UAT P3 F-03 — timestamps are stored in UTC and must be shown in the device's
 * timezone. Slicing the ISO string printed UTC, so a prediction made a minute
 * ago looked nine hours old in KST.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatClockTime, formatTimestamp } from '../../src/lib/format';

const STORED_UTC = '2026-12-01T01:33:00.000Z'; // 10:33 KST
const originalTz = process.env.TZ;

beforeAll(() => {
  process.env.TZ = 'Asia/Seoul';
});

afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe('F-03 local timestamp formatting', () => {
  it('renders a stored UTC timestamp in the device timezone, not as a slice', () => {
    expect(formatTimestamp(STORED_UTC)).toBe('2026/12/01 10:33');
    expect(formatClockTime(STORED_UTC)).toBe('10:33:00');
    // The old behaviour, kept as an explicit counter-example.
    expect(formatTimestamp(STORED_UTC)).not.toBe(STORED_UTC.slice(0, 16).replace('T', ' '));
    expect(formatClockTime(STORED_UTC)).not.toBe(STORED_UTC.slice(11, 19));
  });

  it('falls back to the raw value when the timestamp cannot be parsed', () => {
    expect(formatTimestamp('not-a-date')).toBe('not-a-date');
    expect(formatClockTime('not-a-date')).toBe('not-a-date');
  });
});

describe('F-03 the ML screens format instead of slicing', () => {
  const screens = [
    'src/tools/ml/DatasetTool.tsx',
    'src/tools/ml/ProjectTool.tsx',
    'src/tools/ml/RegistryTool.tsx',
    'src/tools/ml/HistoryTool.tsx',
    'src/tools/ml/SnapshotsTool.tsx',
    'src/tools/ml/PredictTool.tsx',
    'src/tools/ml/InsightsTool.tsx',
  ];

  for (const file of screens) {
    it(`${file} goes through lib/format`, () => {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(/\.slice\(0,\s*16\)\.replace\('T'/);
      expect(source).not.toMatch(/\.slice\(11,\s*19\)/);
      expect(source).toMatch(/from '\.\.\/\.\.\/lib\/format'/);
    });
  }
});
