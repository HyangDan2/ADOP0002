/**
 * WO-05 — hybrid AI adapter layer.
 *
 * Two engines sit behind one interface:
 *
 * - `local-rules` is deterministic, offline, and always available. It reads the
 *   evaluation the sheet is already showing and turns it into concrete,
 *   quantified proposals. Nothing leaves the browser.
 * - `ai` is BYOK and browser-direct. The user's key lives in this tab's memory
 *   only (never in storage, never in an export), the endpoint must be https, and
 *   a request is sent only when the user presses the button that says so. If the
 *   call fails for any reason, the local engine's proposals are returned instead,
 *   so the panel is never empty and never pretends a network answer arrived.
 */

import type {
  CostModel,
  EvolutionProposal,
  ModelEvaluation,
} from '../engine/cost/types';
import { SAMPLE_CATALOG } from '../engine/cost/samples';
import { formatCompactMoney, formatPercent, formatRate } from '../lib/format';

export type AiProvider = 'local' | 'openai' | 'anthropic' | 'gemini' | 'custom';

export interface AiConnectionSettings {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  /** Off by default: the local engine needs no connection. */
  enabled: boolean;
}

export interface ProviderProfile {
  id: Exclude<AiProvider, 'local'>;
  label: string;
  baseUrl: string;
  model: string;
  docs: string;
  note: string;
}

export const PROVIDER_PROFILES: ProviderProfile[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    docs: 'https://platform.openai.com/api-keys',
    note: 'Chat Completions 互換。社内ゲートウェイもここに当てられます。',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5',
    docs: 'https://console.anthropic.com/settings/keys',
    note: 'Messages API。ブラウザから直接呼ぶため CORS 許可が必要です。',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    docs: 'https://aistudio.google.com/apikey',
    note: 'generateContent。キーはクエリではなくヘッダーで送ります。',
  },
  {
    id: 'custom',
    label: 'カスタム (OpenAI 互換)',
    baseUrl: '',
    model: '',
    docs: '',
    note: '社内 LLM ゲートウェイ。https か、localhost のみ http を許可します。',
  },
];

export const DEFAULT_AI_SETTINGS: AiConnectionSettings = {
  provider: 'local',
  baseUrl: '',
  model: '',
  temperature: 0.2,
  maxOutputTokens: 1200,
  enabled: false,
};

const SETTINGS_KEY = 'adop0002.ai.settings.v1';

/** The key never touches storage — only this tab's memory. */
let sessionKey: string | null = null;
export const sessionApiKey = {
  get(): string | null {
    return sessionKey;
  },
  set(value: string | null): void {
    sessionKey = value && value.trim() ? value.trim() : null;
  },
  clear(): void {
    sessionKey = null;
  },
  /** Whether a key is held, without ever returning it to a component tree. */
  present(): boolean {
    return Boolean(sessionKey);
  },
};

export function profileFor(provider: AiProvider): ProviderProfile | undefined {
  return PROVIDER_PROFILES.find((profile) => profile.id === provider);
}

export function loadAiSettings(): AiConnectionSettings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SETTINGS_KEY) : null;
    if (!raw) return { ...DEFAULT_AI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AiConnectionSettings>;
    return normalizeAiSettings(parsed);
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function normalizeAiSettings(input: Partial<AiConnectionSettings> | undefined): AiConnectionSettings {
  const provider = (['local', 'openai', 'anthropic', 'gemini', 'custom'] as AiProvider[]).includes(
    (input?.provider ?? 'local') as AiProvider,
  )
    ? ((input?.provider ?? 'local') as AiProvider)
    : 'local';
  const profile = profileFor(provider);
  const temperature = Number(input?.temperature);
  const maxOutputTokens = Number(input?.maxOutputTokens);
  return {
    provider,
    baseUrl: typeof input?.baseUrl === 'string' ? input.baseUrl.trim() : profile?.baseUrl ?? '',
    model: typeof input?.model === 'string' ? input.model.trim() : profile?.model ?? '',
    temperature: Number.isFinite(temperature) ? Math.min(2, Math.max(0, temperature)) : DEFAULT_AI_SETTINGS.temperature,
    maxOutputTokens: Number.isFinite(maxOutputTokens)
      ? Math.min(8000, Math.max(64, Math.round(maxOutputTokens)))
      : DEFAULT_AI_SETTINGS.maxOutputTokens,
    enabled: Boolean(input?.enabled),
  };
}

export function saveAiSettings(settings: AiConnectionSettings): { ok: boolean; error?: string } {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeAiSettings(settings)));
    return { ok: true };
  } catch {
    return { ok: false, error: '設定を保存できませんでした（保存領域が使えない可能性があります）。' };
  }
}

