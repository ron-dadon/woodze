/**
 * Worker tests run inside workerd (Cloudflare's runtime) with a local D1;
 * storage is isolated per test file. docs/BACKEND.md §1.
 */
import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineProject } from 'vitest/config';

export default defineProject(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, '../migrations'));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: path.join(import.meta.dirname, '../wrangler.jsonc') },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            GOOGLE_CLIENT_ID: 'test-client-id',
            GOOGLE_CLIENT_SECRET: 'test-client-secret',
            DEV_LOGIN: '1',
          },
        },
      }),
    ],
    test: {
      name: 'worker',
      include: ['**/*.test.ts'],
      setupFiles: ['./test-setup.ts'],
    },
  };
});
