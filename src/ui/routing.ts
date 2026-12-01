/**
 * Keeps the address bar and the screen in step (persistence/route.ts):
 * switching screens or projects pushes a history entry; back / forward
 * switches the screen (saving first, like the app's own buttons).
 */
import { useStore } from '../store/useStore';
import { parsePath, pathFor } from '../persistence/route';
import { goToProjects, openProject } from './actions';

let started = false;

export function startRouting() {
  if (started) return;
  started = true;

  useStore.subscribe((s, prev) => {
    if (s.screen === prev.screen && s.project.id === prev.project.id && s.auth.user === prev.auth.user) return;
    const path = pathFor(s.screen, s.project.id, !!s.auth.user);
    if (path !== window.location.pathname) window.history.pushState(null, '', path);
  });

  window.addEventListener('popstate', () => {
    const route = parsePath(window.location.pathname);
    const s = useStore.getState();
    if (route.screen === 'projects') {
      if (s.screen !== 'projects') void goToProjects();
      return;
    }
    if (!s.auth.user || !route.id || route.id === s.project.id) {
      if (s.screen !== 'editor') s.set({ screen: 'editor' });
      return;
    }
    void openProject(route.id);
  });
}
