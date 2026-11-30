/**
 * Feature encoding pipeline.
 *
 * Fit on training rows only, then applied unchanged to validation, test and
 * inference rows — the single rule that keeps a standardiser from leaking the
 * holdout's mean into training. `fitEncoder` therefore takes exactly the rows a
 * model is allowed to learn from; the trainer calls it once per fold.
 *
 * - numeric   → z-score (x − mean) / sd
 * - categorical → one-hot with the first declared level dropped as reference
 *   (avoids a singular intercept column), or an ordinal code for tree models
 */

import type { DataRow, EncoderStat, FeatureEncoder, FeatureSpec } from './types';

type RowLike = Pick<DataRow, 'values'>;

export type Encoding = 'onehot' | 'ordinal';

interface NumericState {
  mean: number;
  sd: number;
}

function numericValue(row: RowLike, spec: FeatureSpec): number | null {
  const raw = row.values[spec.id];
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const numeric = Number(String(raw ?? '').replace(/[,\s]/g, ''));
  return Number.isFinite(numeric) ? numeric : null;
}

function categoricalValue(row: RowLike, spec: FeatureSpec): string {
  const raw = row.values[spec.id];
  return typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim();
}

export function fitEncoder(features: FeatureSpec[], rows: RowLike[], encoding: Encoding): FeatureEncoder {
  const numeric = new Map<string, NumericState>();
  const stats: EncoderStat[] = [];
  const labels: string[] = [];

  for (const spec of features) {
    if (spec.type === 'numeric') {
      const values = rows.map((row) => numericValue(row, spec)).filter((value): value is number => value !== null);
      const mean = values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
      const variance =
        values.length > 1
          ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1)
          : 0;
      const sd = Math.sqrt(variance) || 1;
      numeric.set(spec.id, { mean, sd });
      stats.push({ featureId: spec.id, name: spec.name, type: spec.type, mean, sd, columns: 1 });
      labels.push(spec.unit ? `${spec.name} [${spec.unit}]` : spec.name);
      continue;
    }

    const categories = spec.categories.length > 0 ? spec.categories : ['(未設定)'];
    if (encoding === 'ordinal') {
      stats.push({ featureId: spec.id, name: spec.name, type: spec.type, categories, columns: 1 });
      labels.push(`${spec.name} (ordinal)`);
    } else {
      const kept = categories.slice(1);
      stats.push({ featureId: spec.id, name: spec.name, type: spec.type, categories, columns: kept.length });
      for (const category of kept) labels.push(`${spec.name}=${category}`);
    }
  }

  return {
    encoding,
    labels,
    stats,
    transform(input: RowLike[]): number[][] {
      return input.map((row) => {
        const encoded: number[] = [];
        for (const spec of features) {
          if (spec.type === 'numeric') {
            const state = numeric.get(spec.id) ?? { mean: 0, sd: 1 };
            const value = numericValue(row, spec);
            encoded.push(value === null ? 0 : (value - state.mean) / state.sd);
            continue;
          }
          const categories = spec.categories.length > 0 ? spec.categories : ['(未設定)'];
          const value = categoricalValue(row, spec);
          const index = categories.indexOf(value);
          if (encoding === 'ordinal') {
            encoded.push(index < 0 ? 0 : index);
          } else {
            for (let slot = 1; slot < categories.length; slot += 1) {
              encoded.push(index === slot ? 1 : 0);
            }
          }
        }
        return encoded;
      });
    },
  };
}

/** Width of the design matrix for a schema, without fitting anything. */
export function encodedWidth(features: FeatureSpec[], encoding: Encoding): number {
  let width = 0;
  for (const spec of features) {
    if (spec.type === 'numeric') width += 1;
    else if (encoding === 'ordinal') width += 1;
    else width += Math.max(0, Math.max(1, spec.categories.length) - 1);
  }
  return width;
}

/**
 * Per-algorithm encoding choice.
 *
 * Nominal categories (a part type, a material grade) have no order, so a split
 * on an ordinal code would impose a false one. Every model therefore gets the
 * one-hot design by default; `ordinal` stays available for callers that want the
 * compact encoding and accept that trade-off.
 */
export function encodingFor(_algorithmId: string): Encoding {
  return 'onehot';
}

export const ORDINAL_CAPABLE = new Set(['tree', 'forest', 'boosting']);
