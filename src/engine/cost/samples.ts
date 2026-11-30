/**
 * Two realistic starting models, so 白花館 opens with data worth reading instead
 * of an empty grid, plus the sample unit-rate catalog behind `#/catalog`.
 *
 * Every number below is a plausible industry figure for the model's frame, not a
 * quotation: the sheet, the exports and the AI prompts all mark sample data as
 * sample. Both models are deliberately different shapes — a monthly SaaS run
 * rate that sits *above* its target cost, and a monthly hardware BOM that sits
 * just inside it — so the margin bar, the graph and the comparison drawer all
 * show something on first load.
 */

import type {
  BenchmarkDatum,
  CostCategory,
  CostLineItem,
  CostModel,
  ModelConstant,
  Scenario,
} from './types';

const SAMPLE_STAMP = '2026-11-30T00:00:00.000Z';

function item(
  id: string,
  code: string,
  name: string,
  categoryId: string,
  unit: string,
  quantity: number,
  unitCost: number,
  extra: Partial<CostLineItem> = {},
): CostLineItem {
  return { id, code, name, categoryId, unit, quantity, unitCost, ...extra };
}

function override(
  id: string,
  targetId: string,
  field: 'quantity' | 'unitCost' | 'value',
  value: number,
  target: 'item' | 'constant' = 'item',
  note?: string,
) {
  return { id, target, targetId, field, value, ...(note ? { note } : {}) };
}

/* ------------------------------------------------------------------ */
/* 1. Cloud SaaS AI platform — monthly run rate                        */
/* ------------------------------------------------------------------ */

const SAAS_CATEGORIES: CostCategory[] = [
  { id: 'cat-saas-labor', name: '人件費', nameEn: 'People', kind: 'labor', color: '#2f6b4f' },
  { id: 'cat-saas-cloud', name: 'クラウド', nameEn: 'Cloud', kind: 'cloud', color: '#3e7fa8' },
  { id: 'cat-saas-license', name: 'ソフトウェア', nameEn: 'Software', kind: 'license', color: '#8a6bb8' },
  { id: 'cat-saas-hardware', name: '設備', nameEn: 'Equipment', kind: 'hardware', color: '#a6763f' },
  { id: 'cat-saas-logistics', name: '物流・設置', nameEn: 'Logistics', kind: 'logistics', color: '#b06a6a' },
  { id: 'cat-saas-overhead', name: '間接費', nameEn: 'Overhead', kind: 'overhead', color: '#7b8478' },
];

const SAAS_CONSTANTS: ModelConstant[] = [
  { key: 'HEADCOUNT', label: 'エンジニア人数', value: 12, unit: '人' },
  { key: 'HOURS_PER_MONTH', label: '月間稼働時間', value: 162, unit: 'h' },
  { key: 'TENANTS', label: '契約テナント数', value: 120, unit: 'テナント' },
  { key: 'SEATS_PER_TENANT', label: '1テナントあたり席数', value: 40, unit: '席' },
  { key: 'USD_JPY', label: '為替レート', value: 152, unit: '円/USD' },
  { key: 'GPU_HOUR_USD', label: 'GPU 時間単価', value: 2.35, unit: 'USD/h' },
  { key: 'STORAGE_TB', label: '保存容量合計', value: 240, unit: 'TB' },
];

