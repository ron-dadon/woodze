/**
 * Addresses (docs/DESIGN.md "Addresses"): the URL says which screen is open,
 * so refresh, back / forward and bookmarks keep you where you were.
 *
 *   /          projects page (signed out: the home screen)
 *   /p/<id>    one of your projects in the editor (signed in)
 *   /edit      the editor, signed out (the in-memory project)
 */
import type { Screen } from '../store/useStore';

export type Route = { screen: 'projects' } | { screen: 'editor'; id: string | null };

export function parsePath(path: string): Route {
  const m = /^\/p\/([^/]+)\/?$/.exec(path);
  if (m) {
    try {
      return { screen: 'editor', id: decodeURIComponent(m[1]) };
    } catch {
      return { screen: 'projects' };
    }
  }
  if (/^\/edit\/?$/.test(path)) return { screen: 'editor', id: null };
  return { screen: 'projects' };
}

export function pathFor(screen: Screen, projectId: string, signedIn: boolean): string {
  if (screen === 'projects') return '/';
  return signedIn ? `/p/${encodeURIComponent(projectId)}` : '/edit';
}
