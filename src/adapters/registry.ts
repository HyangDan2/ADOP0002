/**
 * WO-03/WO-04 — the workspace route table.
 *
 * The old top toolbar carried five studio chips. That navigation is now a
 * left-hand workspace drawer with four sections (PROJECT / MACHINE LEARNING /
 * RESEARCH / STORAGE). Every destination keeps a hash route, so views stay
 * linkable and the browser's back button still works.
 *
 * Legacy hashes (`#/dashboard`, `#/data`, `#/arena`) are aliases rather than
 * failures: links written before the refactor landed still open the right page.
 */

export type SectionId = 'project' | 'ml' | 'research' | 'storage';

export type PageId =
  | 'overview'
  | 'project'
  | 'schema'
  | 'dataset'
  | 'training'
  | 'registry'
  | 'history'
  | 'research-overview'
  | 'arena'
  | 'evolution'
  | 'landscape'
  | 'sensitivity'
  | 'diagnostics'
  | 'whatif'
  | 'predict'
  | 'insights'
  | 'snapshots';

export interface PageMeta {
  id: PageId;
  hash: string;
  section: SectionId;
  /** Japanese name shown beside the functional label. */
  japanese: string;
  label: string;
  tagline: string;
  longDescription: string;
}

export const SECTIONS: Array<{ id: SectionId; label: string; japanese: string }> = [
  { id: 'project', label: 'Project', japanese: 'プロジェクト' },
  { id: 'ml', label: 'Machine Learning', japanese: '機械学習' },
  { id: 'research', label: 'Research', japanese: '研究' },
  { id: 'storage', label: 'Storage', japanese: '保管' },
];