/* ------------------------------ validation ------------------------------ */

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** `https` only, except a loopback gateway on plain http. */
export function validateBaseUrl(raw: string): { ok: boolean; url?: string; error?: string } {
  const value = raw.trim();
  if (!value) return { ok: false, error: 'エンドポイントを入力してください。' };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: 'URL の形式が正しくありません（https://…）。' };
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
    return { ok: false, error: 'https のエンドポイントを指定してください（localhost のみ http 可）。' };
  }
  const cleaned = url.toString().replace(/\/$/, '');
  return { ok: true, url: cleaned };
}

export function endpointFor(settings: AiConnectionSettings): string {
  const base = settings.baseUrl.replace(/\/$/, '').replace(/\/(chat\/completions|messages)$/, '');
  switch (settings.provider) {
    case 'openai':
    case 'custom':
      return `${base}/chat/completions`;
    case 'anthropic':
      return `${base}/messages`;
    case 'gemini':
      return `${base}/models/${encodeURIComponent(settings.model)}:generateContent`;
    default:
      return base;
  }
}

export function validateAiSettings(settings: AiConnectionSettings): {
  ok: boolean;
  fields: Partial<Record<'baseUrl' | 'model' | 'maxOutputTokens', string>>;
  messages: string[];
} {
  const fields: Partial<Record<'baseUrl' | 'model' | 'maxOutputTokens', string>> = {};
  const messages: string[] = [];
  if (settings.provider === 'local') return { ok: true, fields, messages };
  const url = validateBaseUrl(settings.baseUrl);
  if (!url.ok) {
    fields.baseUrl = url.error;
    messages.push(url.error ?? '');
  }
  if (!settings.model.trim()) {
    fields.model = 'モデル名を入力してください。';
    messages.push(fields.model);
  }
  if (!Number.isFinite(settings.maxOutputTokens) || settings.maxOutputTokens < 64) {
    fields.maxOutputTokens = '出力上限は 64 以上にしてください。';
    messages.push(fields.maxOutputTokens);
  }
  return { ok: messages.length === 0, fields, messages: messages.filter(Boolean) };
}

/* --------------------------- deterministic engine ------------------------ */

function proposalId(kind: string, index: number): string {
  return `local-${kind}-${index}`;
}

/**
 * Local rule engine. The order is fixed (target → concentration → benchmark →
 * formula health) so the same model always yields the same list, which is what
 * makes it testable and trustworthy.
 */
