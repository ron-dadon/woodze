/**
 * Keyboard and focus helpers for menus and dialogs (accessibility statement,
 * public/accessibility.html; docs/DESIGN.md §Accessibility).
 */
import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e.offsetParent !== null || e === document.activeElement);
}

/**
 * A pop-up menu inside `anchor` (whose first button opens it): closes on a
 * pointer press outside, or on Escape, which also puts focus back on that
 * button. Opening moves focus to the first item.
 */
export function useMenu(open: boolean, onClose: () => void, anchor: RefObject<HTMLElement | null>) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const close = () => closeRef.current();
    if (!open) return;
    const root = anchor.current;
    const trigger = root?.querySelector<HTMLElement>('button');
    const menu = root?.querySelector<HTMLElement>('[role=menu]');
    const items = menu ? focusables(menu) : [];
    items[0]?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => !root?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        trigger?.focus();
        return;
      }
      if (!menu || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const list = focusables(menu);
      if (!list.length) return;
      e.preventDefault();
      const at = list.indexOf(document.activeElement as HTMLElement);
      const next =
        e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
      list[next].focus();
    };
    window.addEventListener('pointerdown', onDown);
    root?.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      root?.removeEventListener('keydown', onKey);
    };
  }, [open, anchor]);
}

/**
 * A modal dialog: focus moves into it when it opens (the element marked
 * `data-autofocus`, else the first control), Tab and Shift+Tab stay inside,
 * and focus goes back to where it was when it closes.
 */
export function useDialogFocus(open: boolean, dialog: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const root = dialog.current;
    if (!root) return;
    const first = root.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(root)[0] ?? root;
    first.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = focusables(root);
      if (!list.length) return;
      const a = list[0];
      const z = list[list.length - 1];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      } else if (!root.contains(document.activeElement)) {
        e.preventDefault();
        a.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [open, dialog]);
}
