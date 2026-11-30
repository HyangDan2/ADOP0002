/**
 * The ML verification sample project: 部品原価モデリング（20種×5仕様）.
 *
 * The point of this dataset is to be *learnable but not trivial*. The true cost
 * of a part is generated from
 *
 *   base(part)
 *   + volume × material_price × (1 + 0.06·log(volume))        … non-linear material
 *   + 3,000·hours^1.6 × machinability × tolerance              … power law
 *   + 55·volume × (tolerance − 1)                              … volume × tolerance
 *   + setup(part) / √batch_qty                                 … amortisation
 *   × (1 + Gaussian noise)                                     … measurement noise
 *
 * so a linear model alone must under-fit, a tree can capture the thresholds and
 * a boosted ensemble should win — exactly the ranking a real dataset produces.
 * New "measured" rows come from the same process, with optional drift or a
 * corrupted stream for retraining tests.
 */

import { mulberry32, randomNormal, type Rng } from './prng';
import { newId, nowIso } from './schema';
import type { DataRow, FeatureSpec, MlProject } from './types';

export interface PartType {
  label: string;
  /** Fixed setup / programming cost, amortised over the batch. */
  setup: number;
  /** Base handling cost independent of material and machining. */
  base: number;
}

export const SAMPLE_PARTS: PartType[] = [
  { label: '軸受ハウジング', setup: 18500, base: 4600 },
  { label: 'ギアシャフト', setup: 22400, base: 3800 },
  { label: 'ヒートシンク', setup: 15800, base: 3100 },
  { label: 'コネクタ筐体', setup: 12800, base: 2400 },
  { label: 'センサキャップ', setup: 9600, base: 1900 },
  { label: 'バルブボディ', setup: 26800, base: 5600 },
  { label: 'モータマウント', setup: 21200, base: 4100 },
  { label: 'ブラケット', setup: 8200, base: 1600 },
  { label: 'シャフトカラー', setup: 7400, base: 1400 },
  { label: 'フランジ', setup: 19600, base: 3600 },
  { label: 'ベースプレート', setup: 17400, base: 3300 },
  { label: '端子台', setup: 8800, base: 1750 },
  { label: 'カバーパネル', setup: 10400, base: 2050 },
  { label: 'スプロケット', setup: 23800, base: 4400 },
  { label: 'ピニオンギア', setup: 25600, base: 4900 },
  { label: 'ブッシング', setup: 6600, base: 1250 },
  { label: 'マニホールド', setup: 28400, base: 6100 },
  { label: 'クランプリング', setup: 9200, base: 1850 },
  { label: 'ダイカストフレーム', setup: 31200, base: 6900 },
  { label: '精密ボス', setup: 13600, base: 2600 },
];

export interface MaterialGrade {
  name: string;
  /** Material price per cm³ of stock (JPY). */
  price: number;
  /** Relative cutting difficulty (1 = SUS304 baseline). */
  machinability: number;
}

export const SAMPLE_MATERIALS: MaterialGrade[] = [
  { name: 'SUS304', price: 1.25, machinability: 1.0 },
  { name: 'AL6061', price: 0.95, machinability: 0.72 },
  { name: 'Ti6Al4V', price: 3.8, machinability: 2.1 },
  { name: 'BrassC360', price: 1.55, machinability: 0.55 },
  { name: 'CarbonCF', price: 3.1, machinability: 2.5 },
];

export interface ToleranceClass {
  name: string;
  factor: number;
}

export const SAMPLE_TOLERANCES: ToleranceClass[] = [
  { name: 'Standard', factor: 1.0 },
  { name: 'Precision', factor: 1.35 },
  { name: 'Ultra', factor: 1.9 },
];

export const SAMPLE_FEATURE_IDS = {
  part: 'part_type',
  material: 'material_grade',
  tolerance: 'tolerance_class',
  volume: 'volume_cm3',
  hours: 'machining_hours',
  batch: 'batch_qty',
} as const;

export const SAMPLE_RANGES = {
  volume: { min: 5, max: 320 },
  hours: { min: 0.4, max: 6.0 },
  batch: { min: 10, max: 5000 },
} as const;

function sampleFeatures(): FeatureSpec[] {
  return [
    {
      id: SAMPLE_FEATURE_IDS.part,
      name: 'part_type',
      type: 'categorical',
      unit: '',
      categories: SAMPLE_PARTS.map((part) => part.label),
    },
    {
      id: SAMPLE_FEATURE_IDS.material,
      name: 'material_grade',
      type: 'categorical',
      unit: '',
      categories: SAMPLE_MATERIALS.map((material) => material.name),
    },
    {
      id: SAMPLE_FEATURE_IDS.tolerance,
      name: 'tolerance_class',
      type: 'categorical',
      unit: '',
      categories: SAMPLE_TOLERANCES.map((tolerance) => tolerance.name),
    },
    {
      id: SAMPLE_FEATURE_IDS.volume,
      name: 'volume_cm3',
      type: 'numeric',
      unit: 'cm³',
      min: SAMPLE_RANGES.volume.min,
      max: SAMPLE_RANGES.volume.max,
      categories: [],
    },
    {
      id: SAMPLE_FEATURE_IDS.hours,
      name: 'machining_hours',
      type: 'numeric',
      unit: 'h',
      min: SAMPLE_RANGES.hours.min,
      max: SAMPLE_RANGES.hours.max,
      categories: [],
    },
    {
      id: SAMPLE_FEATURE_IDS.batch,
      name: 'batch_qty',
      type: 'numeric',
      unit: '個',
      min: SAMPLE_RANGES.batch.min,
      max: SAMPLE_RANGES.batch.max,
      categories: [],
    },
  ];
}

