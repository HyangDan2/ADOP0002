import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../src/App';
import { MlProvider } from '../src/state/MlProvider';
import { resetDriverForTests } from '../src/lib/mlStore';

/**
 * Smoke test of the real app shell: the ML provider must load, the five studios
 * must mount, and the eight acceptance steps must work through the actual UI —
 * create the sample project, generate 200 rows, train, append 50 rows (which
 * retrains automatically), and predict a new specification. It catches the class
 * of bug unit tests cannot: a broken component tree or a dead button.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

async function settle(times = 6, delay = 30) {
  for (let index = 0; index < times; index += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, delay));
    });
  }
}

async function mount(hash = '#/dashboard') {
  window.location.hash = hash;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(MlProvider, null, createElement(App)));
  });
  await settle(8, 40);
}

async function go(hash: string) {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await settle(3);
}

function byTestId(id: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}

async function waitForElement(id: string, timeout = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (byTestId(id)) return;
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
  throw new Error(`timeout waiting for [data-testid="${id}"]`);
}

async function click(id: string) {
  const element = byTestId(id);
  expect(element, `missing [data-testid="${id}"]`).not.toBeNull();
  await act(async () => {
    element!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

async function waitForText(text: string, timeout = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ((container.textContent ?? '').includes(text)) return;
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
  throw new Error(`timeout waiting for “${text}”. Screen: ${(container.textContent ?? '').slice(0, 600)}`);
}

beforeEach(() => {
  localStorage.clear();
  resetDriverForTests();
  document.documentElement.dataset.theme = 'light';
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe('ML app shell', () => {
  it('lands on the overview with the workspace drawer destinations', async () => {
    await mount();
    const text = container.textContent ?? '';
    expect(text).toContain('白花館');
    expect(text).toContain('Auto-ML Studio');
    // The five studio chips are gone; every destination is in the drawer, in
    // four sections, and the toolbar keeps its six controls.
    for (const id of ['overview', 'project', 'schema', 'dataset', 'training', 'registry', 'history', 'arena', 'predict', 'insights', 'snapshots']) {
      expect(byTestId(`tab-${id}`), `missing drawer destination ${id}`).not.toBeNull();
    }
    for (const id of ['drawer-toggle', 'active-project', 'theme-toggle', 'connection-button', 'global-settings-button']) {
      expect(byTestId(id), `missing toolbar control ${id}`).not.toBeNull();
    }
    expect(byTestId('card-dataset')).not.toBeNull();
    expect(byTestId('card-champion')).not.toBeNull();
    expect(byTestId('card-performance')).not.toBeNull();
    expect(byTestId('card-evolution')).not.toBeNull();
    expect(byTestId('card-training')).not.toBeNull();
    // WO-06: no phase badge and no duplicated studio chips in the header.
    expect(text).not.toContain('Phase 2');
    expect(container.querySelector('.tool-switcher')).toBeNull();
  });

  it('opens the sample project and shows its X/Y schema', async () => {
    await mount();
    await go('#/project');
    await click('sample-project');
    await waitForText('部品原価モデリング');
    await go('#/dataset');
    await waitForText('part_type');
    const schema = container.textContent ?? '';
    for (const name of ['part_type', 'material_grade', 'tolerance_class', 'volume_cm3', 'machining_hours', 'batch_qty']) {
      expect(schema).toContain(name);
    }
    expect(schema).toContain('categorical');
    expect(schema).toContain('Y Cost (JPY)');
  });

  it('does not create a second identical sample project from the project page', async () => {
    await mount();
    await go('#/project');
    await click('sample-project');
    // The boot seed already installed this project, so the action reuses it.
    await waitForText('サンプルプロジェクトは作成済みです');
    await settle(2);
    expect(container.textContent).toContain('部品原価モデリング');
    expect(byTestId('project-rows')?.querySelectorAll('li').length).toBe(1);
  });

  it('shows snapshot times in local time, not as a UTC ISO slice', async () => {
    await mount('#/insights');
    await click('save-snapshot');
    await waitForText('スナップショットを保存しました');
    await settle(2);
    const row = container.querySelector('.ml-snapshot-list .ml-sub')?.textContent ?? '';
    expect(row).toMatch(/\d{4}\/\d{1,2}\/\d{1,2} \d{2}:\d{2}/);
    expect(row).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('walks the eight acceptance steps through the UI', async () => {
    await mount();

    // 1–2. Sample project + schema
    await go('#/project');
    await click('sample-project');
    await waitForText('部品原価モデリング');

    // 3. Generate 200 measured rows
    await go('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 30_000);

    // 4–5. Train seven algorithms and read the leaderboard
    await go('#/training');
    await click('train-button');
    await waitForText('チャンピオン更新', 60_000);
    const text = container.textContent ?? '';
    expect(text).toContain('今回のベンチマーク');
    for (const id of ['linear', 'ridge', 'lasso', 'tree', 'forest', 'boosting', 'knn']) {
      expect(byTestId(`arena-row-${id}`), `missing arena row for ${id}`).not.toBeNull();
    }
    expect(byTestId('arena-results')?.textContent).toContain('RMSE');

    // Research overview: champion cards, leaderboard and the four charts
    await go('#/research/overview');
    await waitForText('Global Champion');
    expect(byTestId('global-champion')?.textContent?.length).toBeGreaterThan(2);
    expect(byTestId('champion-rmse')?.textContent).not.toBe('—');
    expect(byTestId('leaderboard-row-boosting')).not.toBeNull();
    expect(byTestId('scatter-actual-predicted')).not.toBeNull();
    expect(byTestId('residual-plot')).not.toBeNull();
    expect(byTestId('evolution-rmse')).not.toBeNull();
    expect(byTestId('evolution-r2')).not.toBeNull();

    // 6–7. Append 50 rows → automatic retraining + evolution row
    await go('#/dataset');
    await click('count-50');
    await click('generate-rows');
    await waitForText('250 行', 30_000);
    await go('#/research/overview');
    await waitForElement('evolution-row-2', 60_000);
    expect(container.textContent).toContain('再学習の履歴');
    expect(container.textContent).toContain('前回維持');

    // 8. Predict a new specification
    await go('#/predict');
    await click('predict-submit');
    await waitForText('推定 Cost');
    const predicted = byTestId('predicted-value')?.textContent ?? '';
    expect(predicted.length).toBeGreaterThan(1);
    expect(predicted).not.toContain('—');
    expect(byTestId('predicted-interval')?.textContent).toContain('95%');
  }, 180_000);

  it('toggles the theme on the document element', async () => {
    await mount();
    expect(document.documentElement.dataset.theme).toBe('light');
    await click('theme-toggle');
    await settle(2);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('opens the connection modal from the AI studio', async () => {
    await mount('#/insights');
    await click('open-connection');
    await settle(2);
    expect(container.textContent).toContain('接続');
    expect(byTestId('connection-button')).not.toBeNull();
  });
});
