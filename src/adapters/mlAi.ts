/**
 * AI & Export studio — the gateway half.
 *
 * The ML-result the panel sends is a numeric summary (metrics, importances,
 * residual diagnostics, retraining deltas). Raw measured rows never leave the
 * browser: the gateway does not need them to explain a leaderboard.
 *
 * If no connection is configured, or the call fails, the deterministic analyzer
 * answers instead and the panel says so — it never presents a local result as an
 * AI answer.
 */

import { completeText, loadAiSettings, sessionApiKey, validateAiSettings, type AiConnectionSettings } from './aiAdapter';
import { analyzeMlRun, mlSummaryPayload, type MlInsight } from '../engine/ml/insight';
import type { EvolutionEntry, MlProject, TrainingRun } from '../engine/ml/types';

const SYSTEM_PROMPT = [
  'あなたは製造業の原価・品質データを扱う機械学習アナリストです。',
  '与えられた数値サマリーだけを根拠に、モデルの評価結果を解釈してください。',
  '数値を作らないでください。計算は与えられた値だけから行い、根拠を evidence に書いてください。',
  '観測された事実と推測を区別し、推測は「可能性」として書いてください。',
  '出力は JSON 配列のみ:',
  '[{"kind":"champion|family|residual|features|retraining|data","title":"...","detail":"...",',
  '"evidence":["..."],"confidence":0.0}]',
].join('\n');

export function buildMlPrompt(run: TrainingRun, project: MlProject, evolution: EvolutionEntry[]): string {
  const payload = mlSummaryPayload(run, project, evolution);
  return [
    `${project.name} の学習結果を分析してください。`,
    'チャンピオンの妥当性、系統間の差、残差パターン、特徴量の寄与、再学習の意思決定、データ量の観点で最大 6 件のインサイトを返してください。',
    '```json',
    JSON.stringify(payload),
    '```',
  ].join('\n');
}

function extractJsonArray(text: string): unknown[] {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : trimmed;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start < 0 || end < start) return [];
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const KINDS = new Set(['champion', 'family', 'residual', 'features', 'retraining', 'data']);

export function parseAiInsights(text: string): MlInsight[] {
  const entries = extractJsonArray(text);
  const insights: MlInsight[] = [];
  for (const [index, entry] of entries.entries()) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const title = typeof record.title === 'string' ? record.title.trim() : '';
    if (!title) continue;
    const kind = typeof record.kind === 'string' && KINDS.has(record.kind) ? (record.kind as MlInsight['kind']) : 'champion';
    const confidence = Number(record.confidence);
    insights.push({
      id: `ai-${index + 1}`,
      kind,
      title,
      detail: typeof record.detail === 'string' ? record.detail : '',
      evidence: Array.isArray(record.evidence)
        ? record.evidence.filter((value): value is string => typeof value === 'string').slice(0, 6)
        : [],
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.5,
      origin: 'ai',
    });
  }
  return insights.slice(0, 6);
}

export interface MlAnalysisResult {
  insights: MlInsight[];
  origin: 'local-ml' | 'ai';
  fallbackReason?: string;
  elapsedMs: number;
}

export async function analyzeMlWithGateway(
  run: TrainingRun,
  project: MlProject,
  evolution: EvolutionEntry[],
  options: { settings?: AiConnectionSettings; apiKey?: string | null } = {},
): Promise<MlAnalysisResult> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const stop = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
  const local = analyzeMlRun(run, project, evolution);
  const settings = options.settings ?? loadAiSettings();
  const apiKey = options.apiKey ?? sessionApiKey.get();

  if (!settings.enabled || settings.provider === 'local') {
    // Answering silently here made the button look broken in the default
    // (local) configuration: nothing on screen changed. Say why the local
    // analyzer answered, so the click always has a visible result.
    return {
      insights: local,
      origin: 'local-ml',
      fallbackReason: settings.provider === 'local'
        ? 'AI 接続が未設定（ローカルモード）のため、同じ数値からのローカル解析を表示しています。接続設定で外部モデルを使えます。'
        : 'AI 接続がオフになっているため、同じ数値からのローカル解析を表示しています。接続設定で有効にできます。',
      elapsedMs: stop(),
    };
  }
  const validation = validateAiSettings(settings);
  if (!validation.ok) {
    return {
      insights: local,
      origin: 'local-ml',
      fallbackReason: `接続設定を確認してください: ${validation.messages.join(' ')}`,
      elapsedMs: stop(),
    };
  }
  if (!apiKey) {
    return {
      insights: local,
      origin: 'local-ml',
      fallbackReason: 'API キーが未入力のため、ローカル解析を表示しています。',
      elapsedMs: stop(),
    };
  }
  try {
    const text = await completeText(settings, apiKey, SYSTEM_PROMPT, buildMlPrompt(run, project, evolution));
    const insights = parseAiInsights(text);
    if (insights.length === 0) throw new Error('インサイトが空でした');
    return { insights, origin: 'ai', elapsedMs: stop() };
  } catch (error) {
    return {
      insights: local,
      origin: 'local-ml',
      fallbackReason: `AI に接続できませんでした（${error instanceof Error ? error.message : String(error)}）。ローカル解析を表示しています。`,
      elapsedMs: stop(),
    };
  }
}