export function createSampleProject(seed = 20261130): MlProject {
  const stamp = nowIso();
  return {
    schemaVersion: 1,
    id: newId('prj'),
    name: '部品原価モデリング（20種×5仕様）',
    description:
      '精密機械・電子部品の原価を 20 種の部品 × 5 仕様（材質・公差・体積・加工時間・ロット）から推定する検証用プロジェクト。真の原価は線形・非線形・交互作用項と測定ノイズから生成されます。',
    domain: 'parts-cost',
    createdAt: stamp,
    updatedAt: stamp,
    features: sampleFeatures(),
    target: { name: 'Cost', unit: 'JPY' },
    seed,
    rows: [],
  };
}

/* ------------------------- the true cost process ------------------------ */

export function trueCost(input: {
  part: PartType;
  material: MaterialGrade;
  tolerance: ToleranceClass;
  volume: number;
  hours: number;
  batch: number;
}): number {
  const { part, material, tolerance, volume, hours, batch } = input;
  // Non-linear in volume: stock size grows with volume, but the cut plan grows
  // only logarithmically.
  const materialCost = volume * material.price * (1 + 0.06 * Math.log1p(volume));
  // Non-linear in machining time (power law), moderated by the material's
  // machinability and the tolerance band.
  const machining =
    3000 *
    Math.pow(Math.max(0.05, hours), 1.6) *
    (0.85 + 0.15 * material.machinability) *
    (1 + 0.35 * (tolerance.factor - 1));
  // Interaction: a wide tolerance band costs more the larger the part.
  const interaction = 55 * volume * (tolerance.factor - 1);
  // Set-up cost amortised over the lot: 1/sqrt(batch), not linear.
  const setup = part.setup / Math.sqrt(Math.max(1, batch));
  return part.base + materialCost + machining + interaction + setup;
}

export type GenerationRegime = 'measured' | 'drift' | 'corrupted';

export interface GenerateOptions {
  count: number;
  /** Ingestion batch number stored on each row. */
  batch: number;
  seed?: number;
  regime?: GenerationRegime;
  /** Multiplier on the true process noise; 0.035 is the baseline. */
  noiseScale?: number;
}

function logUniform(rng: Rng, min: number, max: number): number {
  return Math.exp(Math.log(min) + rng() * (Math.log(max) - Math.log(min)));
}

/**
 * Generate measured rows. Every row cycles through the 20 part types so a
 * 200-row sample always contains all 20 parts; material and tolerance cycle on
 * co-prime strides, so all 15 categorical combinations appear too.
 */
export function generateMeasuredRows(project: MlProject, options: GenerateOptions): DataRow[] {
  const count = Math.max(1, Math.floor(options.count));
  const regime = options.regime ?? 'measured';
  const noise = options.noiseScale ?? 0.018;
  const rng = mulberry32(((options.seed ?? project.seed) ^ (options.batch * 2654435761)) >>> 0);
  const rows: DataRow[] = [];
  const stamp = nowIso();

  for (let index = 0; index < count; index += 1) {
    const partIndex = index % SAMPLE_PARTS.length;
    const cycle = Math.floor(index / SAMPLE_PARTS.length);
    const materialIndex = (index * 3 + cycle * 2) % SAMPLE_MATERIALS.length;
    const toleranceIndex = (index * 7 + cycle) % SAMPLE_TOLERANCES.length;
    const part = SAMPLE_PARTS[partIndex];
    const material = SAMPLE_MATERIALS[materialIndex];
    const tolerance = SAMPLE_TOLERANCES[toleranceIndex];

    const volume = Number(
      logUniform(rng, SAMPLE_RANGES.volume.min, SAMPLE_RANGES.volume.max).toFixed(1),
    );
    const hours = Number(logUniform(rng, SAMPLE_RANGES.hours.min, SAMPLE_RANGES.hours.max).toFixed(2));
    const batch = Math.round(logUniform(rng, SAMPLE_RANGES.batch.min, SAMPLE_RANGES.batch.max));

    const materialForRegime =
      regime === 'drift' ? { ...material, price: material.price * 1.12, machinability: material.machinability * 1.03 } : material;
    const baseCost = trueCost({ part, material: materialForRegime, tolerance, volume, hours, batch });
    const drifted = regime === 'drift' ? baseCost * 1.06 : baseCost;
    const measured = regime === 'corrupted' ? drifted * 0.18 + randomNormal(rng, 0, drifted * 0.9) : drifted;
    const noisy = measured * (1 + randomNormal(rng, 0, regime === 'corrupted' ? noise * 2.5 : noise));

    rows.push({
      id: newId('row', rng),
      values: {
        [SAMPLE_FEATURE_IDS.part]: part.label,
        [SAMPLE_FEATURE_IDS.material]: material.name,
        [SAMPLE_FEATURE_IDS.tolerance]: tolerance.name,
        [SAMPLE_FEATURE_IDS.volume]: volume,
        [SAMPLE_FEATURE_IDS.hours]: hours,
        [SAMPLE_FEATURE_IDS.batch]: batch,
      },
      y: Math.max(0, Number(noisy.toFixed(1))),
      source: options.batch === 0 ? 'sample' : 'virtual',
      at: stamp,
      batch: options.batch,
    });
  }
  return rows;
}

/** A readable specification for a prediction form's default row. */
export function sampleRowDefaults(project: MlProject, index = 12): Record<string, string | number> {
  const values: Record<string, string | number> = {};
  for (const spec of project.features) {
    if (spec.type === 'categorical') {
      values[spec.id] = spec.categories[index % Math.max(1, spec.categories.length)] ?? '';
    } else {
      const min = spec.min ?? 0;
      const max = spec.max ?? 1;
      values[spec.id] = Number((min + (max - min) * 0.4).toFixed(2));
    }
  }
  return values;
}
