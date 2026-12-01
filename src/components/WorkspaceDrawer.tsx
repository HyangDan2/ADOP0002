import { useEffect, useRef } from 'react';
import { useMl } from '../state/MlProvider';
import { PAGES, SECTIONS, pagesBySection, type PageId } from '../adapters/registry';
import { Emblem } from './Emblem';

/**
 * WO-04 — the workspace drawer.
 *
 * Four sections, every destination on one screen, a count beside the things
 * that have a countable population. It is an overlay at every width: the
 * workspace keeps the whole window and the hamburger slides the drawer over
 * it. A scrim click, the close button, Escape, or choosing a destination
 * closes it.
 */
export function WorkspaceDrawer(props: {
  open: boolean;
  current: PageId;
  onNavigate: (id: PageId) => void;
  onClose: () => void;
}) {
  const { project, projects, registry, trainingRecords, snapshots, schemaRevisions } = useMl();
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (props.open) closeRef.current?.focus();
  }, [props.open]);

  const counts: Partial<Record<PageId, number>> = {
    project: projects.length,
    schema: project?.features.length ?? 0,
    dataset: project?.rows.length ?? 0,
    registry: registry.versions.length,
    history: trainingRecords.length,
    snapshots: snapshots.length,
  };

  const unit: Partial<Record<PageId, string>> = {
    project: '件',
    schema: '変数',
    dataset: '行',
    registry: '件',
    history: '回',
    snapshots: '件',
  };

  const choose = (id: PageId) => {
    props.onNavigate(id);
  };

  return (
    <>
      {props.open ? (
        <button
          type="button"
          className="ws-scrim"
          aria-label="ワークスペースを閉じる"
          tabIndex={-1}
          onClick={props.onClose}
          data-testid="drawer-scrim"
        />
      ) : null}
      <aside
        id="workspace-drawer"
        className={`ws-drawer ${props.open ? 'open' : 'closed'}`}
        role="dialog"
        aria-modal={props.open ? 'true' : undefined}
        aria-label="ワークスペース"
        aria-hidden={!props.open}
        data-testid="workspace-drawer"
      >
        <div className="ws-drawer-head">
          <span className="ws-drawer-mark">
            <Emblem size={20} />
          </span>
          <div className="ws-drawer-title">
            <b>Workspace</b>
            <span title={project?.name}>{project?.name ?? 'プロジェクト未読込'}</span>
          </div>
          <button
            type="button"
            ref={closeRef}
            className="icon-btn tiny ws-close"
            aria-label="ワークスペースを閉じる"
            onClick={props.onClose}
            data-testid="drawer-close"
          >
            ×
          </button>
        </div>

        <nav className="ws-nav">
          {SECTIONS.map((section) => {
            const pages = pagesBySection(section.id);
            return (
              <section key={section.id} className={`ws-section ${section.id}`} aria-label={section.label}>
                <h3>
                  <span className="ws-section-label">{section.label}</span>
                  <span className="ws-section-jp">{section.japanese}</span>
                </h3>
                <ul>
                  {pages.map((page) => (
                    <li key={page.id}>
                      <button
                        type="button"
                        className="ws-link"
                        aria-current={props.current === page.id}
                        onClick={() => choose(page.id)}
                        title={page.tagline}
                        data-testid={`tab-${page.id}`}
                      >
                        <span className="ws-link-text">
                          <b>{page.label}</b>
                          <em>{page.japanese}</em>
                        </span>
                        {counts[page.id] !== undefined ? (
                          <span className="ws-count">
                            {counts[page.id]}
                            <i>{unit[page.id]}</i>
                          </span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </nav>

        <div className="ws-drawer-foot">
          <button type="button" className="btn btn-sm" onClick={() => choose('project')} data-testid="drawer-new-project">
            新規 / サンプル / Import
          </button>
          <span className="ws-rev-note">
            {schemaRevisions.length > 0 ? `スキーマ改訂 ${schemaRevisions.length} 件` : 'スキーマ改訂なし'}
          </span>
        </div>
      </aside>
    </>
  );
}

/** Small helper for links rendered outside the drawer (e.g. empty states). */
export function pageHref(id: PageId): string {
  return PAGES.find((page) => page.id === id)?.hash ?? '#/overview';
}
