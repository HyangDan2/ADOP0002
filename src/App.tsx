import { useCallback, useEffect, useState } from 'react';
import { Emblem } from './components/Emblem';
import { ConnectionSettingsModal } from './components/ConnectionSettingsModal';
import { GlobalSettings } from './components/GlobalSettings';
import { WorkspaceDrawer } from './components/WorkspaceDrawer';
import { PAGES, pageFromHash, type PageId, type PageMeta } from './adapters/registry';
import { useMl } from './state/MlProvider';
import { loadAiSettings, profileFor, sessionApiKey } from './adapters/aiAdapter';
import { OverviewTool } from './tools/ml/OverviewTool';
import { ProjectTool } from './tools/ml/ProjectTool';
import { SchemaTool } from './tools/ml/SchemaTool';
import { DatasetTool } from './tools/ml/DatasetTool';
import { ArenaTool } from './tools/ml/ArenaTool';
import { RegistryTool } from './tools/ml/RegistryTool';
import { HistoryTool } from './tools/ml/HistoryTool';
import { SnapshotsTool } from './tools/ml/SnapshotsTool';
import { ResearchTool, type ResearchView } from './tools/ml/ResearchTool';
import { PredictTool } from './tools/ml/PredictTool';
import { InsightsTool } from './tools/ml/InsightsTool';
import { formatMetric } from './tools/ml/shared';
import { timeAgo } from './lib/format';

type Theme = 'dark' | 'light';
const THEME_KEY = 'adop0002.theme';
const DRAWER_KEY = 'adop0002.drawer';

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage unavailable */
  }
  return 'light';
}

function initialPinned(): boolean {
  try {
    if (localStorage.getItem(DRAWER_KEY) === 'collapsed') return false;
  } catch {
    /* storage unavailable */
  }
  return typeof window === 'undefined' ? true : window.innerWidth >= 1024;
}

const SAVE_LABEL: Record<string, string> = {
  idle: '待機',
  dirty: '未保存',
  saving: '保存中…',
  saved: '保存済み',
  error: '保存できません',
};

const RESEARCH_VIEWS: Partial<Record<PageId, ResearchView>> = {
  'research-overview': 'overview',
  arena: 'arena',
  evolution: 'evolution',
  sensitivity: 'sensitivity',
  landscape: 'landscape',
  diagnostics: 'diagnostics',
  whatif: 'whatif',
};

