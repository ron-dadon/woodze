/**
 * Woodze API Worker (docs/BACKEND.md). Static files are served by Workers
 * Assets; only /api/* reaches this code (wrangler.jsonc: run_worker_first).
 */
import { handleAccount } from './account';
import { currentUser, handleAuth } from './auth';
import { error } from './http';
import { handleProjects } from './projects';
import { handleSettings } from './settings';

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/auth/')) return await handleAuth(req, env, url);
      if (url.pathname === '/api/projects' || url.pathname.startsWith('/api/projects/')) {
        const user = await currentUser(req, env);
        if (!user) return error(401, 'Sign in to use cloud projects.');
        return await handleProjects(req, env, url, user);
      }
      if (url.pathname === '/api/settings') {
        const user = await currentUser(req, env);
        if (!user) return error(401, 'Sign in to keep settings.');
        return await handleSettings(req, env, url, user);
      }
      if (url.pathname === '/api/account') {
        const user = await currentUser(req, env);
        if (!user) return error(401, 'Not signed in.');
        return await handleAccount(req, env, url, user);
      }
      return error(404, 'Not found');
    } catch (e) {
      console.error(e);
      return error(500, 'Something went wrong on the server.');
    }
  },
} satisfies ExportedHandler<Env>;
