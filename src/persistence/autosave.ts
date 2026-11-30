/**
 * Autosave: debounce project changes into IndexedDB. Also restores the last
 * opened project at startup.
 */
import { useStore } from '../store/useStore';
import { lastProjectId, loadProject, saveProject } from './db';
import { createProject } from '../model/project';
import { buildExampleProject } from '../model/example';

const DEBOUNCE_MS = 800;

export async function initPersistence(): Promise<void> {
  try {
    const id = await lastProjectId();
    const p = id ? await loadProject(id) : undefined;
    if (p) useStore.getState().loadProject(p);
    else {
      // first visit: start with the example so the app isn't an empty void
      const example = buildExampleProject();
      useStore.getState().loadProject(example);
      await saveProject(example);
    }
  } catch (e) {
    console.error(e);
    useStore.getState().loadProject(createProject());
    useStore.getState().toast('Local storage unavailable — changes will not be saved.', 'error');
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  useStore.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    if (s.saveState !== 'unsaved') return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const project = useStore.getState().project;
      useStore.setState({ saveState: 'saving' });
      try {
        await saveProject(project);
        if (useStore.getState().project === project) useStore.setState({ saveState: 'saved' });
        else useStore.setState({ saveState: 'unsaved' });
      } catch (e) {
        console.error(e);
        useStore.setState({ saveState: 'error' });
      }
    }, DEBOUNCE_MS);
  });

  window.addEventListener('beforeunload', (e) => {
    if (useStore.getState().saveState !== 'saved') {
      void saveProject(useStore.getState().project);
      e.preventDefault();
    }
  });
}

/** Save immediately (used before switching projects). */
export async function flushSave(): Promise<void> {
  const s = useStore.getState();
  if (s.saveState === 'saved') return;
  await saveProject(s.project);
  useStore.setState({ saveState: 'saved' });
}
