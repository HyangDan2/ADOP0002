/**
 * ADOP0002 Phase 1 scope correction — the ML platform's shared vocabulary.
 *
 * A *Modeling Project* declares its own schema: N independent variables X, each
 * numeric (with a valid range) or categorical (with its allowed values), and one
 * numeric dependent variable Y. Everything downstream — encoding, training,
 * evaluation, inference — is derived from that declaration, so the engine never
 * carries a hard-coded column list.
 */

export type FeatureType = 'numeric' | 'categorical';

export interface FeatureSpec {
  /** Stable key used inside a row's `values` map. */
  id: string;
  /** Display name, e.g. `volume_cm3`. */
  name: string;
  type: FeatureType;
  unit: string;
  /** Numeric variables: inclusive valid range. */
  min?: number;
  max?: number;
  /** Categorical variables: every allowed value, in display order. */
  categories: string[];
}

export interface TargetSpec {
  name: string;
  unit: string;
}

export type RowSource = 'sample' | 'virtual' | 'manual' | 'csv';

export interface DataRow {
  id: string;
  values: Record<string, string | number>;
  /** Measured dependent variable. Always numeric in v1. */
  y: number;
  source: RowSource;
  at: string;
  /** Ingestion batch; 0 is the first generated sample. */
  batch: number;
}

export type ProjectDomain = 'parts-cost' | 'custom';

export interface MlProject {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  domain: ProjectDomain;
  createdAt: string;
  updatedAt: string;
  features: FeatureSpec[];
  target: TargetSpec;
  /** Base seed for every deterministic split/generation of this project. */
  seed: number;
  rows: DataRow[];
}

export type AlgorithmId = 'linear' | 'ridge' | 'lasso' | 'tree' | 'forest' | 'boosting' | 'knn';

export type Family = 'linear' | 'tree' | 'ensemble' | 'instance';

export const ALGORITHM_FAMILY: Record<AlgorithmId, Family> = {
  linear: 'linear',
  ridge: 'linear',
  lasso: 'linear',
  tree: 'tree',
  forest: 'ensemble',
  boosting: 'ensemble',
  knn: 'instance',
};

export const FAMILY_LABEL: Record<Family, string> = {
  linear: '線形',
  tree: '決定木',
  ensemble: 'アンサンブル',
  instance: '近傍',
};

export interface Metrics {
  n: number;
  mae: number;
  rmse: number;
  r2: number;
}

export interface FoldMetrics extends Metrics {
  fold: number;
  trainCount: number;
}

export interface CvSummary {
  folds: FoldMetrics[];
  meanRmse: number;
  stdRmse: number;
  meanMae: number;
  meanR2: number;
  stdR2: number;
}

export interface FeatureWeight {
  label: string;
  /** Raw weight; for importance, already normalised to sum 1. */
  weight: number;
  /** For standardised coefficients: signed value. */
  signed?: number;
}

export interface AlgorithmResult {
  id: AlgorithmId;
  label: string;
  family: Family;
  status: 'ok' | 'failed';
  encoding: 'onehot' | 'ordinal';
  params: Record<string, number | string>;
  test: Metrics;
  cv: CvSummary;
  /** Wall-clock time for the full holdout + k-fold cycle. */
  fitMs: number;
  importance: FeatureWeight[];
  coefficients: FeatureWeight[];
  /** Champion candidate predictions on the shared holdout, in test-index order. */
  testPredictions: number[];
  /** Predicted value for every holdout row, for residual charts. */
  error?: string;
}

/** A fitted regressor works on already-encoded design rows. */
export interface Regressor {
  predict(X: number[][]): number[];
}

export interface FittedChampion {
  algorithmId: AlgorithmId;
  label: string;
  encoder: FeatureEncoder;
  model: Regressor;
  /** Residual standard deviation measured on the holdout. */
  residualSd: number;
  trainedAt: string;
  rows: number;
}

export interface EncoderStat {
  featureId: string;
  name: string;
  type: FeatureType;
  /** numeric: fitted mean/sd; categorical: kept categories. */
  mean?: number;
  sd?: number;
  categories?: string[];
  /** Columns contributed to the design matrix. */
  columns: number;
}

export interface FeatureEncoder {
  readonly encoding: 'onehot' | 'ordinal';
  readonly labels: string[];
  readonly stats: EncoderStat[];
  transform(rows: Array<Pick<DataRow, 'values'>>): number[][];
}

export interface TrainingSplit {
  seed: number;
  folds: number;
  holdout: number;
  trainIndices: number[];
  testIndices: number[];
}

