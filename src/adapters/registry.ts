/**
 * The five studios of 白花館, addressed by hash so every view is linkable and the
 * browser's back button works.
 *
 * Phase 1 scope correction moved the product from a BOM cost sheet to an ML
 * platform. The former studios (`sheet` / `builder` / `analyzer` / `docs` /
 * `catalog`) are kept in the repository for reference — their engine, tools and
 * tests still compile — but they are deliberately absent from `TOOLS`, so no
 * navigation path exposes the BOM calculator, formula parser, DAG builder or
 * scenario calculator as a default tab.
 */

export type ToolId = 'dashboard' | 'data' | 'arena' | 'predict' | 'insights';

export interface ToolMeta {
  id: ToolId;
  path: string;
  /** Japanese studio name shown beside the functional label. */
  japanese: string;
  label: string;
  tagline: string;
  longDescription: string;
}

export const TOOLS: readonly ToolMeta[] = [
  {
    id: 'dashboard',
    path: '#/dashboard',
    japanese: 'ダッシュボード',
    label: 'Dashboard',
    tagline: 'いま一番よく当てるモデルは、どれか。',
    longDescription:
      'Visual Research Center。グローバル／系統別チャンピオンに加え、モデル・アリーナ（VIS-01）・モデルの進化（VIS-02）・コスト感受性（VIS-03）・コスト地形（VIS-04）・モデル診断（VIS-05）・What-if（VIS-06）を切り替えて、費用の関係とモデルの発展を実際の予測から読み取ります。',
  },
  {
    id: 'data',
    path: '#/data',
    japanese: 'プロジェクト・データ',
    label: 'Project & Data',
    tagline: 'X と Y を、自分の言葉で定義する。',
    longDescription:
      'モデリング・プロジェクトの作成と実測データの管理。説明変数 X の数・型・範囲、目的変数 Y を宣言し、サンプル生成・CSV・手入力でデータを積み上げます。',
  },
  {
    id: 'arena',
    path: '#/arena',
    japanese: '学習・リーダーボード',
    label: 'Training & Arena',
    tagline: '7 つのアルゴリズムを、同じ土俵で。',
    longDescription:
      '7 種の回帰アルゴリズムを同一の分割・同一の CV で学習し、MAE・RMSE・R² で順位づけします。再学習の履歴とチャンピオン交代の判断もここに残ります。',
  },
  {
    id: 'predict',
    path: '#/predict',
    japanese: '予測シミュレーター',
    label: 'Predict',
    tagline: '新しい仕様から、原価を当てる。',
    longDescription:
      'スキーマから自動生成される入力フォームに新しい仕様 X を入れると、運用チャンピオンが Y を推定し、モデル情報と予測区間を返します。',
  },
  {
    id: 'insights',
    path: '#/insights',
    japanese: '分析・出力',
    label: 'AI & Export',
    tagline: '数字が語っていることを、言葉にする。',
    longDescription:
      '実際の評価結果（チャンピオン指標・残差・特徴量寄与・再学習差分）を AI ゲートウェイで分析します。接続がなくてもローカル解析が同じ画面に答えます。JSON / CSV / XLSX で出力できます。',
  },
];

/** Preserved in the repository, intentionally not routed. */
export const LEGACY_TOOL_IDS = ['sheet', 'builder', 'analyzer', 'docs', 'catalog'] as const;

export function toolFromHash(hash: string): ToolMeta {
  const match = hash.match(/^#\/([a-z]+)/);
  const found = TOOLS.find((tool) => tool.id === match?.[1]);
  return found ?? TOOLS[0];
}

export function toolById(id: string | undefined): ToolMeta {
  return TOOLS.find((tool) => tool.id === id) ?? TOOLS[0];
}
