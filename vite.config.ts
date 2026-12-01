import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  // the Cloudflare plugin runs the API Worker (worker/) inside Vite's dev
  // server and builds it alongside the app (docs/BACKEND.md); not under Vitest,
  // where the worker tests have their own project (worker/vitest.config.ts)
  plugins: [react(), ...(process.env.VITEST ? [] : [cloudflare()])],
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
