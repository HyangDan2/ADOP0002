import { describe, expect, it } from 'vitest';
import { fitLasso, fitLinear, fitRidge } from '../../src/engine/ml/models/linear';
import { fitTree } from '../../src/engine/ml/models/tree';
import { fitForest } from '../../src/engine/ml/models/forest';
import { fitBoosting } from '../../src/engine/ml/models/boosting';
import { fitKnn } from '../../src/engine/ml/models/knn';
import { metricsFor } from '../../src/engine/ml/metrics';
import { mulberry32 } from '../../src/engine/ml/prng';

interface Dataset {
  trainX: number[][];
  trainY: number[];
  testX: number[][];
  testY: number[];
}

function build(
  count: number,
  features: number,
  target: (x: number[]) => number,
  options: { noise?: number; seed?: number; trainShare?: number } = {},
): Dataset {
  const rng = mulberry32(options.seed ?? 11);
  const noise = options.noise ?? 0.02;
  const trainShare = options.trainShare ?? 0.8;
  const trainX: number[][] = [];
  const trainY: number[] = [];
  const testX: number[][] = [];
  const testY: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const row = Array.from({ length: features }, () => rng() * 2 - 1);
    const value = target(row) + (rng() - 0.5) * 2 * noise;
    if (index < Math.round(count * trainShare)) {
      trainX.push(row);
      trainY.push(value);
    } else {
      testX.push(row);
      testY.push(value);
    }
  }
  return { trainX, trainY, testX, testY };
}