const SAAS_ITEMS: CostLineItem[] = [
  item('itm-saas-eng', 'ENG_LABOR', 'エンジニアリング人件費', 'cat-saas-labor', '人月', 12, 780000, {
    nameEn: 'Engineering payroll',
    notes: '正社員 12 名。社会保険・賞与を含む会社負担込みの月額。',
  }),
  item('itm-saas-support', 'SUPPORT_LABOR', 'カスタマーサポート人件費', 'cat-saas-labor', '人月', 4, 520000, {
    nameEn: 'Support payroll',
    notes: '一次受け 4 名。夜間はオンコールでカバー。',
  }),
  item('itm-saas-sre', 'SRE_ONCALL', 'SRE オンコール手当', 'cat-saas-labor', '人月', 3, 128250, {
    nameEn: 'SRE on-call',
    formula: '= ROUND(95000 * CLAMP(HEADCOUNT / 12, 0.9, 1.4), 0)',
    notes: '人数比で当番負荷が変わるため、基準単価に人数係数を掛けています。',
  }),
  item('itm-saas-compute', 'CLOUD_COMPUTE', 'コンピュート (vCPU 時間)', 'cat-saas-cloud', 'vCPU時', 260000, 4.2, {
    nameEn: 'Compute',
    notes: '本番 + ステージング + バッチ。夜間の自動スケールダウン込み。',
  }),
  item('itm-saas-gpu', 'CLOUD_GPU', 'GPU 推論 (時間)', 'cat-saas-cloud', 'GPU時', 7200, 357, {
    nameEn: 'GPU inference',
    formula: '= ROUND(GPU_HOUR_USD * USD_JPY, 1)',
    notes: 'A10 相当の時間単価。為替が動くとそのまま原価が動きます。',
  }),
  item('itm-saas-storage', 'CLOUD_STORAGE', 'オブジェクトストレージ', 'cat-saas-cloud', 'TB月', 240, 1450, {
    nameEn: 'Object storage',
  }),
  item('itm-saas-egress', 'CLOUD_EGRESS', 'データ転送 (下り)', 'cat-saas-cloud', 'GB', 42000, 6.8, {
    nameEn: 'Egress',
    notes: '顧客向けエクスポートと CDN 経由の配信。',
  }),
  item('itm-saas-llm', 'LLM_API', '生成 AI API 利用料', 'cat-saas-license', '1kトークン', 185000, 0.42, {
    nameEn: 'LLM API',
    notes: '月間 1.85 億トークン相当。入力と出力の混在平均単価。',
  }),
  item('itm-saas-obs', 'OBSERVABILITY', '監視 SaaS ライセンス', 'cat-saas-license', '月', 1, 380000, {
    nameEn: 'Observability SaaS',
  }),
  item('itm-saas-sec', 'SECURITY_SCAN', 'セキュリティ診断', 'cat-saas-license', '回', 12, 145000, {
    nameEn: 'Security audit',
    notes: '外部ベンダーによる月次診断。',
  }),
  item('itm-saas-edge', 'EDGE_APPLIANCE', 'エッジ端末 (36 か月償却)', 'cat-saas-hardware', '台', 24, 10556, {
    nameEn: 'Edge appliance',
    formula: '= ROUND(380000 / 36, 0)',
    notes: '顧客拠点に置く端末。1 台 38 万円を 36 か月で償却。',
  }),
  item('itm-saas-gpu-dep', 'GPU_DEPRECIATION', '自社 GPU サーバー償却', 'cat-saas-hardware', '台', 4, 87500, {
    nameEn: 'GPU server depreciation',
    formula: '= ROUND(4200000 / 48, 0)',
  }),
  item('itm-saas-shipping', 'SHIPPING', '端末発送・返送', 'cat-saas-logistics', '件', 45, 3200, {
    nameEn: 'Shipping',
  }),
  item('itm-saas-install', 'FIELD_INSTALL', '設置・現地作業', 'cat-saas-logistics', '件', 18, 48000, {
    nameEn: 'Field installation',
  }),
  item('itm-saas-office', 'OFFICE', 'オフィス・設備費', 'cat-saas-overhead', '坪', 62, 8500, {
    nameEn: 'Office',
  }),
  item('itm-saas-recruit', 'RECRUIT', '採用・研修費', 'cat-saas-overhead', '月', 1, 620000, {
    nameEn: 'Recruiting',
  }),
  item('itm-saas-alloc', 'ALLOC_FEE', '本社配賦', 'cat-saas-overhead', '月', 1, 915200, {
    nameEn: 'HQ allocation',
    formula: '= ROUND((ENG_LABOR + SUPPORT_LABOR) * 0.08, 0)',
    notes: '直接人件費の 8%。人件費が動けば配賦も連動します。',
  }),
  item('itm-saas-tax', 'TAX_ADMIN', '税務・会計顧問', 'cat-saas-overhead', '月', 1, 180000, {
    nameEn: 'Tax & accounting',
  }),
];

