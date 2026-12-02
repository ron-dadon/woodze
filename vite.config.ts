import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig, type Plugin } from 'vitest/config'

/** /privacy, /terms and /accessibility are static pages in public/. Cloudflare serves
 *  public/privacy.html at /privacy by itself; the dev server needs this. */
const legalPages = (): Plugin => ({
  name: 'woodze-legal-pages',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = req.url?.split('?')[0]
      if (path === '/privacy' || path === '/terms' || path === '/accessibility') req.url = `${path}.html`
      next()
    })
  },
})

/** One id per build: baked into the app and published as /version.json, so an
 *  open tab can tell a newer deploy is live (src/ui/updateCheck.ts). */
const BUILD_ID = `${(process.env.GITHUB_SHA ?? 'local').slice(0, 7)}-${Date.now().toString(36)}`
const versionFile = (): Plugin => ({
  name: 'woodze-version-file',
  generateBundle() {
    // the browser app only, not the API Worker's bundle
    if (this.environment && this.environment.name !== 'client') return
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) })
  },
})

// https://vite.dev/config/
export default defineConfig({
  // the Cloudflare plugin runs the API Worker (worker/) inside Vite's dev
  // server and builds it alongside the app (docs/BACKEND.md); not under Vitest,
  // where the worker tests have their own project (worker/vitest.config.ts)
  plugins: [legalPages(), versionFile(), react(), ...(process.env.VITEST ? [] : [cloudflare()])],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  // absolute: deep links like /p/<id> must still load /assets/*
  base: '/',
  build: {
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        advancedChunks: {
          groups: [{ name: 'three', test: /node_modules[\\/](three|three-stdlib|three-bvh-csg|three-mesh-bvh|@react-three)/ }],
        },
      },
    },
  },
  test: {
    projects: [
      { extends: true, test: { name: 'app', environment: 'node', include: ['src/**/*.test.ts'] } },
      'worker/vitest.config.ts',
    ],
  },
})