export const PAGES: readonly PageMeta[] = [
  {
    id: 'overview',
    hash: '#/overview',
    section: 'project',
    japanese: '概観',
    label: 'Overview',
    tagline: 'いまの状態を、5 つの要約で。',
    longDescription:
      'データ・チャンピオン・性能・学習の歩み・学習状況の 5 つだけを並べた要約です。詳しい分析は Research の各画面にあります。',
  },
  {
    id: 'project',
    hash: '#/project',
    section: 'project',
    japanese: 'プロジェクト',
    label: 'Projects',
    tagline: 'X と Y を、自分の言葉で定義する。',
    longDescription:
      'モデリング・プロジェクトの作成・切り替え・名前と説明の変更・複製・Import / Export。プロジェクトごとにデータもモデルも独立しています。',
  },
  {
    id: 'schema',
    hash: '#/schema',
    section: 'project',
    japanese: '変数定義',
    label: 'Variables X / Y',
    tagline: '何を説明変数にし、何を当てるのか。',
    longDescription:
      '説明変数 X の追加・並べ替え・範囲や水準の変更、目的変数 Y の名前と単位。変更が既存データに与える影響を先に示します。',
  },
  {
    id: 'dataset',
    hash: '#/dataset',
    section: 'project',
    japanese: 'データセット',
    label: 'Dataset',
    tagline: '実測値を、検索して、直して、積み上げる。',
    longDescription:
      '個別行の追加・修正・削除、複数選択しての一括削除、CSV Import / Export、検索・並べ替え・絞り込み。変更は Revision として残ります。',
  },
  {
    id: 'training',
    hash: '#/training',
    section: 'ml',
    japanese: '学習',
    label: 'Training',
    tagline: '7 つのアルゴリズムを、同じ土俵で。',
    longDescription:
      '7 種の回帰アルゴリズムを同一の分割・同一の CV で学習し、MAE・RMSE・R² で順位づけします。学習設定と評価結果を確認し、実行できます。',
  },
  {
    id: 'registry',
    hash: '#/registry',
    section: 'ml',
    japanese: 'モデル・レジストリ',
    label: 'Model Registry',
    tagline: 'どのモデルが、いま運用されているのか。',
    longDescription:
      '学習で生まれたモデル・バージョンを一覧し、名前と説明を付け、チャンピオンへの昇格・ロールバック・不要モデルの削除を行います。運用中のモデルは削除できません。',
  },
  {
    id: 'history',
    hash: '#/history',
    section: 'ml',
    japanese: '学習履歴',
    label: 'Training History',
    tagline: 'いつ、どのデータで、何を学んだか。',
    longDescription:
      '実行ごとの学習設定・評価結果・チャンピオン判定を読み返します。参照中のモデルや現在の評価サマリーは守られ、学習結果そのものは書き換えできません。',
  },
  {
    id: 'research-overview',
    hash: '#/research/overview',
    section: 'research',
    japanese: '研究概観',
    label: 'Overview',
    tagline: 'チャンピオン・リーダーボード・主要チャート。',
    longDescription:
      '研究センターの入口です。運用チャンピオン、アルゴリズム・リーダーボード、実測 vs 予測、残差、性能推移、再学習の履歴を 1 画面で読みます。',
  },
  {
    id: 'arena',
    hash: '#/research/arena',
    section: 'research',
    japanese: 'モデル・アリーナ',
    label: 'Model Arena',
    tagline: 'どのモデルが、どれだけ当てるか。',
    longDescription: '指標別にモデルを並べ、系統・ハイパーパラメータ・寄与を比較します。',
  },
  {
    id: 'evolution',
    hash: '#/research/evolution',
    section: 'research',
    japanese: 'モデルの進化',
    label: 'Model Evolution',
    tagline: 'データが増えるほど、当たるようになったか。',
    longDescription: 'ラウンドごとのアルゴリズム別スコアとチャンピオン交代を、同じ時間軸で重ねます。',
  },
  {
    id: 'landscape',
    hash: '#/research/landscape',
    section: 'research',
    japanese: 'コスト地形',
    label: 'Cost Landscape',
    tagline: '2 変数を動かすと、Y はどう変わるか。',
    longDescription: '2D ヒートマップと 3D 応答曲面で、費用の地形を読みます。',
  },
  {
    id: 'sensitivity',
    hash: '#/research/sensitivity',
    section: 'research',
    japanese: 'コスト感受性',
    label: 'Sensitivity',
    tagline: 'どの変数が、費用を動かしているのか。',
    longDescription: 'Permutation Importance、PDP、水準別分布で、各変数の効き方を見ます。',
  },
  {
    id: 'diagnostics',
    hash: '#/research/diagnostics',
    section: 'research',
    japanese: 'モデル診断',
    label: 'Diagnostics',
    tagline: 'どこで、どれだけ外しているのか。',
    longDescription: '残差・誤差分布・水準別誤差から、モデルの弱点を特定します。',
  },
  {
    id: 'whatif',
    hash: '#/research/whatif',
    section: 'research',
    japanese: 'What-if',
    label: 'What-if',
    tagline: '仕様を変えたら、いくらになるか。',
    longDescription: '基準仕様を保存し、1 つ動かして差分を確認します。全モデルの答えも並びます。',
  },
  {
    id: 'predict',
    hash: '#/predict',
    section: 'research',
    japanese: '予測',
    label: 'Prediction',
    tagline: '新しい仕様から、Y を当てる。',
    longDescription:
      'スキーマから自動生成される入力フォームに新しい仕様 X を入れると、運用チャンピオンが Y を推定し、予測区間を返します。',
  },
  {
    id: 'insights',
    hash: '#/insights',
    section: 'research',
    japanese: 'AI 研究',
    label: 'AI Research',
    tagline: '数字が語っていることを、言葉にする。',
    longDescription:
      '実際の評価結果（チャンピオン指標・残差・特徴量寄与・再学習差分）を AI ゲートウェイで分析します。接続がなくてもローカル解析が同じ画面に答えます。',
  },
  {
    id: 'snapshots',
    hash: '#/snapshots',
    section: 'storage',
    japanese: 'スナップショット',
    label: 'Snapshots',
    tagline: 'いまの状態を、あとで戻せるように。',
    longDescription:
      'プロジェクト・データ・評価サマリーを保存し、名前を変え、復元し、削除します。データセットとモデルの整合性を確認できます。',
  },
];

/** Old hash → new page. */
const ALIASES: Record<string, PageId> = {
  '#/dashboard': 'overview',
  '#/data': 'dataset',
  '#/arena': 'training',
};

export function pageById(id: string | undefined): PageMeta {
  return PAGES.find((page) => page.id === id) ?? PAGES[0];
}

export function pageFromHash(hash: string): PageMeta {
  const normalized = (hash || '').split('?')[0];
  const alias = ALIASES[normalized];
  if (alias) return pageById(alias);
  return PAGES.find((page) => page.hash === normalized) ?? PAGES[0];
}

export function canonicalHash(hash: string): string {
  return pageFromHash(hash).hash;
}

export function pagesBySection(section: SectionId): PageMeta[] {
  return PAGES.filter((page) => page.section === section);
}

/* ── Back-compat exports for anything still importing the studio table ── */

export type ToolId = PageId;

export interface ToolMeta {
  id: ToolId;
  path: string;
  japanese: string;
  label: string;
  tagline: string;
  longDescription: string;
}

export const TOOLS: readonly ToolMeta[] = PAGES.map((page) => ({
  id: page.id,
  path: page.hash,
  japanese: page.japanese,
  label: page.label,
  tagline: page.tagline,
  longDescription: page.longDescription,
}));

export function toolFromHash(hash: string): ToolMeta {
  const page = pageFromHash(hash);
  return TOOLS.find((tool) => tool.id === page.id) ?? TOOLS[0];
}

export function toolById(id: string | undefined): ToolMeta {
  return toolFromHash(pageById(id).hash);
}