const SAAS_SCENARIOS: Scenario[] = [
  {
    id: 'scn-saas-base',
    name: 'Base',
    kind: 'base',
    note: '現行の契約条件と稼働実績。',
    overrides: [],
  },
  {
    id: 'scn-saas-optimistic',
    name: 'Optimistic',
    kind: 'optimistic',
    note: 'GPU 調達改善・解約防止・診断回数の見直し。',
    overrides: [
      override('ov-saas-o1', 'itm-saas-gpu', 'unitCost', 318, 'item', 'GPU 時間単価の再交渉'),
      override('ov-saas-o2', 'itm-saas-egress', 'quantity', 36000),
      override('ov-saas-o3', 'itm-saas-sec', 'quantity', 8),
      override('ov-saas-o4', 'HEADCOUNT', 'value', 10, 'constant', '採用を 2 名絞る'),
      override('ov-saas-o5', 'TENANTS', 'value', 130, 'constant'),
      override('ov-saas-o6', 'itm-saas-obs', 'unitCost', 330000),
    ],
  },
  {
    id: 'scn-saas-conservative',
    name: 'Conservative',
    kind: 'conservative',
    note: '円安・利用増・解約 12 件。',
    overrides: [
      override('ov-saas-c1', 'USD_JPY', 'value', 168, 'constant', '円安による GPU 単価上昇'),
      override('ov-saas-c2', 'itm-saas-compute', 'quantity', 310000),
      override('ov-saas-c3', 'itm-saas-llm', 'quantity', 240000),
      override('ov-saas-c4', 'itm-saas-sec', 'quantity', 16),
      override('ov-saas-c5', 'TENANTS', 'value', 108, 'constant'),
      override('ov-saas-c6', 'HEADCOUNT', 'value', 13, 'constant'),
    ],
  },
];

export function createSaasSample(): CostModel {
  return {
    schemaVersion: 1,
    id: 'model-saas-ai-platform',
    name: 'Cloud SaaS AI プラットフォーム 月次原価',
    nameEn: 'Cloud SaaS AI Platform — monthly run rate',
    description:
      '120 テナント・40 席/テナントの B2B SaaS を月次で回すときの原価モデル。人件費・クラウド・ライセンスの3層が全体の 8 割を占め、現状は目標原価を上回っています。',
    currency: 'JPY',
    categories: SAAS_CATEGORIES,
    items: SAAS_ITEMS,
    constants: SAAS_CONSTANTS,
    scenarios: SAAS_SCENARIOS,
    economics: {
      outputUnits: 120,
      outputUnitName: 'テナント',
      targetUnitPrice: 220000,
      targetMarginRate: 0.35,
    },
    createdAt: SAMPLE_STAMP,
    updatedAt: SAMPLE_STAMP,
  };
}

/* ------------------------------------------------------------------ */
/* 2. Precision optical unit — monthly BOM                             */
/* ------------------------------------------------------------------ */

const HW_CATEGORIES: CostCategory[] = [
  { id: 'cat-hw-material', name: '材料', nameEn: 'Material', kind: 'material', color: '#a6763f' },
  { id: 'cat-hw-process', name: '加工', nameEn: 'Process', kind: 'labor', color: '#2f6b4f' },
  { id: 'cat-hw-outsource', name: '外注・物流', nameEn: 'Outsourced', kind: 'logistics', color: '#3e7fa8' },
  { id: 'cat-hw-overhead', name: '製造間接費', nameEn: 'Factory overhead', kind: 'overhead', color: '#7b8478' },
  { id: 'cat-hw-quality', name: '品質・損失', nameEn: 'Quality & loss', kind: 'other', color: '#b06a6a' },
];

const HW_CONSTANTS: ModelConstant[] = [
  { key: 'MONTHLY_UNITS', label: '月産台数', value: 2400, unit: '台' },
  { key: 'YIELD', label: '歩留まり', value: 0.94, unit: '' },
  { key: 'SCRAP_RATE', label: '不良率', value: 0.06, unit: '' },
  { key: 'SETUP_LOTS', label: '段取りロット数', value: 24, unit: 'ロット' },
  { key: 'WAFER_COST', label: 'ウェハー単価', value: 4200, unit: '円' },
];

