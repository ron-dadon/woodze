/** Toasts and keyboard shortcuts (keyboard is optional — everything is also on screen). */
import { useEffect } from 'react';
import { useStore } from '../store/useStore';
import { deleteSelection, duplicateSelection, exitContext, exportProject, rotateSelection, selectAll } from './actions';
import { refreshNow } from './staleBuild';
import { joinFromSelection } from './Workspace';
import { enterComponent } from '../viewport/interaction';
import { applyMate, closeMate, startMate } from './mateLogic';

/**
 * A newer Woodze is live: stays until the page is refreshed. Signed in, the
 * project is saved first; signed out with changes, it offers Export first.
 */
export function UpdateBanner() {
  const available = useStore((s) => s.updateAvailable);
  const losesWork = useStore((s) => !s.auth.user && s.saveState !== 'saved');
  const signedIn = useStore((s) => !!s.auth.user);
  if (!available) return null;
  const refresh = () => {
    if (losesWork && !window.confirm('Your project has changes that aren’t exported and will be lost. Refresh anyway?')) return;
    void refreshNow();
  };
  return (
    <div className="update-banner" role="status" data-testid="update-banner">
      <span className="grow">
        <b>A new version of Woodze is available.</b>{' '}
        {losesWork
          ? 'Export your project, then refresh to keep working.'
          : signedIn
            ? 'Refresh to keep working — your project is saved first.'
            : 'Refresh to keep working.'}
      </span>
      {losesWork && (
        <button className="btn small" onClick={exportProject} data-testid="update-export">
          Export
        </button>
      )}
      <button className="btn small primary" onClick={refresh} data-testid="update-refresh">
        Refresh
      </button>
    </div>
  );
}

/** `inStage`: in the editor, above the selection bar, clear of the view buttons. */
export function Toasts({ inStage = false }: { inStage?: boolean }) {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className={`toasts ${inStage ? 'in-stage' : ''}`} aria-live="polite">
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
      if (s.screen !== 'editor' || s.newPartOpen) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      // single-letter shortcuts (R, J, M, N) only while the 3D view has focus,
      // so speech-input and keyboard users can't fire them by accident
      // elsewhere (WCAG 2.1.4; public/accessibility.html)
      const inView = !!el?.closest?.('.viewport');
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        s.redo();
      } else if (s.join) {
        if (e.key === 'Escape') s.set({ join: null });
      } else if (s.mate) {
        if (e.key === 'Escape') {
          if (s.mate.picks.length) s.set({ mate: { ...s.mate, picks: [] } });
          else closeMate();
        } else if (e.key === 'Enter') applyMate();
      } else if (mod && k === 'd') {
        e.preventDefault();
        duplicateSelection(e.shiftKey); // Ctrl+Shift+D: duplicate unique
      } else if (mod && k === 'a') {
        e.preventDefault();
        selectAll();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelection();
      } else if (e.key === 'Escape') {
        if (s.rotateDrag) return; // finishing a ring drag
        if (s.makeComponent) s.set({ makeComponent: null });
        else if (s.tool === 'rotate') s.set({ tool: 'select' });
        else if (s.leftPanel) s.set({ leftPanel: null });
        else if (s.selection.length) s.select([]);
        else if (s.contextPath.length) exitContext();
      } else if (k === 'r' && !mod && inView) {
        rotateSelection(e.shiftKey ? 0 : 1, 1);
      } else if (k === 'j' && !mod && inView) {
        joinFromSelection();
      } else if (k === 'm' && !mod && inView) {
        startMate();
      } else if (k === 'n' && !mod && inView) {
        s.set({ newPartOpen: true });
      } else if (e.key === 'Enter' && s.selection.length === 1) {
        enterComponent(s.selection[0]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
