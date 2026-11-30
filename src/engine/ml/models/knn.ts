/**
 * k-Nearest-Neighbour regression.
 *
 * Distances are Euclidean on the fitted design matrix (numeric columns are
 * z-scored by the encoder, so a 1 cm³ change and a 1 h change are weighed by
 * their observed spread rather than their arbitrary units). The k neighbours are
 * averaged with inverse-distance weights, so the closest measurement dominates.
 */

import type { Regressor } from '../types';

export interface KnnOptions {
  neighbours: number;
  /** Weight by 1/distance instead of a plain mean. */
  weighted: boolean;
}

export interface KnnFit extends Regressor {
  rows: number;
  neighbours: number;
}

export function fitKnn(X: number[][], y: number[], options: Partial<KnnOptions> = {}): KnnFit {
  const neighbours = Math.max(1, Math.min(options.neighbours ?? 5, X.length));
  const weighted = options.weighted ?? true;
  const width = X[0]?.length ?? 0;

  return {
    rows: X.length,
    neighbours,
    predict(rows: number[][]): number[] {
      return rows.map((row) => {
        const distances: Array<{ distance: number; index: number }> = [];
        for (let index = 0; index < X.length; index += 1) {
          const candidate = X[index];
          let sum = 0;
          for (let feature = 0; feature < width; feature += 1) sum += (row[feature] - candidate[feature]) ** 2;
          distances.push({ distance: Math.sqrt(sum), index });
        }
        distances.sort((a, b) => a.distance - b.distance);
        let weightSum = 0;
        let valueSum = 0;
        for (const entry of distances.slice(0, neighbours)) {
          const weight = weighted ? 1 / (entry.distance + 1e-6) : 1;
          weightSum += weight;
          valueSum += weight * y[entry.index];
        }
        return weightSum > 0 ? valueSum / weightSum : y[distances[0]?.index ?? 0] ?? 0;
      });
    },
  };
}