export function proposeLocally(model: CostModel, evaluation: ModelEvaluation): EvolutionProposal[] {
  const proposals: EvolutionProposal[] = [];
  const currency = model.currency;
  const sorted = [...evaluation.items].sort((a, b) => b.amount - a.amount);
  const total = evaluation.grandTotal;

  // R1 — the model is over its target: name the three largest levers.
  if (evaluation.margin.costVariance > 0 && sorted.length > 0) {
    const top = sorted.slice(0, 3);
    const savings = top.reduce((sum, item) => sum + item.amount * 0.08, 0);
    proposals.push({
      id: proposalId('cost-reduction', proposals.length),
      kind: 'cost-reduction',
      title: `上位 3 費目の 8% 改善で ${formatCompactMoney(savings, currency)} の余地`,
      detail:
        `総原価は目標を ${formatCompactMoney(evaluation.margin.costVariance, currency)} 上回っています。` +
        `金額の大きい ${top.map((item) => item.code).join(' / ')} から 8% ずつ交渉・見直しを進めると、` +
        `目標超過分の約 ${formatPercent(Math.min(1, savings / Math.max(1, evaluation.margin.costVariance)), 0)} を埋められます。`,
      estimatedImpact: Math.round(-savings),
      confidence: 0.72,
      origin: 'local-rules',
      evidence: top.map(
        (item) =>
          `${item.code}: ${formatCompactMoney(item.amount, currency)}（構成比 ${formatPercent(item.share)}、単価 ${formatRate(item.unitCost)}）`,
      ),
    });
  }

  // R2 — one category dominating the cost base is a concentration risk.
  const dominant = [...evaluation.categories].sort((a, b) => b.share - a.share)[0];
  if (dominant && dominant.itemCount > 0 && dominant.share >= 0.35) {
    proposals.push({
      id: proposalId('structure', proposals.length),
      kind: 'structure',
      title: `${dominant.name} が原価の ${formatPercent(dominant.share)} を占めています`,
      detail:
        `${dominant.name} の 1 カテゴリに原価が集中しています。ここが 10% 動くと総原価は ` +
        `${formatCompactMoney(total * dominant.share * 0.1, currency)} 動きます。上位 2〜3 費目の契約条件を四半期ごとに確認し、` +
        '単価カタログと突き合わせておくと安全です。',
      estimatedImpact: Math.round(-total * dominant.share * 0.1),
      confidence: 0.6,
      origin: 'local-rules',
      evidence: [
        `${dominant.name}: ${formatCompactMoney(dominant.subtotal, currency)} / ${dominant.itemCount} 品目`,
        `全体: ${formatCompactMoney(total, currency)}`,
      ],
    });
  }

  // R3 — a rate outside the range of the catalog entry the row was created from.
  // The link is explicit (`benchmarkId`), so a row is never compared with an
  // unrelated rate that happens to share a unit.
  for (const item of sorted) {
    if (item.usesFormula) continue;
    const source = model.items.find((entry) => entry.id === item.itemId);
    const benchmark = SAMPLE_CATALOG.find((entry) => entry.id === source?.benchmarkId);
    if (!benchmark) continue;
    if (item.unitCost <= benchmark.max) continue;
    const gap = (item.unitCost - benchmark.typical) * item.quantity;
    proposals.push({
      id: proposalId('catalog', proposals.length),
      kind: 'catalog',
      title: `${item.code} の単価がカタログ上限を超えています`,
      detail:
        `単価 ${formatRate(item.unitCost)} は参考レンジ ${formatRate(benchmark.min)}–${formatRate(benchmark.max)} ` +
        `（標準 ${formatRate(benchmark.typical)}）の外側です。標準値まで戻せば ${formatCompactMoney(gap, currency)} の差になります。`,
      targetItemId: item.itemId,
      targetCode: item.code,
      estimatedImpact: Math.round(-gap),
      confidence: 0.55,
      origin: 'local-rules',
      evidence: [`出典: ${benchmark.source}`, `基準日: ${benchmark.capturedAt}`, `単位: ${benchmark.unit}`],
    });
    break;
  }

  // R4 — data health: an unparsable formula hides every number downstream.
  const errors = evaluation.issues.filter((issue) => issue.severity === 'error').slice(0, 2);
  for (const issue of errors) {
    proposals.push({
      id: proposalId('formula', proposals.length),
      kind: 'formula',
      title: `数式エラー: ${issue.itemCode ?? 'モデル全体'}`,
      detail: `${issue.message} この行は 0 として計算され、参照している行にも影響します。`,
      ...(issue.itemId ? { targetItemId: issue.itemId } : {}),
      ...(issue.itemCode ? { targetCode: issue.itemCode } : {}),
      confidence: 0.95,
      origin: 'local-rules',
      evidence: ['エンジン診断', issue.code],
    });
  }

  return proposals;
}

/* ------------------------------- AI request ----------------------------- */

export interface ProposeRequest {
  model: CostModel;
  evaluation: ModelEvaluation;
  /** Free-text instruction from the user, e.g. "クラウド費だけ見て". */
  prompt?: string;
}

export interface ProposeResult {
  proposals: EvolutionProposal[];
  origin: 'local-rules' | 'ai';
  /** Present when the AI path failed and local rules were used instead. */
  fallbackReason?: string;
  elapsedMs: number;
}

const SYSTEM_PROMPT = [
  'あなたは製造業と SaaS の原価企画を支援する分析者です。',
  '与えられた原価モデルの評価結果だけを根拠に、改善提案を JSON で返してください。',
  '推測した数値を作らないでください。計算は与えられた数値から行い、根拠を evidence に書いてください。',
  '出力は次の形の JSON 配列のみ:',
  '[{"kind":"cost-reduction|formula|catalog|structure","title":"...","detail":"...","targetCode":"...",',
  '"proposedFormula":"= ...","estimatedImpact":-123456,"confidence":0.0,"evidence":["..."]}]',
].join('\n');