const HW_ITEMS: CostLineItem[] = [
  item('itm-hw-lens', 'LENS_BLANK', '光学レンズ素材', 'cat-hw-material', '枚', 2500, 3850, {
    nameEn: 'Optical lens blank',
    notes: '月産 2,400 台に対し、段取り分を含めて 2,500 枚を投入。',
  }),
  item('itm-hw-coating', 'COATING_MAT', '多層コーティング材', 'cat-hw-material', 'ロット', 24, 96000, {
    nameEn: 'Coating material',
    notes: '1 ロットで 100 枚前後を処理。',
  }),
  item('itm-hw-housing', 'HOUSING_AL', 'アルミ筐体 (切削)', 'cat-hw-material', '個', 2400, 2750, {
    nameEn: 'Aluminium housing',
  }),
  item('itm-hw-pcb', 'PCB_ASSY', '回路基板アセンブリ', 'cat-hw-material', '枚', 2400, 2150, {
    nameEn: 'PCB assembly',
  }),
  item('itm-hw-pack', 'PACKAGING', '梱包材', 'cat-hw-material', '個', 2400, 380, {
    nameEn: 'Packaging',
  }),
  item('itm-hw-polish', 'POLISH_HOURS', '研磨加工', 'cat-hw-process', '時間', 960, 5400, {
    nameEn: 'Polishing',
    notes: '1 台あたり 0.4 時間。熟練工の社内単価。',
  }),
  item('itm-hw-coat-hours', 'COAT_HOURS', 'コーティング作業', 'cat-hw-process', '時間', 420, 6100, {
    nameEn: 'Coating operation',
  }),
  item('itm-hw-assy', 'ASSY_HOURS', '組立', 'cat-hw-process', '時間', 720, 4800, {
    nameEn: 'Assembly',
  }),
  item('itm-hw-metrology', 'METROLOGY', '干渉計検査', 'cat-hw-process', '時間', 480, 7400, {
    nameEn: 'Interferometry',
    notes: '全数検査。1 台 12 分。',
  }),
  item('itm-hw-outsource', 'OUTSOURCE_POLISH', '外注 特級研磨', 'cat-hw-outsource', '件', 320, 18500, {
    nameEn: 'Outsourced fine polishing',
  }),
  item('itm-hw-freight', 'FREIGHT', '出荷運賃', 'cat-hw-outsource', '件', 2400, 640, {
    nameEn: 'Freight',
  }),
  item('itm-hw-qc', 'QC_SAMPLING', '抜取検査 外注', 'cat-hw-outsource', '件', 120, 9800, {
    nameEn: 'Sampling inspection',
  }),
  item('itm-hw-clean', 'CLEANROOM', 'クリーンルーム維持', 'cat-hw-overhead', 'm²月', 180, 3200, {
    nameEn: 'Cleanroom',
  }),
  item('itm-hw-tool', 'TOOL_WEAR', '工具摩耗', 'cat-hw-overhead', 'セット', 36, 42000, {
    nameEn: 'Tool wear',
  }),
  item('itm-hw-rent', 'FACTORY_RENT', '工場賃借料', 'cat-hw-overhead', '月', 1, 2850000, {
    nameEn: 'Factory rent',
  }),
  item('itm-hw-dep', 'EQUIP_DEPRECIATION', '設備償却', 'cat-hw-overhead', '月', 1, 1600000, {
    nameEn: 'Equipment depreciation',
    formula: '= ROUND(96000000 / 60, 0)',
    notes: '9,600 万円の設備を 60 か月で償却。',
  }),
  item('itm-hw-reject', 'REJECT_COST', '不良損失', 'cat-hw-quality', '個', 144, 8750, {
    nameEn: 'Scrap loss',
    formula: '= ROUND(LENS_BLANK.rate + PCB_ASSY.rate + HOUSING_AL.rate, 0)',
    notes: '不良 6%。失うのは素材単価の合計で、加工費は回収できません。',
  }),
  item('itm-hw-dept', 'DEPT_OVERHEAD', '製造間接費配賦', 'cat-hw-quality', '式', 1, 3245880, {
    nameEn: 'Department overhead',
    formula: '= ROUND((POLISH_HOURS + COAT_HOURS + ASSY_HOURS + METROLOGY) * 0.22, 0)',
    notes: '直接加工費の 22%。',
  }),
];

