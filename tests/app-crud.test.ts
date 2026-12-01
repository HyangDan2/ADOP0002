import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../src/App';
import { MlProvider } from '../src/state/MlProvider';
import { resetDriverForTests } from '../src/lib/mlStore';

/**
 * UAT Gates 1–9 through the refactored UI.
 *
 * Gate 1 Project CRUD · Gate 2 Schema CRUD · Gate 3 Dataset CRUD · Gate 4 Model
 * Registry · Gate 5 Training History · Gate 6 Snapshots · Gate 7 Shell/drawer ·
 * Gate 8 Master–detail · Gate 9 Dashboard simplification. These drive the same
 * DOM a person does; nothing is mocked.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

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
  // These gates inspect CRUD state, not retraining. Manual policy keeps a fit
  // from running underneath a DOM assertion (the training gates start it
  // explicitly), which would make timing part of the test.
  await click('global-settings-button');
  await click('policy-manual');
  await click('settings-close');
  await settle(2, 30);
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

async function waitForElement(id: string, timeout = 60_000): Promise<HTMLElement> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const found = byTestId(id);
    if (found) return found;
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  }
  throw new Error(`timeout waiting for [data-testid="${id}"]. Screen: ${(container.textContent ?? '').slice(0, 500)}`);
}

async function click(id: string) {
  const element = await waitForElement(id);
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await settle(1);
}

async function clickElement(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await settle(1);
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

async function setInput(id: string, value: string) {
  const element = (await waitForElement(id)) as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await settle(1);
}

async function setSelect(id: string, value: string) {
  const element = (await waitForElement(id)) as HTMLSelectElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await settle(1);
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

describe('UAT Gate 7 — shell and workspace drawer', () => {
  it('starts closed as an overlay and closes on the scrim, the close button, Escape and a destination', async () => {
    await mount();
    // The workspace keeps the full width: the drawer is never a column and
    // there is no pin control to make it one.
    const drawer = () => byTestId('workspace-drawer')!;
    expect(drawer().className).toContain('closed');
    expect(drawer().className).not.toContain('pinned');
    expect(drawer().getAttribute('aria-hidden')).toBe('true');
    expect(byTestId('drawer-scrim')).toBeNull();
    expect(byTestId('drawer-pin')).toBeNull();
    expect(byTestId('drawer-toggle')!.getAttribute('aria-expanded')).toBe('false');

    // Hamburger → overlay + backdrop.
    await click('drawer-toggle');
    expect(drawer().className).toContain('open');
    expect(drawer().getAttribute('aria-hidden')).toBe('false');
    expect(byTestId('drawer-scrim')).not.toBeNull();
    expect(byTestId('drawer-toggle')!.getAttribute('aria-expanded')).toBe('true');

    // Backdrop.
    await click('drawer-scrim');
    expect(drawer().className).toContain('closed');
    expect(byTestId('drawer-scrim')).toBeNull();

    // Close button.
    await click('drawer-toggle');
    await click('drawer-close');
    expect(drawer().className).toContain('closed');

    // Escape.
    await click('drawer-toggle');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await settle(1);
    expect(drawer().className).toContain('closed');

    // Choosing a destination navigates and closes.
    await click('drawer-toggle');
    await click('tab-dataset');
    expect(drawer().className).toContain('closed');
    expect(container.textContent).toContain('Dataset');
  });

  it('keeps the toolbar to six controls and drops the old studio chips', async () => {
    await mount();
    expect(byTestId('drawer-toggle')).not.toBeNull();
    expect(byTestId('active-project')?.textContent).toContain('Active Project');
    expect(byTestId('theme-toggle')).not.toBeNull();
    expect(byTestId('connection-button')).not.toBeNull();
    expect(byTestId('global-settings-button')).not.toBeNull();
    expect(container.querySelector('.tool-switcher')).toBeNull();
    await click('global-settings-button');
    await waitForElement('global-settings');
    expect(byTestId('policy-auto')).not.toBeNull();
    await click('settings-close');
  });
});

describe('UAT Gate 1 — project CRUD and independent state', () => {
  it('renames, duplicates and deletes a project', async () => {
    await mount('#/project');
    await setInput('project-rename', '原価モデル A');
    await click('save-project');
    await waitForText('プロジェクト設定を更新しました');
    expect(byTestId('active-project')?.textContent).toContain('原価モデル A');

    await click('duplicate-project');
    await waitForText('のコピー');
    await settle(2);
    expect(byTestId('project-rows')?.querySelectorAll('li').length).toBe(2);
    expect(byTestId('active-project')?.textContent).toContain('のコピー');

    await click('delete-project');
    await waitForElement('confirm-dialog');
    await click('confirm-accept');
    await waitForText('プロジェクトを削除しました');
    await settle(2);
    expect(byTestId('project-rows')?.querySelectorAll('li').length).toBe(1);
    expect(byTestId('active-project')?.textContent).toContain('原価モデル A');
  });
});

describe('UAT Gate 2 — schema CRUD', () => {
  it('adds a variable, applies it, and keeps a schema revision', async () => {
    await mount('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 40_000);

    await go('#/schema');
    expect(byTestId('variable-rows')?.querySelectorAll('li').length).toBe(6);
    await click('add-variable');
    await waitForElement('variable-drawer');
    await setInput('variable-name', 'surface_finish');
    await setInput('variable-min', '0');
    await setInput('variable-max', '5');
    await click('commit-variable');
    await settle(2);
    expect(byTestId('variable-rows')?.querySelectorAll('li').length).toBe(7);
    // A variable added after the rows were measured cannot be filled for them.
    await waitForElement('schema-drop-warning');
    expect(byTestId('schema-drop-warning')?.textContent).toContain('200 行');

    await click('apply-schema');
    await waitForElement('confirm-dialog');
    await click('confirm-accept');
    await waitForText('スキーマを更新し', 60_000);
    await settle(2);
    expect(byTestId('schema-revisions')?.textContent).toContain('#1');
    expect(byTestId('variable-rows')?.textContent).toContain('surface_finish');
  });

  it('renames a variable without losing rows and can revert the revision', async () => {
    await mount('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 40_000);

    await go('#/schema');
    const first = byTestId('variable-rows')?.querySelector('li .md-row-main') as HTMLElement;
    await clickElement(first);
    await waitForElement('variable-drawer');
    await setInput('variable-name', 'part_kind');
    await click('commit-variable');
    await settle(2);
    expect(byTestId('schema-impact')?.textContent).toContain('失われる行');

    const applyBtn = (await waitForElement('apply-schema')) as HTMLButtonElement;
    if (applyBtn.disabled) {
      throw new Error(
        `apply-schema disabled. impact=${byTestId('schema-impact')?.textContent ?? ''} errors=${byTestId('schema-errors')?.textContent ?? ''} rows=${byTestId('variable-rows')?.textContent ?? ''}`,
      );
    }
    await click('apply-schema');
    await waitForElement('confirm-dialog');
    await click('confirm-accept');
    await waitForText('スキーマを更新しました', 60_000);
    await settle(2);
    expect(byTestId('active-project')?.textContent).toContain('200 行');
    expect(byTestId('schema-revisions')?.textContent).toContain('#1');

    await click('revert-schema-1');
    await waitForElement('confirm-dialog');
    await click('confirm-accept');
    await settle(4);
    expect(byTestId('schema-revisions')?.textContent).toContain('#2');
  });
});

describe('UAT Gate 3 / 8 — dataset CRUD and master–detail', () => {
  it('opens a row, edits it, and records a dataset revision', async () => {
    await mount('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 40_000);

    const firstRow = container.querySelector('table.ds-table tbody tr') as HTMLElement;
    await clickElement(firstRow);
    await waitForElement('dataset-row-detail');
    expect(byTestId('md-back')).not.toBeNull();

    await click('edit-row');
    await waitForElement('row-drawer');
    await setInput('manual-y', '12345');
    await click('add-manual-row');
    // Saving a row triggers the automatic retrain policy, so wait for the write
    // to settle rather than for a toast that the training message replaces.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
    });
    await settle(4, 60);
    expect(byTestId('row-drawer')).toBeNull();
    expect(byTestId('dataset-revisions')?.textContent).toContain('修正');

    await click('md-back');
    expect(byTestId('dataset-row-detail')).toBeNull();
  });

  it('filters by source and bulk-deletes the visible selection', async () => {
    await mount('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 40_000);

    await setSelect('dataset-source', 'manual');
    await settle(2);
    expect(byTestId('dataset-table')?.textContent).toContain('条件に合う行がありません');
    await setSelect('dataset-source', 'all');
    await settle(2);

    const selectAll = (await waitForElement('select-all-rows')) as HTMLInputElement;
    await act(async () => {
      selectAll.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    await settle(2);
    await waitForElement('dataset-bulk');
    await click('bulk-delete');
    await waitForElement('confirm-dialog');
    await click('confirm-accept');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    await settle(5, 60);
    expect(byTestId('active-project')?.textContent).toContain('150 行');
    expect(byTestId('dataset-revisions')?.textContent).toContain('削除');
  }, 120_000);
});

describe('UAT Gate 4 / 5 — registry and training history', () => {
  it('promotes a model, rolls back, and protects the operating champion', async () => {
    await mount('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 40_000);
    await go('#/training');
    await click('train-button');
    await waitForText('チャンピオン更新', 90_000);

    await go('#/registry');
    await waitForElement('registry-rows');
    const rows = byTestId('registry-rows')?.querySelectorAll('li') ?? [];
    expect(rows.length).toBe(7);
    expect(byTestId('registry-detail')?.textContent).toContain('運用チャンピオン');

    // Pick a non-champion version and promote it.
    const archived = container.querySelector('[data-testid^="registry-row-v"]:not([aria-current="true"])') as HTMLElement;
    await clickElement(archived);
    await settle(2);
    await click('promote-model');
    await waitForText('運用チャンピオンに昇格しました', 30_000);
    await settle(2);
    expect(byTestId('registry-detail')?.textContent).toContain('運用チャンピオン');

    await click('rollback-champion');
    await waitForText('運用チャンピオンを「', 30_000);
    await settle(2);

    // The operating champion cannot be deleted; inspect that row specifically.
    const championRow = [...container.querySelectorAll<HTMLElement>('[data-testid^="registry-row-v"]')].find((element) =>
      element.textContent?.includes('運用中'),
    )!;
    await clickElement(championRow);
    await settle(2);
    expect(byTestId('registry-detail')?.textContent).toContain('運用チャンピオン');
    const deleteButton = byTestId('delete-model') as HTMLButtonElement;
    expect(deleteButton.disabled).toBe(true);
  });

  it('shows run detail and protects the current training record', async () => {
    await mount('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 40_000);
    await go('#/training');
    await click('train-button');
    await waitForText('チャンピオン更新', 90_000);

    await go('#/history');
    await waitForElement('history-rows');
    expect(byTestId('history-rows')?.querySelectorAll('li').length).toBe(1);
    expect(byTestId('history-detail')?.textContent).toContain('アルゴリズム別の評価');
    expect(byTestId('history-detail')?.textContent).toContain('この回が生んだモデル');
    expect(byTestId('history-protected')).not.toBeNull();
    expect((byTestId('delete-history') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('UAT Gate 6 — snapshots', () => {
  it('saves, renames, checks integrity and deletes a snapshot', async () => {
    await mount('#/snapshots');
    await setInput('snapshot-label', 'UAT 基準');
    await click('save-snapshot');
    await waitForText('スナップショットを保存しました', 20_000);
    await settle(2);
    expect(byTestId('snapshot-rows')?.textContent).toContain('UAT 基準');
    expect(byTestId('snapshot-integrity')?.textContent).toContain('一致');

    // Restoring puts the saved dataset back (the snapshot holds 0 rows).
    await go('#/dataset');
    await click('generate-rows');
    await waitForText('200 行', 40_000);
    await go('#/snapshots');
    await click('restore-snapshot');
    await waitForElement('confirm-dialog');
    await click('confirm-accept');
    await waitForText('スナップショットを復元しました', 30_000);
    await settle(3);
    expect(byTestId('active-project')?.textContent).toContain('0 行');

    await click('rename-snapshot');
    await waitForElement('snapshot-rename-drawer');
    await setInput('snapshot-name', 'UAT 基準 v2');
    await click('save-snapshot-name');
    await waitForText('スナップショット名を変更しました', 20_000);
    await settle(2);
    expect(byTestId('snapshot-rows')?.textContent).toContain('UAT 基準 v2');

    await click('delete-snapshot');
    await waitForElement('confirm-dialog');
    await click('confirm-accept');
    await settle(3);
    expect(byTestId('snapshot-rows')).toBeNull();
  });
});

describe('UAT Gate 9 — overview simplification', () => {
  it('shows exactly five summaries and keeps research detail elsewhere', async () => {
    await mount('#/overview');
    for (const card of ['card-dataset', 'card-champion', 'card-performance', 'card-evolution', 'card-training']) {
      expect(byTestId(card), `missing summary ${card}`).not.toBeNull();
    }
    // The old dashboard's charts are no longer on the overview.
    expect(byTestId('scatter-actual-predicted')).toBeNull();
    expect(byTestId('leaderboard')).toBeNull();
    expect(container.textContent).not.toContain('Phase 2');
    // They are preserved under Research.
    await go('#/research/overview');
    await waitForText('研究概観');
    expect(container.textContent).toContain('まだ評価がありません');
  });
});
