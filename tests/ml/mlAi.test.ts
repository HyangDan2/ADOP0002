/**
 * UAT P3 F-05 — "AI で分析" must never look dead.
 *
 * The default configuration is the local analyzer (no gateway, no key). Before
 * this fix that path returned its insights with no explanation, so pressing the
 * button changed nothing on screen. Every local answer now carries a reason the
 * panel prints.
 */

import { describe, expect, it } from 'vitest';
import { analyzeMlWithGateway } from '../../src/adapters/mlAi';
import type { AiConnectionSettings } from '../../src/adapters/aiAdapter';
import { createSampleProject } from '../../src/engine/ml/sample';
import { makeRun } from './fixtures';

const project = createSampleProject(20261130);
const run = makeRun({ residuals: [...Array(16).fill(0), 10, -10, 11, -11] });

function settings(overrides: Partial<AiConnectionSettings>): AiConnectionSettings {
  return {
    provider: 'local',
    baseUrl: '',
    model: '',
    temperature: 0,
    maxOutputTokens: 1024,
    enabled: true,
    ...overrides,
  };
}

describe('F-05 local-mode feedback from the AI gateway', () => {
  it('explains the local answer in the default local mode', async () => {
    const result = await analyzeMlWithGateway(run, project, [], {
      settings: settings({ provider: 'local', enabled: true }),
      apiKey: null,
    });
    expect(result.origin).toBe('local-ml');
    expect(result.insights.length).toBeGreaterThan(0);
    expect(result.fallbackReason).toContain('ローカルモード');
  });

  it('explains when the connection is switched off', async () => {
    const result = await analyzeMlWithGateway(run, project, [], {
      settings: settings({ provider: 'openai', enabled: false }),
      apiKey: null,
    });
    expect(result.origin).toBe('local-ml');
    expect(result.fallbackReason).toContain('オフ');
  });

  it('still reports a missing key instead of returning silently', async () => {
    const result = await analyzeMlWithGateway(run, project, [], {
      settings: settings({ provider: 'openai', enabled: true, baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }),
      apiKey: null,
    });
    expect(result.origin).toBe('local-ml');
    expect(result.fallbackReason).toContain('API キーが未入力');
  });
});
