/**
 * A deploy renames the app's lazily loaded files (content hashes), so a tab
 * opened before it asks for files that no longer exist. When that happens,
 * save, reload once to pick up the new version, and say so after the reload.
 */
import { useStore } from '../store/useStore';
import { flushSave, signedIn } from '../persistence/autosave';
import { markUpdateAvailable } from './updateCheck';

const KEY = 'woodze.reloadedForUpdate';

/** True when the error is a failed load of one of the app's own lazy files. */
export function isStaleChunkError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload/i.test(msg);
}

/** Reload to the new version, unless that would lose work or we just did. */
export async function reloadForNewVersion(retryHint: string): Promise<void> {
  const s = useStore.getState();
  markUpdateAvailable();
  let recent = false;
  try {
    recent = Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 30_000;
  } catch {
    /* storage blocked */
  }
  // signed out, unsaved changes live only in this tab: never reload them away
  const wouldLoseWork = refreshLosesWork();
  if (recent || wouldLoseWork) {
    s.toast(
      wouldLoseWork
        ? 'Woodze was updated since this page opened. Export your project, then reload the page to continue.'
        : 'Couldn’t load part of Woodze. Check your connection and try again.',
      'error',
    );
    return;
  }
  s.toast('Woodze was updated — reloading to get the new version…');
  await refreshNow(retryHint);
}

/** True when refreshing would throw away changes that exist only in this tab. */
export function refreshLosesWork(): boolean {
  return !signedIn() && useStore.getState().saveState !== 'saved';
}

/** Save (signed in), then reload to the deployed version. */
export async function refreshNow(hint = ''): Promise<void> {
  await flushSave().catch(() => undefined);
  try {
    sessionStorage.setItem(KEY, String(Date.now()));
    sessionStorage.setItem(`${KEY}.hint`, hint);
  } catch {
    /* storage blocked */
  }
  window.location.reload();
}

/** After such a reload, tell the person what happened and what to redo. */
export function announceUpdateReload(): void {
  try {
    const hint = sessionStorage.getItem(`${KEY}.hint`);
    if (hint === null) return;
    sessionStorage.removeItem(`${KEY}.hint`);
    useStore.getState().toast(`Updated to the latest Woodze.${hint ? ` ${hint}` : ''}`);
  } catch {
    /* storage blocked */
  }
}
