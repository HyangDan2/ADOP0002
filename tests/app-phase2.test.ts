import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../src/App';
import { MlProvider } from '../src/state/MlProvider';
import { resetDriverForTests } from '../src/lib/mlStore';

/**
 * Phase 2 UI smoke test: the Visual Research Center must render every one of the
 * six sections from a real training run — not fixtures — and the what-if
 * simulator must answer a changed specification with a new prediction and a
 * baseline delta.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const consoleErrors: string[] = [];

async function settle(times = 5, delay = 30) {
  for (let index = 0; index < times; index += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, delay));
    });
  }
}

async function mount(hash = '#/overview') {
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

async function waitForElement(id: string, timeout = 90_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (byTestId(id)) return byTestId(id) as HTMLElement;
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
  throw new Error(`timeout waiting for [data-testid="${id}"]. Screen: ${(container.textContent ?? '').slice(0, 500)}`);
}

async function click(id: string) {
  const element = await waitForElement(id);
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  await settle(1);
}

async function waitForText(text: string, timeout = 60_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if ((container.textContent ?? '').includes(text)) return;
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
  }
  throw new Error(`timeout waiting for “${text}”. Screen: ${(container.textContent ?? '').slice(0, 600)}`);
}

async function setInput(id: string, value: string) {
  const element = (await waitForElement(id)) as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  await settle(1);
}

async function setSelect(id: string, value: string) {
  const element = (await waitForElement(id)) as HTMLSelectElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  await settle(1);
}

beforeEach(() => {
  localStorage.clear();
  resetDriverForTests();
  consoleErrors.length = 0;
  window.addEventListener('error', (event) => consoleErrors.push(String(event.message)));
  document.documentElement.dataset.theme = 'light';
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

describe('Phase 2 Visual Research Center', () => {
  it('renders VIS-01…VIS-06 from a real run and answers a what-if change', async () => {
    await mount();

    await go('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 40_000);

    await go('#/training');
    await click('train-button');
    await waitForText('チャンピオン更新', 90_000);

    // ── The research shell ────────────────────────────────────────────────
    // WO-06: the detailed charts moved out of the dashboard into Research;
    // the drawer is now the only navigation strip.
    for (const page of ['research-overview', 'arena', 'evolution', 'sensitivity', 'landscape', 'diagnostics', 'whatif']) {
      expect(byTestId(`tab-${page}`), `missing drawer destination ${page}`).not.toBeNull();
    }
    await go('#/research/overview');
    await waitForText('研究概観');
    expect(byTestId('global-champion')?.textContent?.length).toBeGreaterThan(2);

    // ── VIS-01 Model Arena ────────────────────────────────────────────────
    await go('#/research/arena');
    await waitForElement('vis-arena-bars-bar-boosting');
    expect(byTestId('vis-arena-bars-bar-linear')).not.toBeNull();
    expect(byTestId('vis-arena-detail')).not.toBeNull();
    expect(byTestId('vis-arena-detail')?.textContent).toContain('ハイパーパラメータ');
    // Clicking a bar drills into that model.
    await click('vis-arena-bars-bar-tree');
    expect(byTestId('vis-arena-detail')?.textContent).toContain('決定木');
    // Metric switch re-sorts the same bars.
    await click('viz-seg-r2');
    expect(byTestId('vis-arena-bars-bar-boosting')).not.toBeNull();
    await click('viz-seg-rmse');

    // ── VIS-02 Model Evolution ────────────────────────────────────────────
    await go('#/research/evolution');
    await waitForElement('vis-evolution-lines');
    expect(byTestId('vis-improve-boosting')).not.toBeNull();
    expect(byTestId('vis-evolution-legend-linear')).not.toBeNull();
    // Hide one algorithm from the chart.
    await click('vis-evolution-legend-linear');

    // ── VIS-03 Cost Sensitivity ───────────────────────────────────────────
    await go('#/research/sensitivity');
    await waitForElement('vis-perm-bars-bar-part_type');
    expect(byTestId('vis-sensitivity-importance')?.textContent).toContain('Permutation Importance');
    expect(byTestId('vis-pdp-plot')).not.toBeNull();
    expect(byTestId('vis-cat-boxplot')).not.toBeNull();
    expect(byTestId('vis-cat-pdp-plot')).not.toBeNull();
    // Switching the PDP variable redraws the curve.
    await setSelect('vis-pdp-feature', 'machining_hours');
    const pdpText = byTestId('vis-pdp-chart')?.textContent ?? '';
    expect(pdpText).toContain('machining_hours');

    // ── VIS-04 Cost Landscape ─────────────────────────────────────────────
    await go('#/research/landscape');
    await waitForElement('vis-heatmap-svg');
    expect(byTestId('vis-surface3d-svg')).not.toBeNull();
    expect(byTestId('vis-landscape-fixed')).not.toBeNull();
    expect(byTestId('vis-fixed-batch_qty')).not.toBeNull();
    // Changing a fixed value re-renders the surface.
    await setInput('vis-fixed-batch_qty', '1200');
    expect(byTestId('vis-heatmap-svg')?.querySelectorAll('rect').length).toBeGreaterThan(50);

    // ── VIS-05 Diagnostics ────────────────────────────────────────────────
    await go('#/research/diagnostics');
    await waitForElement('vis-diag-scatter-svg');
    expect(byTestId('vis-diag-residual-svg')).not.toBeNull();
    expect(byTestId('vis-diag-histogram-svg')).not.toBeNull();
    expect(byTestId('vis-diag-catbox-svg')).not.toBeNull();
    expect(byTestId('vis-diagnostics-summary')?.textContent).toContain('残差');

    // ── VIS-06 What-if ────────────────────────────────────────────────────
    await go('#/research/whatif');
    await waitForElement('whatif-value');
    const first = byTestId('whatif-value')?.textContent ?? '';
    expect(first).not.toContain('—');
    expect(byTestId('whatif-row-boosting')).not.toBeNull();

    // Save the current specification as the baseline.
    await click('whatif-baseline-save');
    await waitForText('基準仕様', 20_000);
    expect(byTestId('vis-whatif-baseline')?.textContent).toContain('基準 1');

    // Move one slider: the prediction and the delta must change.
    await setInput('whatif-volume_cm3', '300');
    const moved = byTestId('whatif-value')?.textContent ?? '';
    expect(moved).not.toBe(first);
    const deltaText = byTestId('whatif-delta')?.textContent ?? '';
    expect(deltaText).toContain('%');
    expect(deltaText).toContain('基準 1');

    // ── A second round fills the evolution curve ──────────────────────────
    await go('#/dataset');
    await click('count-50');
    await click('generate-rows');
    await waitForText('250 行', 40_000);
    await go('#/research/overview');
    await waitForElement('evolution-row-2', 90_000);

    // ── F-01: the overview names the model behind each score ──────────────
    const footNote = byTestId('champion-foot-note')?.textContent ?? '';
    expect(footNote).toContain('運用チャンピオン');
    expect(footNote).toContain('再採点');
    expect(byTestId('leaderboard')?.textContent).toContain('今回の学習で再トレーニングした候補');

    await go('#/research/evolution');
    await waitForElement('vis-evolution-lines');
    expect(byTestId('vis-evolution')?.textContent).toContain('2 ラウンド');

    expect(consoleErrors).toEqual([]);
  }, 300_000);
});
