/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// Where /api goes when the app runs with VITE_NOC_API=http (the default mock
// mode never calls /api): the stub server (`npm run stub`, server/stub.ts) on
// 8787, unless NOC_API_TARGET says otherwise, e.g. the real server
// (`npm run server`) on http://localhost:8080. Set it in .env.development.local.
// No VITE_ prefix: only this config reads it, it never reaches the browser.
const STUB = 'http://localhost:8787'
// go2rtc, when there is one (video/README.md). In production the NOC serves
// camera video same-origin under /api/video and forwards it to go2rtc's /api
// after checking the session (API-CONTRACT.md §7a); this does the forwarding
// in development, without the check.
const GO2RTC = process.env.VITE_GO2RTC_URL ?? 'http://localhost:1984'
const video = { target: GO2RTC, ws: true, changeOrigin: true, rewrite: (p: string) => p.replace(/^\/api\/video/, '/api') }

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // `--mode perf` / `perf-http` (npm run perf:build): React's profiling build, so the perf
  // probe's Profiler reports real production timings (docs/PERFORMANCE.md).
  resolve: mode.startsWith('perf') ? { alias: { 'react-dom/client': 'react-dom/profiling' } } : {},
  server: {
    // Same origin for the browser, so the session cookie (API-CONTRACT.md §2e)
    // needs no CORS and the WebSocket upgrade carries it automatically.
    // '/api/video' first: the first matching prefix wins.
    proxy: {
      '/api/video': video,
      '/api': { target: loadEnv(mode, process.cwd(), 'NOC_').NOC_API_TARGET || STUB, ws: true },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
}))
