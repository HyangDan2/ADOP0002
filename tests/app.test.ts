import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../src/App';
import { ModelProvider } from '../src/state/ModelProvider';
import { resetDriverForTests } from '../src/lib/modelStore';

/**
 * Smoke test of the real app shell: the samples must load from storage, the
 * sheet must render its numbers, and each studio must mount without throwing.
 * It catches the class of bug that unit tests cannot — a broken component tree.
 */

let container: HTMLDivElement;
let root: Root;

async function settle(times = 6) {
  for (let index = 0; index < times; index += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  }
}

async function mount(hash = '#/sheet') {
  window.location.hash = hash;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(ModelProvider, null, createElement(App)));
  });
  await settle();
}

async function go(hash: string) {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await settle(3);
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

describe('app shell', () => {
  it('loads the sample model into the sheet', async () => {
    await mount();
    const text = container.textContent ?? '';
    expect(text).toContain('白花館');
    expect(text).toContain('Cloud SaaS AI プラットフォーム 月次原価');
    expect(container.querySelector<HTMLInputElement>('[data-testid="qty-ENG_LABOR"]')?.value).toBe('12');
    expect(text).toContain('総原価');
    // The seeded total is rendered in the summary and the footer.
    expect(text).toContain('22,073,684');
    expect(container.querySelector('[data-testid="grand-total"]')?.textContent).toContain('22,073,684');
    // Category subtotals.
    expect(text).toContain('人件費');
    expect(text).toContain('クラウド');
  });

  it('renders the five studios without throwing', async () => {
    await mount('#/sheet');
    expect(container.querySelector('[data-testid="dependency-graph"]')).toBeNull();

    await go('#/builder');
    expect(container.querySelector('[data-testid="dependency-graph"]')).not.toBeNull();
    expect(container.querySelectorAll('.graph-node').length).toBeGreaterThan(10);

    await go('#/analyzer');
    expect(container.textContent).toContain('感度分析');

    await go('#/docs');
    expect(container.textContent).toContain('モデル要約');

    await go('#/catalog');
    expect(container.textContent).toContain('GPU 推論 (A10 相当)');
  });

  it('switches scenario and shows the comparison drawer', async () => {
    await mount('#/sheet');
    const optimistic = [...container.querySelectorAll<HTMLButtonElement>('.seg button')].find(
      (button) => button.textContent === 'Optimistic',
    );
    expect(optimistic).toBeDefined();
    await act(async () => {
      optimistic!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle(2);
    // The formula stays visible in the cell; the computed rate below it is the
    // scenario's override, and the row says so.
    expect(container.querySelector<HTMLInputElement>('[data-testid="rate-CLOUD_GPU"]')?.value).toBe(
      '= ROUND(GPU_HOUR_USD * USD_JPY, 1)',
    );
    expect(container.textContent).toContain('318 · 上書き');
    // 21,092,144 is the optimistic total computed by the engine tests.
    expect(container.textContent).toContain('21,092,144');

    const compare = container.querySelector<HTMLButtonElement>('[data-testid="compare-button"]');
    await act(async () => {
      compare!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle(2);
    expect(container.querySelector('[data-testid="scenario-drawer"]')).not.toBeNull();
    expect(container.textContent).toContain('Base との差');
  });

  it('edits a quantity inline and recalculates the total', async () => {
    await mount('#/sheet');
    const input = container.querySelector<HTMLInputElement>('[data-testid="qty-ENG_LABOR"]');
    expect(input).toBeDefined();
    expect(input!.value).toBe('12');

    await act(async () => {
      input!.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, '6');
      input!.dispatchEvent(new Event('input', { bubbles: true }));
      input!.blur();
    });
    await settle(3);
    // 6 engineers instead of 12: labour drops 4,680,000, and ALLOC_FEE (8% of
    // labour) drops a further 374,400 — the dependency chain does the rest.
    expect(container.textContent).toContain('17,019,284');
  });

  it('generates local evolution proposals in the analyzer', async () => {
    await mount('#/analyzer');
    const button = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (element) => element.textContent === '提案を生成',
    );
    expect(button).toBeDefined();
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle(3);
    expect(container.textContent).toContain('ローカルルール');
    expect(container.textContent).toContain('上位 3 費目の 8% 改善');
    expect(container.textContent).toContain('人件費 が原価の');
  });

  it('toggles the theme on the document element', async () => {
    await mount('#/sheet');
    expect(document.documentElement.dataset.theme).toBe('light');
    const toggle = container.querySelector<HTMLButtonElement>('[data-testid="theme-toggle"]');
    await act(async () => {
      toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle(2);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
