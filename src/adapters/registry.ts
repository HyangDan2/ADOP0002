/**
 * The five studios of 白花館, addressed by hash so every view is linkable and the
 * browser's back button works (the same routing shape the other HD2Lab apps use).
 */

export type ToolId = 'sheet' | 'builder' | 'analyzer' | 'docs' | 'catalog';

export interface ToolMeta {
  id: ToolId;
  path: string;
  /** Japanese studio name, e.g. 白妙. */
  japanese: string;
  /** Functional label shown beside the Japanese name. */
  label: string;
  tagline: string;
  longDescription: string;
  phase: 1 | 2;
}

export const TOOLS: readonly ToolMeta[] = [
  {
    id: 'sheet',
    path: '#/sheet',
    japanese: '白妙',
    label: '原価シート',
    tagline: '数量と単価を、その場で原価に。',
    longDescription:
      'カテゴリごとの原価シート。行を編集すると総原価・単位原価・目標との差が即座に更新され、数式の行には fx の印が付きます。シナリオを切り替えれば同じシートが別の条件で計算されます。',
    phase: 1,
  },
  {
    id: 'builder',
    path: '#/builder',
    japanese: '花菱',
    label: '数式ビルダー',
    tagline: '計算のつながりを、目で確かめる。',
    longDescription:
      '数式がどの行から何を読んでいるかを有向グラフで表示します。ノードを選ぶと上流の入力と下流への影響が浮かび上がり、関数パレットと変数チップで数式を組み立てて、その場で検証・適用できます。',
    phase: 1,
  },
  {
    id: 'analyzer',
    path: '#/analyzer',
    japanese: '千草',
    label: 'データ分析',
    tagline: 'どこが動くと、いくら動くのか。',
    longDescription:
      '感度分析・モンテカルロ・ベンチマーク照合をまとめて扱う分析スタジオ。Phase 2 で有効化されます。現在の原価構造と上位費目はここでいつでも確認できます。',
    phase: 2,
  },
  {
    id: 'docs',
    path: '#/docs',
    japanese: '白羽',
    label: '仕様・監査',
    tagline: '計算の根拠を、そのまま残す。',
    longDescription:
      'モデルの要約・数式・診断・監査用 JSON をひとつの画面に。Phase 2 ではスナップショット間の差分と監査ログの通時比較が加わります。',
    phase: 2,
  },
  {
    id: 'catalog',
    path: '#/catalog',
    japanese: '花暦',
    label: '単価カタログ',
    tagline: '相場を、静かに持ち込む。',
    longDescription:
      'カテゴリ別の参考単価レンジ。検索して、そのまま原価シートの行として取り込めます。Phase 2 では外部ベンチマークの自動更新と社内実績との突合が加わります。',
    phase: 2,
  },
];

export function toolFromHash(hash: string): ToolMeta {
  const match = hash.match(/^#\/([a-z]+)/);
  const found = TOOLS.find((tool) => tool.id === match?.[1]);
  return found ?? TOOLS[0];
}

export function toolById(id: string | undefined): ToolMeta {
  return TOOLS.find((tool) => tool.id === id) ?? TOOLS[0];
}
