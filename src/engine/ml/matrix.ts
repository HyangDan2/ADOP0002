/**
 * Small dense linear algebra for the closed-form regressors.
 *
 * The design matrices here are tiny (a few hundred rows, a few dozen columns),
 * so Gaussian elimination with partial pivoting on the normal equations is both
 * fast and numerically sufficient. A trace-scaled jitter keeps a singular
 * system (e.g. a categorical level that appears only once) solvable instead of
 * producing NaN coefficients.
 */

export function zeros(rows: number, cols: number): number[][] {
  return Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
}

export function dot(a: number[], b: number[]): number {
  let sum = 0;
  const limit = Math.min(a.length, b.length);
  for (let index = 0; index < limit; index += 1) sum += a[index] * b[index];
  return sum;
}

/** AᵀA and Aᵀy in one pass — the only products the normal equations need. */
export function normalEquations(X: number[][], y: number[]): { XtX: number[][]; Xty: number[] } {
  const p = X[0]?.length ?? 0;
  const XtX = zeros(p, p);
  const Xty = new Array<number>(p).fill(0);
  for (let row = 0; row < X.length; row += 1) {
    const x = X[row];
    const target = y[row];
    for (let a = 0; a < p; a += 1) {
      const xa = x[a];
      if (xa === 0) continue;
      Xty[a] += xa * target;
      for (let b = a; b < p; b += 1) XtX[a][b] += xa * x[b];
    }
  }
  for (let a = 0; a < p; a += 1) {
    for (let b = 0; b < a; b += 1) XtX[a][b] = XtX[b][a];
  }
  return { XtX, Xty };
}

/**
 * Solve `A w = b` in place with partial pivoting. Returns null when the matrix
 * is numerically singular even after the jitter.
 */
export function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const matrix = A.map((row) => [...row]);
  const rhs = [...b];
  let trace = 0;
  for (let index = 0; index < n; index += 1) trace += Math.abs(matrix[index][index]);
  const jitter = Math.max(1e-10, (trace / Math.max(1, n)) * 1e-10);
  for (let index = 0; index < n; index += 1) matrix[index][index] += jitter;

  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    let best = Math.abs(matrix[col][col]);
    for (let row = col + 1; row < n; row += 1) {
      const value = Math.abs(matrix[row][col]);
      if (value > best) {
        best = value;
        pivot = row;
      }
    }
    if (best < 1e-12) return null;
    if (pivot !== col) {
      const swapRow = matrix[col];
      matrix[col] = matrix[pivot];
      matrix[pivot] = swapRow;
      const swapRhs = rhs[col];
      rhs[col] = rhs[pivot];
      rhs[pivot] = swapRhs;
    }
    const diag = matrix[col][col];
    for (let row = col + 1; row < n; row += 1) {
      const factor = matrix[row][col] / diag;
      if (factor === 0) continue;
      for (let k = col; k < n; k += 1) matrix[row][k] -= factor * matrix[col][k];
      rhs[row] -= factor * rhs[col];
    }
  }

  const solution = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = rhs[row];
    for (let col = row + 1; col < n; col += 1) sum -= matrix[row][col] * solution[col];
    solution[row] = sum / matrix[row][row];
  }
  return solution.map((value) => (Number.isFinite(value) ? value : 0));
}

/** Fit an ordinary least-squares model with `[1, x…]` as the design row. */
export function fitNormalEquations(
  X: number[][],
  y: number[],
  options: { l2?: number; penalizeIntercept?: boolean } = {},
): number[] {
  const p = X[0]?.length ?? 0;
  if (p === 0) return [];
  const { XtX, Xty } = normalEquations(X, y);
  const l2 = options.l2 ?? 0;
  if (l2 > 0) {
    // The penalty is relative to each column's own norm, so one λ means the same
    // amount of shrinkage whether the column is a z-scored measurement or a 0/1
    // dummy.
    for (let index = 0; index < p; index += 1) {
      if (index === 0 && !options.penalizeIntercept) continue;
      XtX[index][index] += l2 * XtX[index][index];
    }
  }
  return solveLinearSystem(XtX, Xty) ?? new Array<number>(p).fill(0);
}

export function withIntercept(X: number[][]): number[][] {
  return X.map((row) => [1, ...row]);
}

export function softThreshold(value: number, lambda: number): number {
  if (value > lambda) return value - lambda;
  if (value < -lambda) return value + lambda;
  return 0;
}
