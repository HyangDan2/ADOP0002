/**
 * Closed-form linear regressors: OLS and Ridge.
 *
 * Both solve the normal equations of the standardised design matrix, so the
 * coefficients are directly comparable across features and a large coefficient
 * really does mean a large effect on Y. Ridge adds an L2 penalty that is scaled
 * to the data's own magnitude, which is what makes one λ setting behave the same
 * on a cost model (millions of yen) and a tolerance model (fractions).
 */

import { fitNormalEquations, withIntercept } from '../matrix';
import type { Regressor } from '../types';

export interface LinearFit extends Regressor {
  coefficients: number[];
  intercept: number;
  importance: number[];
}

function makeLinear(coefficients: number[], intercept: number): LinearFit {
  const importance = coefficients.map((value) => Math.abs(value));
  return {
    coefficients,
    intercept,
    importance,
    predict(X: number[][]): number[] {
      return X.map((row) => {
        let sum = intercept;
        for (let index = 0; index < coefficients.length; index += 1) sum += coefficients[index] * row[index];
        return sum;
      });
    },
  };
}

/** Ordinary least squares. */
export function fitLinear(X: number[][], y: number[]): LinearFit {
  const design = withIntercept(X);
  const weights = fitNormalEquations(design, y);
  const [intercept, ...coefficients] = weights;
  return makeLinear(coefficients, intercept);
}

/** Ridge regression: L2 penalty on the slopes, never on the intercept. */
export function fitRidge(X: number[][], y: number[], lambda = 0.1): LinearFit {
  const design = withIntercept(X);
  const weights = fitNormalEquations(design, y, { l2: lambda });
  const [intercept, ...coefficients] = weights;
  return makeLinear(coefficients, intercept);
}

/** Lasso by cyclic coordinate descent on a standardised target. */
export function fitLasso(X: number[][], y: number[], alpha = 0.01, iterations = 400, tolerance = 1e-7): LinearFit {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  if (n === 0 || p === 0) return makeLinear([], 0);

  const yMean = y.reduce((sum, value) => sum + value, 0) / n;
  const variance = y.reduce((sum, value) => sum + (value - yMean) ** 2, 0) / Math.max(1, n - 1);
  const ySd = Math.sqrt(variance) || 1;
  const target = y.map((value) => (value - yMean) / ySd);
  const lambda = alpha * n;

  const norm = new Array<number>(p).fill(0);
  for (const row of X) {
    for (let index = 0; index < p; index += 1) norm[index] += row[index] * row[index];
  }

  const weights = new Array<number>(p).fill(0);
  const residual = [...target];
  for (let iter = 0; iter < iterations; iter += 1) {
    let maxDelta = 0;
    for (let index = 0; index < p; index += 1) {
      if (norm[index] < 1e-12) continue;
      let rho = 0;
      for (let row = 0; row < n; row += 1) {
        rho += X[row][index] * (residual[row] + weights[index] * X[row][index]);
      }
      const next = rho > lambda ? (rho - lambda) / norm[index] : rho < -lambda ? (rho + lambda) / norm[index] : 0;
      const delta = next - weights[index];
      if (delta === 0) continue;
      for (let row = 0; row < n; row += 1) residual[row] -= delta * X[row][index];
      weights[index] = next;
      maxDelta = Math.max(maxDelta, Math.abs(delta));
    }
    if (maxDelta < tolerance) break;
  }

  const coefficients = weights.map((value) => value * ySd);
  const intercept = yMean;
  return makeLinear(coefficients, intercept);
}