export default function App() {
  const [page, setPage] = useState<PageMeta>(() => pageFromHash(window.location.hash));
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [drawerPinned, setDrawerPinned] = useState<boolean>(initialPinned);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(initialPinned);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [engineLabel, setEngineLabel] = useState('ローカル');
  const [engineWarn, setEngineWarn] = useState<string | null>(null);
  const {
    project,
    run,
    status,
    loadError,
    saveState,
    saveError,
    storageLabel,
    toast,
    dismissToast,
    registry,
  } = useMl();

  const refreshEngine = useCallback(() => {
    const settings = loadAiSettings();
    if (settings.provider === 'local' || !settings.enabled) {
      setEngineLabel('ローカル');
      setEngineWarn(null);
      return;
    }
    const profile = profileFor(settings.provider);
    setEngineLabel(profile?.label ?? settings.provider);
    setEngineWarn(sessionApiKey.present() ? null : 'キー未入力');
  }, []);

  useEffect(() => {
    refreshEngine();
  }, [refreshEngine, connectionOpen]);

  useEffect(() => {
    const root = document.documentElement;
    let release = 0;
    if (root.dataset.theme !== theme) {
      // Swap the palette in one paint: a transition would leave light-on-light
      // ink for a frame or two while the fills are still the old theme's.
      root.dataset.themeSwitch = 'instant';
      root.dataset.theme = theme;
      release = window.setTimeout(() => delete root.dataset.themeSwitch, 60);
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* storage unavailable */
    }
    return () => {
      window.clearTimeout(release);
      delete root.dataset.themeSwitch;
    };
  }, [theme]);

  useEffect(() => {
    const onHash = () => {
      const next = pageFromHash(window.location.hash);
      setPage(next);
      // Legacy aliases (#/dashboard, #/data, #/arena) are rewritten so the
      // address bar always shows a shareable canonical link.
      if (window.location.hash && window.location.hash !== next.hash) {
        window.history.replaceState(null, '', next.hash);
      }
    };
    window.addEventListener('hashchange', onHash);
    const hash = window.location.hash;
    if (!hash || pageFromHash(hash).hash !== hash) {
      window.history.replaceState(null, '', pageFromHash(hash).hash);
      setPage(pageFromHash(hash));
    }
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!drawerPinned) return;
    setDrawerOpen(true);
    try {
      localStorage.setItem(DRAWER_KEY, 'pinned');
    } catch {
      /* storage unavailable */
    }
  }, [drawerPinned]);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1024 && drawerPinned) {
        // A narrow window cannot spare the column; the drawer floats instead.
        setDrawerOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [drawerPinned]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && drawerOpen && !drawerPinned) setDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen, drawerPinned]);

  const go = (id: PageId) => {
    const hash = PAGES.find((entry) => entry.id === id)?.hash ?? '#/overview';
    window.location.hash = hash;
    setPage(pageFromHash(hash));
    if (!drawerPinned) setDrawerOpen(false);
  };

  const toggleDrawer = () => {
    if (drawerPinned) {
      setDrawerPinned(false);
      setDrawerOpen(false);
      try {
        localStorage.setItem(DRAWER_KEY, 'collapsed');
      } catch {
        /* storage unavailable */
      }
      return;
    }
    setDrawerOpen((open) => !open);
  };

  const togglePin = () => {
    if (drawerPinned) {
      setDrawerPinned(false);
      setDrawerOpen(false);
      try {
        localStorage.setItem(DRAWER_KEY, 'collapsed');
      } catch {
        /* storage unavailable */
      }
    } else {
      setDrawerPinned(true);
      setDrawerOpen(true);
    }
  };

  const champion = run?.operational ?? null;
  const researchView = RESEARCH_VIEWS[page.id];

  const body = researchView ? (
    <ResearchTool view={researchView} />
  ) : page.id === 'project' ? (
    <ProjectTool />
  ) : page.id === 'schema' ? (
    <SchemaTool />
  ) : page.id === 'dataset' ? (
    <DatasetTool />
  ) : page.id === 'training' ? (
    <ArenaTool />
  ) : page.id === 'registry' ? (
    <RegistryTool />
  ) : page.id === 'history' ? (
    <HistoryTool />
  ) : page.id === 'snapshots' ? (
    <SnapshotsTool />
  ) : page.id === 'predict' ? (
    <PredictTool />
  ) : page.id === 'insights' ? (
    <InsightsTool onOpenConnection={() => setConnectionOpen(true)} />
  ) : (
    <OverviewTool />
  );

  return (
    <div className={`app-shell ${drawerPinned ? 'with-drawer' : ''}`}>
      <header className="topbar">
        <button
          type="button"
          className="icon-btn drawer-toggle"
          aria-label={drawerOpen ? 'ワークスペースを閉じる' : 'ワークスペースを開く'}
          aria-expanded={drawerOpen}
          onClick={toggleDrawer}
          data-testid="drawer-toggle"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        <a className="brand" href="#/overview" onClick={() => go('overview')} aria-label="HD2Lab 白花館 ホーム">
          <span className="brand-mark">
            <Emblem size={26} />
          </span>
          <span className="brand-title">
            <b>HD2Lab 白花館</b>
            <span>Auto-ML Studio</span>
          </span>
        </a>

        <button
          type="button"
          className="active-project"
          onClick={() => go('project')}
          title={project ? `${project.name} · ${project.rows.length} 行 · X ${project.features.length}` : 'プロジェクト未読込'}
          data-testid="active-project"
        >
          <span className="active-project-label">Active Project</span>
          <b>{project?.name ?? 'プロジェクト未読込'}</b>
          {project ? (
            <span className="active-project-meta">
              {project.rows.length} 行 · X {project.features.length}
            </span>
          ) : null}
        </button>

        <div className="topbar-actions">
          <button
            type="button"
            className="chip-btn engine-chip"
            onClick={() => setConnectionOpen(true)}
            title="AI 接続設定（任意）"
            data-testid="connection-button"
          >
            <span className={`engine-dot ${engineLabel === 'ローカル' ? 'local' : 'ai'}`} aria-hidden="true" />
            <span className="chip-label">{engineLabel}</span>
            {engineWarn ? <span className="engine-warn">{engineWarn}</span> : null}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={theme === 'dark' ? 'ライトテーマに切り替え' : 'ダークテーマに切り替え'}
            title={theme === 'dark' ? '白磁（ライト）' : '墨影（ダーク）'}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            data-testid="theme-toggle"
          >
            {theme === 'dark' ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="12" cy="12" r="4.2" />
                <path
                  d="M12 2v2.4M12 19.6V22M2 12h2.4M19.6 12H22M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M19.1 4.9l-1.7 1.7M6.6 17.4l-1.7 1.7"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z" strokeLinejoin="round" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="全体設定"
            title="Global Settings"
            onClick={() => setSettingsOpen(true)}
            data-testid="global-settings-button"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <circle cx="12" cy="12" r="3.2" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15.1 4.7a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09A1.7 1.7 0 0 0 20.96 10H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
            </svg>
          </button>
        </div>
      </header>

      <div className="app-body">
        <WorkspaceDrawer
          open={drawerOpen}
          pinned={drawerPinned}
          current={page.id}
          onNavigate={go}
          onClose={() => setDrawerOpen(false)}
          onTogglePin={togglePin}
        />

        <main className="workspace">
          <div className="tool-head">
            <div className="tool-head-text">
              <h1>
                <span className="jp">{page.japanese}</span>
                <span>{page.label}</span>
              </h1>
              <p>{page.longDescription}</p>
            </div>
          </div>

          <div className="tool-view" key={page.id}>
            {status === 'loading' ? (
              <div className="tool-body">
                <div className="loading-pane">プロジェクトを読み込んでいます…</div>
              </div>
            ) : status === 'error' ? (
              <div className="tool-body">
                <div className="loading-pane error">{loadError ?? '読み込みに失敗しました。'}</div>
              </div>
            ) : (
              body
            )}
          </div>

          <footer className="statusbar" aria-label="状態">
            <span className="status-model" title={project?.name}>
              {project?.name ?? 'プロジェクト未読込'}
            </span>
            {project ? (
              <>
                <span className="sep" aria-hidden="true" />
                <span>{project.rows.length} 行</span>
                <span>X {project.features.length}</span>
                <span>{registry.versions.length} モデル</span>
                {champion ? (
                  <span className="ok">
                    {champion.label} · RMSE {formatMetric(champion.test.rmse)} · R² {formatMetric(champion.test.r2, 3)}
                  </span>
                ) : (
                  <span>未学習</span>
                )}
                {run ? (
                  <span className="calc-time">
                    第 {run.round} 回 · {run.elapsedMs.toFixed(0)} ms
                  </span>
                ) : null}
              </>
            ) : null}
            <span className="status-right">
              <span
                className={`save-state ${saveState === 'saved' ? 'ok' : saveState === 'error' ? 'err' : ''}`}
                title={saveError ?? storageLabel}
              >
                <span className={`save-dot ${saveState}`} aria-hidden="true" />
                {SAVE_LABEL[saveState]}
                {saveState === 'saved' && project ? ` · ${timeAgo(project.updatedAt)}` : ''}
              </span>
              <span className="storage-note">{storageLabel}</span>
            </span>
          </footer>
        </main>
      </div>

      {connectionOpen ? <ConnectionSettingsModal onClose={() => setConnectionOpen(false)} /> : null}

      {settingsOpen ? (
        <GlobalSettings
          onClose={() => setSettingsOpen(false)}
          theme={theme}
          onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          onOpenConnection={() => setConnectionOpen(true)}
        />
      ) : null}

      {toast ? (
        <div className="toast" role="status">
          {toast}
          <button type="button" className="toast-close" aria-label="通知を閉じる" onClick={dismissToast}>
            ×
          </button>
        </div>
      ) : null}
    </div>
  );
}