const HW_SCENARIOS: Scenario[] = [
  { id: 'scn-hw-base', name: 'Base', kind: 'base', note: '現行の歩留まりと調達条件。', overrides: [] },
  {
    id: 'scn-hw-optimistic',
    name: 'Optimistic',
    kind: 'optimistic',
    note: '基板の再調達と研磨時間の短縮。',
    overrides: [
      override('ov-hw-o1', 'itm-hw-pcb', 'unitCost', 2050),
      override('ov-hw-o2', 'itm-hw-reject', 'quantity', 96),
      override('ov-hw-o3', 'itm-hw-outsource', 'quantity', 280),
      override('ov-hw-o4', 'itm-hw-polish', 'quantity', 900),
    ],
  },
  {
    id: 'scn-hw-conservative',
    name: 'Conservative',
    kind: 'conservative',
    note: 'レンズ素材の値上げと工具交換の増加。',
    overrides: [
      override('ov-hw-c1', 'itm-hw-lens', 'unitCost', 4250),
      override('ov-hw-c2', 'itm-hw-polish', 'quantity', 1080),
      override('ov-hw-c3', 'itm-hw-rent', 'unitCost', 2950000),
      override('ov-hw-c4', 'itm-hw-reject', 'quantity', 168),
    ],
  },
];

export function createHardwareSample(): CostModel {
  return {
    schemaVersion: 1,
    id: 'model-precision-optics-bom',
    name: '精密光学ユニット 月次 BOM 原価',
    nameEn: 'Precision optical unit — monthly BOM',
    description:
      '月産 2,400 台の精密光学ユニット。素材 4 割・加工 2.5 割の構造で、歩留まりと外注研磨が利益を左右します。現状は目標原価をわずかに下回っています。',
    currency: 'JPY',
    categories: HW_CATEGORIES,
    items: HW_ITEMS,
    constants: HW_CONSTANTS,
    scenarios: HW_SCENARIOS,
    economics: {
      outputUnits: 2400,
      outputUnitName: '台',
      targetUnitPrice: 36000,
      targetMarginRate: 0.3,
    },
    createdAt: SAMPLE_STAMP,
    updatedAt: SAMPLE_STAMP,
  };
}

export const SAMPLE_FACTORIES: Array<{ key: string; label: string; create: () => CostModel }> = [
  { key: 'saas', label: 'Cloud SaaS AI プラットフォーム', create: createSaasSample },
  { key: 'hardware', label: '精密光学ユニット BOM', create: createHardwareSample },
];

/* ------------------------------------------------------------------ */
/* Sample unit-rate catalog                                            */
/* ------------------------------------------------------------------ */

const CATALOG_STAMP = '2026-10-01';

