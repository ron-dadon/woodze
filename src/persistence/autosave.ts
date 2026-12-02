/**
 * Saving (docs/BACKEND.md §6).
 *
 * * Signed in: project changes are saved to the account (debounced PUT to the
 *   API, with a viewport thumbnail). Startup resumes the most recently edited
 *   project.
 * * Signed out: nothing is stored anywhere. One project lives in memory; the
 *   user keeps it by exporting a file. Leaving with changes since the last
 *   export / import asks first.
 */
import { useStore } from '../store/useStore';
import { devSignIn, getAuth, listCloudProjects, loadCloudProject, loadSettings, saveCloudProject, saveSettings, signInWithGoogle, signOut } from './api';
import type { CatalogFastener } from '../model/fasteners';
import { validateProject } from '../model/projectSchema';
import { createProject } from '../model/project';
import type { Units } from '../model/types';
import { buildExampleProject } from '../model/example';
import { parsePath, pathFor } from './route';

const DEBOUNCE_MS = 800;

/** Grab a small JPEG of the 3D viewport (canvas uses preserveDrawingBuffer). */
export function captureThumb(): string | undefined {
  try {
    const st = useStore.getState();
    if (st.screen !== 'editor') return undefined;
    // a selection would be in the picture (orange outline): keep the stored thumbnail
    if (st.selection.length || st.join || st.mate || st.hoverJoint) return undefined;
    const src = document.querySelector<HTMLCanvasElement>('.viewport canvas');
    if (!src || !src.width || !src.height) return undefined;
    const W = 360;
    const H = 270;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = '#E8E3DA';
    ctx.fillRect(0, 0, W, H);
    // cover-crop the centre of the viewport
    const scale = Math.max(W / src.width, H / src.height);
    const sw = W / scale;
    const sh = H / scale;
    ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, W, H);
    return c.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}

export const signedIn = () => !!useStore.getState().auth.user;

let started: Promise<void> | null = null;

/**
 * Load who is signed in and the project to start with. Runs once per page,
 * even if called again (React's development mode runs effects twice).
 */
export function initPersistence(): Promise<void> {
  started ??= start();
  return started;
}

