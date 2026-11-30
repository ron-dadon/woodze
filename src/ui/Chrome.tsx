/** Top bar, floating selection action bar, projects dialog, toasts, keyboard shortcuts. */
import { useEffect, useRef, useState } from 'react';
import { useStore, useContextAssemblyId } from '../store/useStore';
import { getAssembly } from '../model/geometry';
import { listProjects, type ProjectRow } from '../persistence/db';
import { Icon } from './Icon';
import { Breadcrumb } from './LeftPanel';
import {
  deleteSelection,
  duplicateSelection,
  exitContext,
  explodeSelection,
  exportProject,
  importProjectFile,
  makeComponentFromSelection,
  newProject,
  openProject,
  removeProject,
  rotateSelection,
  selectAll,
  selectConnected,
  startJoin,
} from './actions';
import { enterComponent } from '../viewport/interaction';

export function TopBar() {
  const name = useStore((s) => s.project.name);
  const saveState = useStore((s) => s.saveState);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const snapping = useStore((s) => s.snapping);
  const xray = useStore((s) => s.xray);
  const multi = useStore((s) => s.multiSelect);
  const s = useStore.getState;
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <header className="topbar">
      <button className="icon-btn drawer-toggle" onClick={() => s().set({ leftOpen: !s().leftOpen })} aria-label="Toggle left panel">
        <Icon name="menu" />
      </button>
      <div className="brand">
        <span className="logo">▦</span>
        <div>
          <strong>Woodler</strong>
          <small className={`save ${saveState}`} data-testid="save-state">
            {name} · {saveState === 'saved' ? 'Saved' : saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : 'Unsaved'}
          </small>
        </div>
      </div>
      <div className="tools">
        <button className="icon-btn" disabled={!canUndo} onClick={() => s().undo()} title="Undo (Ctrl+Z)" data-testid="undo">
          <Icon name="undo" />
        </button>
        <button className="icon-btn" disabled={!canRedo} onClick={() => s().redo()} title="Redo (Ctrl+Shift+Z)" data-testid="redo">
          <Icon name="redo" />
        </button>
        <span className="sep" />
        <button className={`icon-btn ${multi ? 'on' : ''}`} onClick={() => s().set({ multiSelect: !multi })} title="Multi-select (tap adds to selection)" data-testid="multi">
          <Icon name="multi" />
        </button>
        <button className={`icon-btn ${snapping ? 'on' : ''}`} onClick={() => s().set({ snapping: !snapping })} title="Snapping" data-testid="snap">
          <Icon name="magnet" />
        </button>
        <button className={`icon-btn ${xray ? 'on' : ''}`} onClick={() => s().set({ xray: !xray })} title="X-ray (see fasteners and hidden cuts)" data-testid="xray">
          <Icon name="eye" />
        </button>
        <button className="icon-btn" onClick={() => s().set({ frameRequest: s().frameRequest + 1 })} title="Frame all">
          <Icon name="frame" />
        </button>
        <span className="sep" />
        <button className="icon-btn" onClick={() => s().set({ projectsOpen: true })} title="Projects" data-testid="projects">
          <Icon name="folder" />
        </button>
        <button className="icon-btn hide-sm" onClick={exportProject} title="Export project file" data-testid="export">
          <Icon name="download" />
        </button>
        <button className="icon-btn hide-sm" onClick={() => fileRef.current?.click()} title="Import project file">
          <Icon name="upload" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="import-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importProjectFile(f);
            e.target.value = '';
          }}
        />
        <button className="icon-btn drawer-toggle" onClick={() => s().set({ rightOpen: !s().rightOpen })} aria-label="Toggle right panel">
          <Icon name="list" />
        </button>
      </div>
    </header>
  );
}

