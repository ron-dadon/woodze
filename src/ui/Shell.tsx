/** Toasts and keyboard shortcuts (keyboard is optional — everything is also on screen). */
import { useEffect } from 'react';
import { useStore } from '../store/useStore';
import { deleteSelection, duplicateSelection, exitContext, rotateSelection, selectAll } from './actions';
import { joinFromSelection } from './Workspace';
import { enterComponent } from '../viewport/interaction';
import { applyMate, closeMate, startMate } from './mateLogic';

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
      if (s.screen !== 'editor' || s.newPartOpen) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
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
      } else if (k === 'r' && !mod) {
        rotateSelection(e.shiftKey ? 0 : 1, 1);
      } else if (k === 'j' && !mod) {
        joinFromSelection();
      } else if (k === 'm' && !mod) {
        startMate();
      } else if (k === 'n' && !mod) {
        s.set({ newPartOpen: true });
      } else if (e.key === 'Enter' && s.selection.length === 1) {
        enterComponent(s.selection[0]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
