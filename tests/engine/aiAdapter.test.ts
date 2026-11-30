import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_AI_SETTINGS,
  buildAiPrompt,
  endpointFor,
  normalizeAiSettings,
  parseAiProposals,
  propose,
  proposeLocally,
  sessionApiKey,
  validateAiSettings,
  validateBaseUrl,
} from '../../src/adapters/aiAdapter';
import { evaluateModel } from '../../src/engine/cost/engine';
import { createSaasSample } from '../../src/engine/cost/samples';
import type { CostModel } from '../../src/engine/cost/types';

const model = createSaasSample();
const evaluation = evaluateModel(model);

describe('local rule engine', () => {
  it('is deterministic', () => {
    const first = proposeLocally(model, evaluation);
    const second = proposeLocally(model, evaluation);
    expect(second).toEqual(first);
  });

  it('proposes a quantified reduction when the model is over target', () => {
    const proposals = proposeLocally(model, evaluation);
    const reduction = proposals.find((entry) => entry.kind === 'cost-reduction');
    expect(reduction).toBeDefined();
    expect(reduction!.title).toContain('8%');
    expect(reduction!.estimatedImpact).toBeLessThan(0);
    expect(reduction!.evidence.length).toBe(3);
    expect(reduction!.evidence[0]).toContain('ENG_LABOR');
    expect(reduction!.confidence).toBeGreaterThan(0.5);
  });

  it('names the dominant category', () => {
    const proposals = proposeLocally(model, evaluation);
    const structure = proposals.find((entry) => entry.kind === 'structure' && entry.title.includes('人件費'));
    expect(structure).toBeDefined();
    expect(structure!.evidence.join(' ')).toContain('人件費');
  });

  it('flags a rate outside the catalog range', () => {
    const custom: CostModel = {
      ...model,
      items: [
        ...model.items,
        {
          id: 'itm-outlier',
          code: 'GPU_OVERPRICED',
          name: '割高 GPU',
          categoryId: 'cat-saas-cloud',
          unit: 'GPU時',
          quantity: 100,
          unitCost: 999,
          benchmarkId: 'cat-rate-gpu',
        },
      ],
    };
    const proposals = proposeLocally(custom, evaluateModel(custom));
    const catalog = proposals.find((entry) => entry.kind === 'catalog');
    expect(catalog).toBeDefined();
    expect(catalog!.targetCode).toBe('GPU_OVERPRICED');
    expect(catalog!.estimatedImpact).toBeLessThan(0);
  });

  it('offers formula fixes for errors first', () => {
    const broken: CostModel = {
      ...model,
      items: [{ ...model.items[0], formula: '= MISSING + 1' }],
    };
    const proposals = proposeLocally(broken, evaluateModel(broken));
    expect(proposals.some((entry) => entry.kind === 'formula')).toBe(true);
  });
});