/** Floating, thumb-reachable action bar for the current selection. */
export function ActionBar() {
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  const contextPath = useStore((s) => s.contextPath);
  const join = useStore((s) => s.join);
  const asmId = useContextAssemblyId();
  if (join) return <div className="action-bar info">Blue = A, orange = B. Pick a joint type on the right; the preview updates live.</div>;
  const one = selection.length === 1 ? getAssembly(project, asmId).children.find((c) => c.id === selection[0]) : undefined;
  const isComp = one && project.definitions[one.defId]?.kind === 'assembly';
  return (
    <div className="action-bar-wrap">
      {contextPath.length > 0 && (
        <div className="context-banner">
          Editing component <Breadcrumb />
          <button className="primary" onClick={() => exitContext()} data-testid="exit-context">
            Done
          </button>
        </div>
      )}
      {selection.length > 0 && (
        <div className="action-bar" data-testid="action-bar">
          <span className="count">{selection.length}</span>
          <button onClick={() => rotateSelection(1, 1)} title="Rotate 90° (R)">
            <Icon name="rotate" />
            <span>Rotate</span>
          </button>
          <button onClick={duplicateSelection} title="Duplicate (Ctrl+D)" data-testid="duplicate">
            <Icon name="copy" />
            <span>Copy</span>
          </button>
          <button onClick={startJoin} disabled={selection.length !== 2} title="Join two pieces (J)" data-testid="join">
            <Icon name="link" />
            <span>Join</span>
          </button>
          <button onClick={selectConnected} title="Select connected">
            <Icon name="connected" />
            <span>Connected</span>
          </button>
          <button onClick={makeComponentFromSelection} title="Make component" data-testid="make-component">
            <Icon name="cube" />
            <span>Component</span>
          </button>
          {isComp && (
            <>
              <button onClick={() => enterComponent(one!.id)} title="Edit component">
                <Icon name="enter" />
                <span>Edit</span>
              </button>
              <button onClick={explodeSelection} title="Explode">
                <Icon name="explode" />
                <span>Explode</span>
              </button>
            </>
          )}
          <button className="danger" onClick={deleteSelection} title="Delete (Del)" data-testid="delete">
            <Icon name="trash" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function ProjectsDialog() {
  const open = useStore((s) => s.projectsOpen);
  const current = useStore((s) => s.project.id);
  const set = useStore((s) => s.set);
  const [rows, setRows] = useState<Omit<ProjectRow, 'data'>[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => void listProjects().then(setRows);
  useEffect(() => {
    if (open) refresh();
  }, [open]);
  if (!open) return null;
  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && set({ projectsOpen: false })}>
      <div className="modal" role="dialog" aria-label="Projects" data-testid="projects-dialog">
        <header>
          <h3>Projects</h3>
          <button className="icon-btn" onClick={() => set({ projectsOpen: false })} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="row wrap">
          <button className="primary" onClick={() => void newProject()} data-testid="new-project">
            <Icon name="plus" /> New project
          </button>
          <button onClick={() => void newProject(true)}>Example project</button>
          <button onClick={() => fileRef.current?.click()}>
            <Icon name="upload" /> Import file…
          </button>
          <button onClick={exportProject}>
            <Icon name="download" /> Export current
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importProjectFile(f);
              e.target.value = '';
            }}
          />
        </div>
        <p className="hint">Projects are stored in this browser (IndexedDB). Export files to back them up or move them to another device.</p>
        <ul className="project-list">
          {rows.map((r) => (
            <li key={r.id} className={r.id === current ? 'current' : ''}>
              <button className="grow" onClick={() => void openProject(r.id)}>
                <strong>{r.name}</strong>
                <small>{new Date(r.updatedAt).toLocaleString()}</small>
              </button>
              <button
                className="icon-btn"
                title="Delete project"
                onClick={async () => {
                  if (confirm(`Delete "${r.name}" from this browser? This cannot be undone.`)) {
                    await removeProject(r.id);
                    refresh();
                  }
                }}
              >
                <Icon name="trash" />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateSelection();
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAll();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelection();
      } else if (e.key === 'Escape') {
        if (s.join) s.set({ join: null });
        else if (s.selection.length) s.select([]);
        else if (s.contextPath.length) exitContext();
      } else if (e.key.toLowerCase() === 'r' && !mod) {
        rotateSelection(e.shiftKey ? 0 : 1, 1);
      } else if (e.key.toLowerCase() === 'j' && !mod) {
        startJoin();
      } else if (e.key === 'Enter' && s.selection.length === 1) {
        enterComponent(s.selection[0]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