describe('linear regression family', () => {
  const linear = () => build(240, 3, ([x1, x2, x3]) => 4 + 3 * x1 - 2 * x2 + 1.5 * x3, { noise: 0.05, seed: 3 });

  it('OLS recovers the true coefficients', () => {
    const data = linear();
    const fit = fitLinear(data.trainX, data.trainY);
    expect(fit.intercept).toBeCloseTo(4, 1);
    expect(fit.coefficients[0]).toBeCloseTo(3, 1);
    expect(fit.coefficients[1]).toBeCloseTo(-2, 1);
    expect(fit.coefficients[2]).toBeCloseTo(1.5, 1);
    expect(metricsFor(data.testY, fit.predict(data.testX)).r2).toBeGreaterThan(0.99);
  });

  it('Ridge keeps the fit but shrinks the coefficient norm', () => {
    const data = linear();
    const ols = fitLinear(data.trainX, data.trainY);
    const ridge = fitRidge(data.trainX, data.trainY, 0.1);
    const norm = (values: number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
    expect(norm(ridge.coefficients)).toBeLessThan(norm(ols.coefficients));
    expect(metricsFor(data.testY, ridge.predict(data.testX)).r2).toBeGreaterThan(0.98);
  });

  it('Ridge stabilises a collinear design where OLS is ill-conditioned', () => {
    const rng = mulberry32(9);
    const trainX: number[][] = [];
    const trainY: number[] = [];
    for (let index = 0; index < 120; index += 1) {
      const x1 = rng() * 2 - 1;
      const x2 = x1 + (rng() - 0.5) * 0.001;
      trainX.push([x1, x2]);
      trainY.push(2 * x1 + 2 * x2);
    }
    const ridge = fitRidge(trainX, trainY, 0.1);
    const predictions = ridge.predict(trainX);
    expect(predictions.every((value) => Number.isFinite(value))).toBe(true);
    expect(metricsFor(trainY, predictions).r2).toBeGreaterThan(0.99);
  });

  it('Lasso zeroes irrelevant coefficients under the coordinate-descent path', () => {
    const rng = mulberry32(5);
    const trainX: number[][] = [];
    const trainY: number[] = [];
    for (let index = 0; index < 200; index += 1) {
      const row = Array.from({ length: 8 }, () => rng() * 2 - 1);
      trainX.push(row);
      trainY.push(3 * row[0] - 2 * row[1] + 1.5 * row[2] + (rng() - 0.5) * 0.1);
    }
    const lasso = fitLasso(trainX, trainY, 0.01);
    const zeros = lasso.coefficients.filter((value) => Math.abs(value) < 1e-9).length;
    expect(zeros).toBeGreaterThanOrEqual(4);
    expect(Math.abs(lasso.coefficients[0])).toBeGreaterThan(0.5);
    expect(metricsFor(trainY, lasso.predict(trainX)).r2).toBeGreaterThan(0.95);
    // A pure OLS fit keeps the noise columns non-zero.
    const ols = fitLinear(trainX, trainY);
    expect(ols.coefficients.slice(3).some((value) => Math.abs(value) > 1e-3)).toBe(true);
  });
});

describe('non-linear models', () => {
  const step = () => build(220, 2, ([x1]) => (x1 > 0 ? 10 : 0), { noise: 0.2, seed: 21 });

  it('CART captures a threshold a straight line cannot', () => {
    const data = step();
    const tree = fitTree(data.trainX, data.trainY, {
      maxDepth: 4,
      minSamplesSplit: 6,
      minSamplesLeaf: 3,
      maxFeatures: 0,
      rng: mulberry32(2),
    });
    const metrics = metricsFor(data.testY, tree.predict(data.testX));
    expect(metrics.r2).toBeGreaterThan(0.95);
    const linear = fitLinear(data.trainX, data.trainY);
    const linearR2 = metricsFor(data.testY, linear.predict(data.testX)).r2;
    expect(linearR2).toBeLessThan(0.85);
    expect(metrics.r2).toBeGreaterThan(linearR2 + 0.1);
  });

  const nonlinear = () =>
    build(280, 3, ([x1, x2, x3]) => 10 * Math.sin(2.2 * x1) + 4 * x2 * x2 + 3 * x1 * x3, { noise: 0.15, seed: 33 });

  it('Random Forest averages bootstrapped trees to capture non-linearity', () => {
    const data = nonlinear();
    const forest = fitForest(data.trainX, data.trainY, {
      trees: 40,
      maxDepth: 10,
      minSamplesSplit: 8,
      minSamplesLeaf: 2,
      featureShare: 0.6,
      seed: 4,
    });
    expect(metricsFor(data.testY, forest.predict(data.testX)).r2).toBeGreaterThan(0.85);
  });

  it('Gradient Boosting beats a single linear model on a smooth non-linear target', () => {
    const data = nonlinear();
    const linear = fitLinear(data.trainX, data.trainY);
    const boosting = fitBoosting(data.trainX, data.trainY, {
      estimators: 160,
      learningRate: 0.08,
      maxDepth: 3,
      minSamplesLeaf: 4,
      subsample: 0.9,
      seed: 4,
    });
    const linearR2 = metricsFor(data.testY, linear.predict(data.testX)).r2;
    const boosted = metricsFor(data.testY, boosting.predict(data.testX));
    expect(boosted.r2).toBeGreaterThan(0.9);
    expect(boosted.r2).toBeGreaterThan(linearR2);
  });

  it('KNN with inverse-distance weights fits a smooth surface', () => {
    const data = build(320, 2, ([x1, x2]) => 6 * Math.sin(2 * x1) + 3 * x2, { noise: 0.05, seed: 12 });
    const knn = fitKnn(data.trainX, data.trainY, { neighbours: 5, weighted: true });
    expect(metricsFor(data.testY, knn.predict(data.testX)).r2).toBeGreaterThan(0.9);
  });

  it('every model produces one finite prediction per input row', () => {
    const data = nonlinear();
    const models = [
      fitLinear(data.trainX, data.trainY),
      fitRidge(data.trainX, data.trainY),
      fitLasso(data.trainX, data.trainY),
      fitTree(data.trainX, data.trainY, { rng: mulberry32(1) }),
      fitForest(data.trainX, data.trainY, { trees: 8, seed: 1 }),
      fitBoosting(data.trainX, data.trainY, { estimators: 20, seed: 1 }),
      fitKnn(data.trainX, data.trainY),
    ];
    for (const model of models) {
      const predictions = model.predict(data.testX);
      expect(predictions).toHaveLength(data.testX.length);
      expect(predictions.every((value) => Number.isFinite(value))).toBe(true);
    }
  });
});