describe('settings', () => {
  it('normalizes invalid numbers into bounds', () => {
    const normalized = normalizeAiSettings({ temperature: 9, maxOutputTokens: 1, provider: 'openai' });
    expect(normalized.temperature).toBe(2);
    expect(normalized.maxOutputTokens).toBe(64);
    expect(normalized.baseUrl).toBe('https://api.openai.com/v1');
  });

  it('defaults to local', () => {
    expect(normalizeAiSettings({}).provider).toBe('local');
    expect(DEFAULT_AI_SETTINGS.enabled).toBe(false);
  });

  it('accepts https and loopback http only', () => {
    expect(validateBaseUrl('https://api.example.com/v1').ok).toBe(true);
    expect(validateBaseUrl('http://localhost:11434/v1').ok).toBe(true);
    expect(validateBaseUrl('http://127.0.0.1:8000').ok).toBe(true);
    expect(validateBaseUrl('http://api.example.com').ok).toBe(false);
    expect(validateBaseUrl('ftp://api.example.com').ok).toBe(false);
    expect(validateBaseUrl('not a url').ok).toBe(false);
    expect(validateBaseUrl('').ok).toBe(false);
  });

  it('validates required fields for a remote provider', () => {
    const bad = validateAiSettings({
      provider: 'openai',
      baseUrl: 'http://evil.example.com',
      model: '',
      temperature: 0,
      maxOutputTokens: 1000,
      enabled: true,
    });
    expect(bad.ok).toBe(false);
    expect(bad.fields.baseUrl).toBeTruthy();
    expect(bad.fields.model).toBeTruthy();

    const good = validateAiSettings({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      temperature: 0,
      maxOutputTokens: 1000,
      enabled: true,
    });
    expect(good.ok).toBe(true);
  });

  it('builds the provider-specific endpoint', () => {
    const base = { ...DEFAULT_AI_SETTINGS, model: 'm', enabled: true };
    expect(endpointFor({ ...base, provider: 'openai', baseUrl: 'https://api.openai.com/v1' })).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
    expect(endpointFor({ ...base, provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' })).toBe(
      'https://api.anthropic.com/v1/messages',
    );
    expect(endpointFor({ ...base, provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' })).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent',
    );
    expect(
      endpointFor({ ...base, provider: 'custom', baseUrl: 'https://gw.example.com/v1/chat/completions' }),
    ).toBe('https://gw.example.com/v1/chat/completions');
  });
});

describe('session key', () => {
  beforeEach(() => sessionApiKey.clear());

  it('keeps the key in memory only', () => {
    expect(sessionApiKey.present()).toBe(false);
    sessionApiKey.set('  sk-test  ');
    expect(sessionApiKey.get()).toBe('sk-test');
    expect(sessionApiKey.present()).toBe(true);
    sessionApiKey.clear();
    expect(sessionApiKey.present()).toBe(false);
    expect(sessionApiKey.get()).toBeNull();
  });
});

describe('prompt and response parsing', () => {
  it('embeds the totals and the items, not the API key', () => {
    const prompt = buildAiPrompt({ model, evaluation, prompt: 'クラウド費だけ見て' });
    expect(prompt).toContain('クラウド費だけ見て');
    expect(prompt).toContain('"grandTotal"');
    expect(prompt).toContain('CLOUD_GPU');
    expect(prompt).not.toContain('sk-');
  });

  it('parses a fenced JSON array', () => {
    const text = [
      'Here you go:',
      '```json',
      JSON.stringify([
        { kind: 'cost-reduction', title: 'GPU を 10% 削減', detail: '再交渉', targetCode: 'CLOUD_GPU', estimatedImpact: -257184, confidence: 0.8, evidence: ['amount'] },
        { title: 'no kind falls back to structure', confidence: 5 },
        { detail: 'missing title is dropped' },
      ]),
      '```',
    ].join('\n');
    const proposals = parseAiProposals(text, model);
    expect(proposals).toHaveLength(2);
    expect(proposals[0].origin).toBe('ai');
    expect(proposals[0].targetItemId).toBe('itm-saas-gpu');
    expect(proposals[0].estimatedImpact).toBe(-257184);
    expect(proposals[1].kind).toBe('structure');
    expect(proposals[1].confidence).toBe(1);
  });

  it('ignores unknown target codes', () => {
    const proposals = parseAiProposals('[{"title":"x","targetCode":"NOT_A_CODE"}]', model);
    expect(proposals[0].targetCode).toBeUndefined();
  });

  it('throws on text without JSON', () => {
    expect(() => parseAiProposals('I cannot help with that.', model)).toThrow();
  });
});

describe('propose', () => {
  it('uses the local engine when AI is disabled', async () => {
    const result = await propose({ model, evaluation }, DEFAULT_AI_SETTINGS, null);
    expect(result.origin).toBe('local-rules');
    expect(result.proposals.length).toBeGreaterThan(0);
    expect(result.fallbackReason).toBeUndefined();
  });

  it('falls back with a reason when a key is missing', async () => {
    const result = await propose(
      { model, evaluation },
      { ...DEFAULT_AI_SETTINGS, provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', enabled: true },
      null,
    );
    expect(result.origin).toBe('local-rules');
    expect(result.fallbackReason).toContain('API キー');
  });

  it('falls back with a reason when the endpoint is invalid', async () => {
    const result = await propose(
      { model, evaluation },
      { ...DEFAULT_AI_SETTINGS, provider: 'openai', baseUrl: 'http://evil.example.com', model: 'm', enabled: true },
      'sk-test',
    );
    expect(result.origin).toBe('local-rules');
    expect(result.fallbackReason).toContain('https');
  });
});
