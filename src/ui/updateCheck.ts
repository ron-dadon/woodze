/**
 * Notices when a newer Woodze has been deployed while this tab is open: the
 * build id baked into this bundle vs the one in /version.json. Checked every
 * few minutes and whenever the tab comes back into view. A failed load of a
 * lazy file (staleBuild.ts) means the same thing.
 */
import { useStore } from '../store/useStore';

const EVERY_MS = 5 * 60_000;
let started = false;

export function markUpdateAvailable() {
  if (!useStore.getState().updateAvailable) useStore.getState().set({ updateAvailable: true });
}

async function check() {
  if (useStore.getState().updateAvailable) return;
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const { build } = (await res.json()) as { build?: string };
    if (build && build !== __BUILD_ID__) markUpdateAvailable();
  } catch {
    /* offline or blocked: try again later */
  }
}

export function startUpdateCheck() {
  // the dev server has no /version.json and reloads itself
  if (started || import.meta.env.DEV) return;
  started = true;
  setInterval(() => void check(), EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
  window.addEventListener('focus', () => void check());
}
