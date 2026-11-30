import { useCallback, useEffect, useRef, useState } from 'react';
import { Emblem } from './components/Emblem';
import { ConnectionSettingsModal } from './components/ConnectionSettingsModal';
import { Badge } from './components/ui';
import { TOOLS, toolFromHash, type ToolMeta } from './adapters/registry';
import { useMl } from './state/MlProvider';
import { loadAiSettings, profileFor, sessionApiKey } from './adapters/aiAdapter';
import { DashboardTool } from './tools/ml/DashboardTool';
import { DataTool } from './tools/ml/DataTool';
import { ArenaTool } from './tools/ml/ArenaTool';
import { PredictTool } from './tools/ml/PredictTool';
import { InsightsTool } from './tools/ml/InsightsTool';
import { formatMetric } from './tools/ml/shared';
import { timeAgo } from './lib/format';

type Theme = 'dark' | 'light';
const THEME_KEY = 'adop0002.theme';

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage unavailable */
  }
  return 'light';
}

const SAVE_LABEL: Record<string, string> = {
  idle: '待機',
  dirty: '未保存',
  saving: '保存中…',
  saved: '保存済み',
  error: '保存できません',
};

export default function App() {
  const [tool, setTool] = useState<ToolMeta>(() => toolFromHash(window.location.hash));
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [engineLabel, setEngineLabel] = useState('ローカル');
  const [engineWarn, setEngineWarn] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { project, run, status, loadError, saveState, saveError, storageLabel, toast, dismissToast, resetAll } = useMl();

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
    const onHash = () => setTool(toolFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    const hash = window.location.hash;
    // A legacy route (#/sheet …) or an empty hash lands on the dashboard, and the
    // address bar is corrected so the link is shareable.
    if (!hash || !TOOLS.some((entry) => `#/${entry.id}` === hash)) {
      window.location.replace(`${window.location.pathname}#/dashboard`);
    }
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const go = (id: string) => {
    window.location.hash = `#/${id}`;
    setTool(toolFromHash(`#/${id}`));
    setMenuOpen(false);
  };

  const body =
    tool.id === 'data' ? (
      <DataTool />
    ) : tool.id === 'arena' ? (
      <ArenaTool />
    ) : tool.id === 'predict' ? (
      <PredictTool />
    ) : tool.id === 'insights' ? (
      <InsightsTool onOpenConnection={() => setConnectionOpen(true)} />
    ) : (
      <DashboardTool />
    );

  const champion = run?.operational ?? null;

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#/dashboard" onClick={() => go('dashboard')} aria-label="HD2Lab 白花館 ホーム">
          <span className="brand-mark">
            <Emblem size={26} />
          </span>
          <span className="brand-title">
            <b>HD2Lab 白花館</b>
            <span>Auto-ML Studio</span>
          </span>
        </a>
        <span className="brand-divider" aria-hidden="true" />
        <nav className="tool-switcher" aria-label="スタジオ切り替え">
          {TOOLS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="tool-chip"
              aria-current={item.id === tool.id}
              onClick={() => go(item.id)}
              data-testid={`tab-${item.id}`}
            >
              <span className="jp">{item.japanese}</span>
              <span className="en">{item.label}</span>
            </button>
          ))}
        </nav>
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
          <div className="menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="icon-btn"
              aria-label="メニュー"
              aria-expanded={menuOpen}
              onClick={() => {
                setConfirmReset(false);
                setMenuOpen((open) => !open);
              }}
              data-testid="kebab-button"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="12" cy="5" r="1.7" />
                <circle cx="12" cy="12" r="1.7" />
                <circle cx="12" cy="19" r="1.7" />
              </svg>
            </button>
            {menuOpen ? (
              <div className="menu" role="menu" data-testid="kebab-menu">
                <div className="menu-group">スタジオ</div>
                {TOOLS.map((item) => (
                  <button key={item.id} type="button" role="menuitem" onClick={() => go(item.id)}>
                    <span className="menu-jp">{item.japanese}</span>
                    <span>{item.label}</span>
                  </button>
                ))}
                <div className="menu-sep" />
                <div className="menu-group">AI</div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setConnectionOpen(true);
                  }}
                >
                  <span className="menu-jp">接続</span>
                  <span>AI 接続設定</span>
                </button>
                <div className="menu-sep" />
                <div className="menu-group">データ</div>
                <div className="menu-note">保存先: {storageLabel}</div>
                {confirmReset ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="menu-danger"
                    onClick={() => {
                      setConfirmReset(false);
                      setMenuOpen(false);
                      void resetAll();
                    }}
                  >
                    <span className="menu-jp">実行</span>
                    <span>すべてのプロジェクトを初期化する</span>
                  </button>
                ) : (
                  <button type="button" role="menuitem" className="menu-danger" onClick={() => setConfirmReset(true)}>
                    <span className="menu-jp">初期化</span>
                    <span>保存データを初期化</span>
                  </button>
                )}
                <div className="menu-sep" />
                <div className="menu-group">HD2Lab</div>
                <a href="https://hyangdan2.github.io/" role="menuitem" target="_blank" rel="noreferrer">
                  <span className="menu-jp">HQ</span>
                  <span>HD2Lab Web-HQ</span>
                </a>
                <a href="https://hyangdan2.github.io/ApplicationHub/" role="menuitem" target="_blank" rel="noreferrer">
                  <span className="menu-jp">Hub</span>
                  <span>ApplicationHub</span>
                </a>
                <a href="https://github.com/HyangDan2/ADOP0002" role="menuitem" target="_blank" rel="noreferrer">
                  <span className="menu-jp">GitHub</span>
                  <span>GitHub リポジトリ</span>
                </a>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="app-body">
        <main className="workspace">
          <div className="tool-head">
            <div className="tool-head-text">
              <h1>
                <span className="jp">{tool.japanese}</span>
                <span>{tool.label}</span>
                <Badge tone="soft">Phase 1</Badge>
              </h1>
              <p>{tool.longDescription}</p>
            </div>
            <div className="head-actions">
              <Badge>ブラウザ完結</Badge>
              {project ? <Badge>{project.features.length} X → {project.target.name}</Badge> : null}
            </div>
          </div>

          <div className="tool-view" key={tool.id}>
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
                {champion ? (
                  <span className="ok">
                    {champion.label} · RMSE {formatMetric(champion.test.rmse)} · R² {formatMetric(champion.test.r2, 3)}
                  </span>
                ) : (
                  <span>未学習</span>
                )}
                {run ? <span className="calc-time">第 {run.round} 回 · {run.elapsedMs.toFixed(0)} ms</span> : null}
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