export const SAMPLE_CATALOG: BenchmarkDatum[] = [
  {
    id: 'cat-rate-gpu',
    source: '社内クラウド請求 (2026 上期)',
    label: 'GPU 推論 (A10 相当)',
    categoryKind: 'cloud',
    unit: 'GPU時',
    typical: 357,
    min: 298,
    max: 468,
    currency: 'JPY',
    region: 'JP',
    capturedAt: CATALOG_STAMP,
    note: '為替 152 円換算。リザーブドで 2 割程度下がる事例あり。',
  },
  {
    id: 'cat-rate-vcpu',
    source: '社内クラウド請求 (2026 上期)',
    label: 'コンピュート',
    categoryKind: 'cloud',
    unit: 'vCPU時',
    typical: 4.2,
    min: 3.1,
    max: 6.4,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-storage',
    source: 'クラウド定価 (2026)',
    label: 'オブジェクトストレージ',
    categoryKind: 'cloud',
    unit: 'TB月',
    typical: 1450,
    min: 900,
    max: 2400,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-egress',
    source: 'クラウド定価 (2026)',
    label: 'データ転送 (下り)',
    categoryKind: 'cloud',
    unit: 'GB',
    typical: 6.8,
    min: 3.2,
    max: 12,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-llm',
    source: 'API 定価 (混在平均)',
    label: '生成 AI API',
    categoryKind: 'license',
    unit: '1kトークン',
    typical: 0.42,
    min: 0.18,
    max: 1.35,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
    note: '入力主体か出力主体かで大きく変わるため、混在比率をメモに残すこと。',
  },
  {
    id: 'cat-rate-obs',
    source: 'ベンダー見積 (2026)',
    label: '監視 SaaS',
    categoryKind: 'license',
    unit: '月',
    typical: 380000,
    min: 210000,
    max: 620000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-sec',
    source: '外部診断ベンダー見積',
    label: 'セキュリティ診断',
    categoryKind: 'license',
    unit: '回',
    typical: 145000,
    min: 90000,
    max: 260000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-eng',
    source: '2026 採用市場 (首都圏)',
    label: 'エンジニア人件費',
    categoryKind: 'labor',
    unit: '人月',
    typical: 780000,
    min: 620000,
    max: 1050000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
    note: '会社負担込み。フリーランスは別表。',
  },
  {
    id: 'cat-rate-support',
    source: '2026 採用市場',
    label: 'カスタマーサポート人件費',
    categoryKind: 'labor',
    unit: '人月',
    typical: 520000,
    min: 430000,
    max: 640000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-polish',
    source: '社内工数実績 (2026 上期)',
    label: '研磨加工',
    categoryKind: 'labor',
    unit: '時間',
    typical: 5400,
    min: 4600,
    max: 6800,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-lens',
    source: '調達実績 (2026)',
    label: '光学レンズ素材',
    categoryKind: 'material',
    unit: '枚',
    typical: 3850,
    min: 3300,
    max: 4600,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-housing',
    source: '調達実績 (2026)',
    label: 'アルミ筐体 (切削)',
    categoryKind: 'material',
    unit: '個',
    typical: 2750,
    min: 2400,
    max: 3400,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-pcb',
    source: '調達実績 (2026)',
    label: '回路基板アセンブリ',
    categoryKind: 'material',
    unit: '枚',
    typical: 2150,
    min: 1850,
    max: 2700,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-edge',
    source: '調達実績 (2026)',
    label: 'エッジ端末',
    categoryKind: 'hardware',
    unit: '台',
    typical: 380000,
    min: 320000,
    max: 460000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-gpu-server',
    source: '調達実績 (2026)',
    label: 'GPU サーバー',
    categoryKind: 'hardware',
    unit: '台',
    typical: 4200000,
    min: 3600000,
    max: 5600000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-shipping',
    source: '物流見積 (2026)',
    label: '端末発送',
    categoryKind: 'logistics',
    unit: '件',
    typical: 3200,
    min: 2400,
    max: 4300,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-install',
    source: '協力会社見積 (2026)',
    label: '設置・現地作業',
    categoryKind: 'logistics',
    unit: '件',
    typical: 48000,
    min: 38000,
    max: 62000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-office',
    source: '不動産相場 (2026)',
    label: 'オフィス・設備費',
    categoryKind: 'overhead',
    unit: '坪',
    typical: 8500,
    min: 6200,
    max: 13000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-rent',
    source: '不動産相場 (2026)',
    label: '工場賃借料',
    categoryKind: 'overhead',
    unit: '月',
    typical: 2850000,
    min: 2200000,
    max: 3600000,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
  {
    id: 'cat-rate-cleanroom',
    source: '施設実績 (2026)',
    label: 'クリーンルーム維持',
    categoryKind: 'overhead',
    unit: 'm²月',
    typical: 3200,
    min: 2400,
    max: 4200,
    currency: 'JPY',
    capturedAt: CATALOG_STAMP,
  },
];
