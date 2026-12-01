/**
 * Client for the Woodze API Worker (docs/BACKEND.md §3). Same-origin, so the
 * session cookie goes along automatically.
 */
import type { Project } from '../model/types';
import type { UserSettings } from '../model/fasteners';

export interface User {
  id: string;
  email: string;
  name: string;
  picture: string | null;
}

export interface AuthInfo {
  user: User | null;
  /** local development: "Dev sign-in" is available */
  devLogin: boolean;
  /** Google sign-in is configured on the server */
  google: boolean;
}

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  thumb: string | null;
  parts: number;
  components: number;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers },
    });
  } catch {
    throw new ApiError(0, 'Can’t reach the server — check your connection.');
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Server error (${res.status}).`);
  return body;
}

/** Who is signed in. Never throws: a missing / unreachable API means "signed out". */
export async function getAuth(): Promise<AuthInfo> {
  try {
    return await api<AuthInfo>('/api/auth/me');
  } catch {
    return { user: null, devLogin: false, google: false };
  }
}

/** Full-page redirect to Google; comes back to `returnPath`. */
export function signInWithGoogle(returnPath = '/') {
  window.location.assign(`/api/auth/google?return=${encodeURIComponent(returnPath)}`);
}

export async function devSignIn(): Promise<void> {
  await api('/api/auth/dev-login', { method: 'POST', body: JSON.stringify({ email: 'dev@localhost', name: 'Dev user' }) });
}

export async function signOut(): Promise<void> {
  await api('/api/auth/logout', { method: 'POST' });
}

export async function listCloudProjects(): Promise<ProjectSummary[]> {
  return (await api<{ projects: ProjectSummary[] }>('/api/projects')).projects;
}

export async function loadCloudProject(id: string): Promise<Project> {
  return (await api<{ project: Project }>(`/api/projects/${encodeURIComponent(id)}`)).project;
}

/** Create / replace. `thumb` undefined keeps the stored thumbnail. */
export async function saveCloudProject(p: Project, thumb?: string): Promise<void> {
  await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: 'PUT', body: JSON.stringify({ project: p, thumb }) });
}

export async function deleteCloudProject(id: string): Promise<void> {
  await api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function loadSettings(): Promise<UserSettings> {
  return (await api<{ settings: UserSettings }>('/api/settings')).settings;
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ settings }) });
}

/** Delete the account and everything stored for it (projects, settings, sessions). */
export async function deleteAccount(): Promise<void> {
  await api('/api/account', { method: 'DELETE' });
}
