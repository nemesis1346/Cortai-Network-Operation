/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The stub server (`npm run stub`, server/stub.ts) listens here. Only used when
// the app runs with VITE_NOC_API=http; the default mock mode never calls /api.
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
    proxy: { '/api/video': video, '/api': { target: STUB, ws: true } },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
}))