async function start(): Promise<void> {
  const auth = await getAuth();
  useStore.setState({ auth });
  // sign-in came back with an error (?signin_error=…)
  const params = new URLSearchParams(window.location.search);
  const failed = params.get('signin_error');
  if (failed) {
    params.delete('signin_error');
    const q = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${q ? `?${q}` : ''}`);
    useStore.getState().toast(failed === 'cancelled' ? 'Sign-in cancelled.' : 'Sign-in failed — please try again.', 'error');
  }

  const route = parsePath(window.location.pathname);
  if (auth.user)
    // account settings (custom fasteners) load alongside; a failure only loses them for now
    void loadSettings()
      .then((st) => useStore.setState({ customFasteners: st.fasteners, unitPref: st.units ?? null }))
      .catch((e) => console.error(e));
  if (auth.user) {
    try {
      const carried = takeCarried();
      if (carried) {
        // the project being worked on when signing in comes along into the account
        await saveCloudProject(carried);
        useStore.getState().loadProject(carried);
        useStore.getState().toast(`Saved “${carried.name}” to your account.`);
      } else if (route.screen === 'editor' && route.id) {
        try {
          useStore.getState().loadProject(await loadCloudProject(route.id));
        } catch (e) {
          useStore.getState().loadProject(createProject(), 'projects');
          useStore.getState().toast(`Couldn’t open that project: ${(e as Error).message}`, 'error');
        }
      } else {
        // the projects page; a first sign-in gets the example saved to the account
        const list = await listCloudProjects();
        if (!list.length) {
          const example = buildExampleProject();
          await saveCloudProject(example);
        }
        // nothing is open yet: a blank placeholder that is never saved
        useStore.getState().loadProject(createProject(), 'projects');
      }
    } catch (e) {
      console.error(e);
      useStore.getState().loadProject(createProject());
      useStore.setState({ saveState: 'error' });
      useStore.getState().toast(`Couldn’t load your projects: ${(e as Error).message}`, 'error');
    }
  } else {
    // signed out: the example, in memory only; /edit opens it, anything else is the home screen
    useStore.getState().loadProject(buildExampleProject(), route.screen === 'editor' && !route.id ? 'editor' : 'projects');
  }
  const st = useStore.getState();
  window.history.replaceState(null, '', pathFor(st.screen, st.project.id, !!st.auth.user) + window.location.search);

  let timer: ReturnType<typeof setTimeout> | undefined;
  useStore.subscribe((s, prev) => {
    if (s.project !== prev.project && !s.auth.user && s.saveState === 'unsaved') carryWorthy = true;
    if (s.project === prev.project || !s.auth.user || s.saveState !== 'unsaved') return;
    clearTimeout(timer);
    timer = setTimeout(() => void saveNow(), DEBOUNCE_MS);
  });

  window.addEventListener('beforeunload', (e) => {
    const st = useStore.getState();
    if (st.saveState === 'saved' || leavingToSignIn) return;
    if (st.auth.user) void saveNow(); // best effort; the prompt gives it time
    e.preventDefault();
  });
}

let inFlight: Promise<void> | null = null;

/** Save the current project to the account now (signed in only). */
async function saveNow(thumb = captureThumb()): Promise<void> {
  if (!signedIn()) return;
  if (inFlight) await inFlight;
  const project = useStore.getState().project;
  useStore.setState({ saveState: 'saving' });
  inFlight = (async () => {
    try {
      await saveCloudProject(project, thumb);
      // edits made while saving keep the state "unsaved" (and are saved next)
      useStore.setState({ saveState: useStore.getState().project === project ? 'saved' : 'unsaved' });
    } catch (e) {
      console.error(e);
      useStore.setState({ saveState: 'error' });
    } finally {
      inFlight = null;
    }
  })();
  await inFlight;
}

/** Save immediately before switching projects (signed in). Signed out: nothing to do. */
export async function flushSave(): Promise<void> {
  if (!signedIn()) return;
  const s = useStore.getState();
  // refresh the thumbnail even when nothing changed
  if (s.saveState === 'saved') {
    const thumb = captureThumb();
    if (thumb) await saveCloudProject(s.project, thumb).catch(() => undefined);
    return;
  }
  await saveNow();
}

/**
 * Signed out, the in-memory project is the only copy: replacing it (new,
 * open a file) asks first when it has changes since the last export.
 */
export function confirmDiscard(): boolean {
  const s = useStore.getState();
  if (s.auth.user || s.saveState === 'saved') return true;
  return window.confirm(`“${s.project.name}” has changes that aren’t exported. Replace it anyway? (Export it first to keep it.)`);
}

// ------------------------------------------------------------------ sign-in / out

const CARRY_KEY = 'woodze_carry';
/** the signed-out project was edited or opened from a file (worth keeping on sign-in) */
let carryWorthy = false;
let leavingToSignIn = false;
export function markCarryWorthy() {
  carryWorthy = true;
}

/**
 * Sign in (Google, or the local dev account). The page reloads / redirects,
 * which would lose the signed-out project, so a project worth keeping rides
 * along in sessionStorage (this tab only, removed on return) and is saved to
 * the account by initPersistence.
 */
export async function beginSignIn(provider: 'google' | 'dev') {
  if (!signedIn() && carryWorthy) {
    try {
      sessionStorage.setItem(CARRY_KEY, JSON.stringify(useStore.getState().project));
      leavingToSignIn = true; // the project is safe: no "leave site?" prompt
    } catch {
      // storage blocked / full: sign-in still works; the browser warns before leaving
    }
  } else if (!signedIn()) leavingToSignIn = true; // nothing worth keeping
  if (provider === 'google') signInWithGoogle(window.location.pathname);
  else {
    try {
      await devSignIn();
      window.location.reload();
    } catch (e) {
      useStore.getState().toast(`Dev sign-in failed: ${(e as Error).message}`, 'error');
    }
  }
}

function takeCarried() {
  let text: string | null = null;
  try {
    text = sessionStorage.getItem(CARRY_KEY);
    sessionStorage.removeItem(CARRY_KEY);
  } catch {
    return null;
  }
  if (!text) return null;
  try {
    return validateProject(JSON.parse(text));
  } catch {
    return null;
  }
}

export async function signOutAndReload() {
  await flushSave().catch(() => undefined);
  try {
    await signOut();
  } catch (e) {
    useStore.getState().toast(`Couldn’t sign out: ${(e as Error).message}`, 'error');
    return;
  }
  window.location.assign('/');
}

/** The whole settings document (PUT replaces it), from the store. */
function saveAccountSettings(): Promise<void> {
  const s = useStore.getState();
  return saveSettings({ fasteners: s.customFasteners.map((f) => ({ ...f, custom: true as const })), units: s.unitPref ?? undefined });
}

/** Signed in: new projects start in the units chosen last (saved to the account). */
export function rememberUnits(units: Units): void {
  if (!signedIn() || useStore.getState().unitPref === units) return;
  useStore.setState({ unitPref: units });
  void saveAccountSettings().catch((e) => console.error(e));
}

/**
 * Replace the user's custom fasteners: saved to the account when signed in
 * (kept for this session either way).
 */
export async function setCustomFasteners(list: CatalogFastener[]): Promise<void> {
  const before = useStore.getState().customFasteners;
  useStore.setState({ customFasteners: list });
  if (!signedIn()) return;
  try {
    await saveAccountSettings();
  } catch (e) {
    useStore.setState({ customFasteners: before });
    useStore.getState().toast(`Couldn’t save your fastener: ${(e as Error).message}`, 'error');
  }
}