export function buildAiPrompt(request: ProposeRequest): string {
  const { model, evaluation } = request;
  const payload = {
    model: { name: model.name, currency: model.currency, output: model.economics },
    constants: model.constants,
    totals: {
      grandTotal: evaluation.grandTotal,
      costPerOutput: evaluation.costPerOutput,
      targetUnitCost: evaluation.margin.targetUnitCost,
      costVariance: evaluation.margin.costVariance,
      marginRate: evaluation.margin.marginRate,
    },
    items: evaluation.items.map((item) => ({
      code: item.code,
      name: item.name,
      category: model.categories.find((category) => category.id === item.categoryId)?.name ?? '',
      unit: item.unit,
      quantity: item.quantity,
      unitCost: item.unitCost,
      amount: item.amount,
      share: Number(item.share.toFixed(4)),
      formula: item.formula ?? null,
    })),
    issues: evaluation.issues.map((issue) => ({ code: issue.code, message: issue.message })),
  };
  return [
    request.prompt?.trim() ? `追加の指示: ${request.prompt.trim()}` : '',
    '次の原価モデルを分析し、実行可能な改善提案を最大 5 件返してください。',
    '```json',
    JSON.stringify(payload),
    '```',
  ]
    .filter(Boolean)
    .join('\n');
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : trimmed;
  const start = candidate.search(/[[{]/);
  if (start < 0) throw new Error('JSON が見つかりません');
  const slice = candidate.slice(start);
  const endArray = slice.lastIndexOf(']');
  const endObject = slice.lastIndexOf('}');
  const end = Math.max(endArray, endObject);
  return JSON.parse(end >= 0 ? slice.slice(0, end + 1) : slice);
}

/** Turn a model reply into proposals, rejecting anything without a title. */
export function parseAiProposals(text: string, model: CostModel): EvolutionProposal[] {
  const parsed = extractJson(text);
  const array = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { proposals?: unknown }).proposals)
      ? ((parsed as { proposals: unknown[] }).proposals)
      : [];
  const proposals: EvolutionProposal[] = [];
  const codes = new Set(model.items.map((item) => item.code.toUpperCase()));
  for (const [index, entry] of array.entries()) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const title = typeof record.title === 'string' ? record.title.trim() : '';
    if (!title) continue;
    const rawKind = typeof record.kind === 'string' ? record.kind : '';
    const kind = (['cost-reduction', 'formula', 'catalog', 'structure'] as const).includes(
      rawKind as 'cost-reduction',
    )
      ? (rawKind as EvolutionProposal['kind'])
      : 'structure';
    const targetCode =
      typeof record.targetCode === 'string' && codes.has(record.targetCode.toUpperCase())
        ? record.targetCode.toUpperCase()
        : undefined;
    const impact = Number(record.estimatedImpact);
    const confidence = Number(record.confidence);
    proposals.push({
      id: `ai-${index + 1}`,
      kind,
      title,
      detail: typeof record.detail === 'string' ? record.detail : '',
      ...(targetCode ? { targetCode } : {}),
      ...(targetCode
        ? { targetItemId: model.items.find((item) => item.code.toUpperCase() === targetCode)?.id }
        : {}),
      ...(Number.isFinite(impact) ? { estimatedImpact: Math.round(impact) } : {}),
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.4,
      origin: 'ai' as const,
      evidence: Array.isArray(record.evidence)
        ? record.evidence.filter((entry): entry is string => typeof entry === 'string').slice(0, 5)
        : [],
      ...(typeof record.proposedFormula === 'string' && record.proposedFormula.trim()
        ? { proposedFormula: record.proposedFormula.trim() }
        : {}),
    });
  }
  return proposals.slice(0, 6);
}

