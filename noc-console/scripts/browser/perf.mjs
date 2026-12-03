// Scale check (docs/PERFORMANCE.md): drives the perf build in headless
// Chrome and prints the numbers the document's tables are made of.
//
//   npm run perf:build                    once, and after changing the app
//   npm run perf                          in-page mock, all scenarios, 1× and 4× CPU
//   npm run perf -- --http                over REST + WebSocket against the stub
//   npm run perf -- --cpu 1 --scenarios stress --window 10 --out perf.json
//
// Each run: sign in, wait for the 3 lanes the fixture opens, warm up 3 s,
// then measure for --window seconds (default 20) while acting like an
// operator: switch lane (B, A, C, A) and type a short note every ~1.5 s.
// Numbers come from the probe in the perf build (src/perf/probe.tsx).
import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ROOT, args, launch, signIn, start } from './lib.mjs'

const opt = args()
const HTTP = opt.http === true
const ALL = { idle: 0, standard: 50, stress: 200 }
const scenarios = String(opt.scenarios ?? 'idle,standard,stress').split(',').map((name) => {
  if (!(name in ALL)) throw new Error(`Unknown scenario "${name}". Use: ${Object.keys(ALL).join(', ')}`)
  return { name, burst: ALL[name] }
})
const cpus = String(opt.cpu ?? '1,4').split(',').map(Number)
const windowMs = Number(opt.window ?? 20) * 1000
const WARMUP_MS = 3000
const PORT = HTTP ? 4175 : 4174
const outDir = HTTP ? 'dist-perf-http' : 'dist-perf'

if (!existsSync(resolve(ROOT, outDir, 'index.html'))) {
  console.error(`No ${outDir}/ yet. Run \`npm run perf:build\` first.`)
  process.exit(1)
}

// vite preview proxies /api to the stub (vite.config.ts) in HTTP mode.
const preview = await start('vite', ['preview', '--outDir', outDir, '--port', String(PORT), '--strictPort'], {
  url: `http://localhost:${PORT}/`, what: 'vite preview',
})
const browser = await launch({ args: ['--enable-precise-memory-info'] })
const results = []
let stub = null

/** Runs one driver step; a failure names the run and the step instead of a bare Playwright timeout. */
async function step(run, name, fn) {
  try {
    return await fn()
  } catch (e) {
    throw new Error(`${run}: step "${name}" failed: ${e.message.split('\n')[0]}`)
  }
}

/** The bundle says what it was built as (src/perf/probe.tsx). A mock bundle
 * served as dist-perf-http would never call the stub and just time out. */
async function checkBuild(page, run) {
  const build = await page.waitForFunction(() => window.__nocPerf?.build, null, { timeout: 10000 })
    .then((h) => h.jsonValue())
    .catch(() => null)
  const want = HTTP ? { transport: 'http' } : { transport: 'mock', fixture: 'load' }
  const ok = build && Object.entries(want).every(([k, v]) => build[k] === v)
  if (!ok) {
    throw new Error(`${run}: ${outDir}/ was built as ${build ? JSON.stringify(build) : 'a non-perf bundle'}, ` +
      `expected ${JSON.stringify(want)}. Rebuild with \`npm run perf:build\`.`)
  }
}
try {
  for (const cpu of cpus) {
    for (const sc of scenarios) {
      // Over the wire the stub owns the fixture, so each scenario gets a fresh one at its burst size.
      if (HTTP) {
        stub = await start('tsx', ['server/stub.ts'], {
          url: 'http://localhost:8787/api/snapshot', what: 'stub server',
          env: { NOC_FIXTURE: 'load', NOC_BURST: String(sc.burst), NOC_SEED: '1' },
        })
      }
      const run = `${HTTP ? 'http' : 'mock'} ${cpu}× ${sc.name}`
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })
      await page.goto(`http://localhost:${PORT}/?burst=${sc.burst}&seed=1`)
      await checkBuild(page, run)
      await step(run, 'sign in', () => signIn(page, 'op@example.com'))
      await step(run, 'wait for the 3 lanes', async () => {
        await page.locator('.ws-video').waitFor({ timeout: 30000 })
        await page.waitForFunction(() => document.querySelectorAll('.lane-card').length === 2, null, { timeout: 30000 })
      })
      const shape = await page.evaluate(() => ({
        queueRows: document.querySelectorAll('.queue-region .row').length,
        laneCards: document.querySelectorAll('.lane-card').length,
      }))
      await page.waitForTimeout(WARMUP_MS)
      await page.evaluate(() => window.__nocPerf.reset())

      // Operator activity. Focus moves with focus()/blur(), not mouse clicks:
      // a click first waits for the page to accept input, which at 4× CPU over
      // HTTP once ran out the 30 s action timeout (Yassine, 3 Dec). Keystrokes
      // are still real key events, so input latency is measured the same way.
      // Blurring matters: lane keys typed while the note has focus would land in it.
      page.setDefaultTimeout(10000)
      const end = Date.now() + windowMs
      let k = 0
      while (Date.now() < end) {
        const key = ['b', 'a', 'c', 'a'][k++ % 4]
        await step(run, `switch to lane ${key.toUpperCase()}`, () => page.keyboard.press(key))
        await page.waitForTimeout(300)
        const note = page.locator('#note-in')
        if (await note.count()) {
          await step(run, 'type a note', async () => {
            await note.focus()
            await page.keyboard.type('subject at gate', { delay: 40 })
            await page.keyboard.press('Escape')
            await note.blur()
          })
        }
        await page.waitForTimeout(1200)
      }

      const r = await page.evaluate(() => window.__nocPerf.report())
      results.push({ mode: HTTP ? 'http' : 'mock', cpu, scenario: sc.name, burst: sc.burst, ...shape, ...r })
      console.log(
        `${HTTP ? 'http' : 'mock'} ${cpu}× ${sc.name.padEnd(8)} ${String(sc.burst).padStart(3)}/s | ` +
          `commits/s ${r.commitsPerSec} | render ms/s ${r.renderMsPerSec} | commit p95 ${r.commitMsP95} ms | ` +
          `fps ${r.fps} | frames >33ms ${r.framesOver33ms} >50ms ${r.framesOver50ms} | ` +
          `long tasks ${r.longTasks} (${r.longTaskMs} ms) | input p95 ${r.inputMsP95} ms | heap ${r.heapMB} MB`,
      )
      await page.close()
      if (stub) { await stub.stop(); stub = null }
    }
  }
} catch (e) {
  console.error(e.message) // already says which run and step
  process.exitCode = 1
} finally {
  await browser.close()
  if (stub) await stub.stop()
  await preview.stop()
}
if (opt.out && results.length) {
  writeFileSync(String(opt.out), JSON.stringify(results, null, 2))
  console.log(`\nWrote ${results.length} results to ${opt.out}`)
}