export interface OperationalSummary {
  algorithmId: AlgorithmId;
  label: string;
  /** Predictions on this run's holdout for the model actually in operation. */
  predictions: number[];
  test: Metrics;
  cvRmse: number | null;
  /** True when the previous champion was kept instead of this round's best. */
  retained: boolean;
}

export interface TrainingRun {
  id: string;
  at: string;
  round: number;
  rows: number;
  featureCount: number;
  encodedWidth: number;
  split: TrainingSplit;
  results: AlgorithmResult[];
  championId: AlgorithmId | null;
  operational: OperationalSummary | null;
  familyChampions: Partial<Record<Family, AlgorithmId>>;
  /** Holdout truth, aligned with each result's `testPredictions`. */
  actual: number[];
  elapsedMs: number;
  warnings: string[];
  /** Kept in memory for inference; never persisted. */
  champions: Partial<Record<AlgorithmId, FittedChampion>>;
}

export type PromotionDecision = 'PROMOTED' | 'RETAINED_PREVIOUS' | 'FAILED';

export interface EvolutionEntry {
  id: string;
  round: number;
  at: string;
  rows: number;
  decision: PromotionDecision;
  /** Best candidate of this round. */
  candidateAlgorithm: AlgorithmId | null;
  candidateLabel: string;
  candidateRmse: number | null;
  candidateR2: number | null;
  /** Champion in force before this round. */
  previousAlgorithm: AlgorithmId | null;
  previousLabel: string;
  previousRmse: number | null;
  /** Previous champion re-evaluated on this round's holdout (when possible). */
  previousRmseOnNewData: number | null;
  /** Change of the operational champion's holdout RMSE after this round. */
  deltaRmse: number | null;
  deltaPercent: number | null;
  /** Champion in force after this round. */
  championAlgorithm: AlgorithmId | null;
  championLabel: string;
  championRmse: number | null;
  championR2: number | null;
  championCvRmse: number | null;
  algorithmsEvaluated: number;
  reason: string;
}

/** Everything the dashboard needs after a reload (no model objects). */
export interface RunSummary {
  runId: string;
  at: string;
  round: number;
  rows: number;
  featureCount: number;
  encodedWidth: number;
  split: { seed: number; folds: number; holdout: number; trainCount: number; testCount: number };
  actual: number[];
  testIndices: number[];
  results: AlgorithmResult[];
  championId: AlgorithmId | null;
  operational: OperationalSummary | null;
  familyChampions: Partial<Record<Family, AlgorithmId>>;
  elapsedMs: number;
  warnings: string[];
}

export interface ProjectSummary {
  id: string;
  name: string;
  rows: number;
  features: number;
  updatedAt: string;
  domain: ProjectDomain;
}

export interface Snapshot {
  id: string;
  projectId: string;
  label: string;
  at: string;
  rows: number;
  championLabel: string;
  championRmse: number | null;
  project: MlProject;
  evolution: EvolutionEntry[];
  summary: RunSummary | null;
}

export const ALGORITHM_META: Record<AlgorithmId, { label: string; family: Family; blurb: string }> = {
  linear: {
    label: '線形回帰 (OLS)',
    family: 'linear',
    blurb: '正規方程式 + 部分ピボットで解く最小二乗。基準モデル。',
  },
  ridge: {
    label: 'リッジ回帰 (L2)',
    family: 'linear',
    blurb: 'L2 正則化。相関の強い特徴でも係数が発散しない。',
  },
  lasso: {
    label: 'ラッソ回帰 (L1)',
    family: 'linear',
    blurb: '座標降下法による L1 正則化。不要な特徴を 0 にする。',
  },
  tree: {
    label: '決定木 (CART)',
    family: 'tree',
    blurb: '分散減少で分割する回帰木。非線形と相互作用を捉える。',
  },
  forest: {
    label: 'ランダムフォレスト',
    family: 'ensemble',
    blurb: 'ブートストラップ + 特徴サブサンプリングのバギング。',
  },
  boosting: {
    label: '勾配ブースティング',
    family: 'ensemble',
    blurb: '浅い木で残差を逐次学習するステージワイズ法。',
  },
  knn: {
    label: 'k 近傍法 (KNN)',
    family: 'instance',
    blurb: '標準化ユークリッド距離の k 近傍を距離重みで平均。',
  },
};

export const ALGORITHM_ORDER: AlgorithmId[] = ['linear', 'ridge', 'lasso', 'tree', 'forest', 'boosting', 'knn'];