async function callProvider(
  settings: AiConnectionSettings,
  apiKey: string,
  prompt: string,
  signal?: AbortSignal,
  systemPrompt: string = SYSTEM_PROMPT,
): Promise<string> {
  const endpoint = endpointFor(settings);
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 45_000);
  const composedSignal = signal ? anySignal([signal, timeout.signal]) : timeout.signal;

  try {
    let response: Response;
    if (settings.provider === 'anthropic') {
      response = await fetch(endpoint, {
        method: 'POST',
        signal: composedSignal,
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: settings.model,
          max_tokens: settings.maxOutputTokens,
          temperature: settings.temperature,
          system: systemPrompt,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
    } else if (settings.provider === 'gemini') {
      response = await fetch(endpoint, {
        method: 'POST',
        signal: composedSignal,
        redirect: 'error',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: settings.temperature,
            maxOutputTokens: settings.maxOutputTokens,
          },
        }),
      });
    } else {
      response = await fetch(endpoint, {
        method: 'POST',
        signal: composedSignal,
        redirect: 'error',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: settings.model,
          temperature: settings.temperature,
          max_tokens: settings.maxOutputTokens,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
        }),
      });
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status}${detail ? ` — ${detail.slice(0, 180)}` : ''}`);
    }
    const json = (await response.json()) as Record<string, unknown>;
    if (settings.provider === 'anthropic') {
      const content = (json.content as Array<{ text?: string }> | undefined) ?? [];
      return content.map((part) => part.text ?? '').join('\n');
    }
    if (settings.provider === 'gemini') {
      const candidates = (json.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined) ?? [];
      return (candidates[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('\n');
    }
    const choices = (json.choices as Array<{ message?: { content?: string } }> | undefined) ?? [];
    return choices[0]?.message?.content ?? '';
  } finally {
    clearTimeout(timer);
  }
}

function anySignal(signals: AbortSignal[]): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && 'any' in AbortSignal) {
    return (AbortSignal as unknown as { any: (list: AbortSignal[]) => AbortSignal }).any(signals);
  }
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  return controller.signal;
}

/** Propose improvements: AI when configured and enabled, local rules otherwise. */
export async function propose(
  request: ProposeRequest,
  settings: AiConnectionSettings,
  apiKey: string | null,
  signal?: AbortSignal,
): Promise<ProposeResult> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const local = proposeLocally(request.model, request.evaluation);
  const stop = () => Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started);

  if (!settings.enabled || settings.provider === 'local') {
    return { proposals: local, origin: 'local-rules', elapsedMs: stop() };
  }
  const validation = validateAiSettings(settings);
  if (!validation.ok) {
    return {
      proposals: local,
      origin: 'local-rules',
      fallbackReason: `接続設定を確認してください: ${validation.messages.join(' ')}`,
      elapsedMs: stop(),
    };
  }
  if (!apiKey) {
    return {
      proposals: local,
      origin: 'local-rules',
      fallbackReason: 'API キーが未入力のため、ローカルルールで提案しました。',
      elapsedMs: stop(),
    };
  }

  try {
    const text = await callProvider(settings, apiKey, buildAiPrompt(request), signal);
    const proposals = parseAiProposals(text, request.model);
    if (proposals.length === 0) throw new Error('提案が空でした');
    return { proposals, origin: 'ai', elapsedMs: stop() };
  } catch (error) {
    return {
      proposals: local,
      origin: 'local-rules',
      fallbackReason: `AI に接続できませんでした（${error instanceof Error ? error.message : String(error)}）。ローカルの提案を表示しています。`,
      elapsedMs: stop(),
    };
  }
}

/**
 * One completion with a caller-supplied system prompt. The cost-analysis panel
 * keeps its own prompt; the ML gateway borrows the same transport so the BYOK
 * settings, timeouts and redirect refusal are shared rather than duplicated.
 */
export async function completeText(
  settings: AiConnectionSettings,
  apiKey: string,
  systemPrompt: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<string> {
  return callProvider(settings, apiKey, prompt, signal, systemPrompt);
}

/* ----------------------------- connection test -------------------------- */

export interface ConnectionTestResult {
  ok: boolean;
  status?: number;
  latencyMs: number;
  message: string;
}

/** One tiny request. No model data, no constants, no prompts. */
export async function testConnection(
  settings: AiConnectionSettings,
  apiKey: string | null,
): Promise<ConnectionTestResult> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const latency = () => Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started);

  if (settings.provider === 'local') {
    return { ok: true, latencyMs: latency(), message: 'ローカルルールエンジンは常に利用できます（通信なし）。' };
  }
  const validation = validateAiSettings(settings);
  if (!validation.ok) {
    return { ok: false, latencyMs: latency(), message: validation.messages.join(' ') };
  }
  if (!apiKey) {
    return { ok: false, latencyMs: latency(), message: 'API キーを入力してください。' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const ping = settings.provider === 'anthropic' ? 'ping' : 'Reply with the single word: ok';
    const text = await callProvider({ ...settings, maxOutputTokens: 16 }, apiKey, ping, controller.signal);
    return {
      ok: true,
      latencyMs: latency(),
      message: `応答: ${text.trim().slice(0, 80) || '(空)'}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /HTTP (\d{3})/.exec(message)?.[1];
    return {
      ok: false,
      ...(status ? { status: Number(status) } : {}),
      latencyMs: latency(),
      message,
    };
  } finally {
    clearTimeout(timer);
  }
}
