// Shared by the browser scripts (perf, check:escape, help:shots): find
// Chrome, start and stop the app's servers, sign in.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

/** The noc-console directory, wherever the script is run from. */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * playwright-core ships no browser: these scripts drive the Google Chrome
 * already installed. CHROME_PATH overrides the lookup (Chromium, a
 * non-standard install).
 */
export function launch(options = {}) {
  const executablePath = process.env.CHROME_PATH
  if (executablePath && !existsSync(executablePath)) throw new Error(`CHROME_PATH does not exist: ${executablePath}`)
  return chromium
    .launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }), ...options })
    .catch((e) => {
      throw new Error(`Could not start Chrome. Install Google Chrome or set CHROME_PATH.\n${e.message}`)
    })
}

async function waitFor(url, what) {
  for (let i = 0; i < 120; i++) {
    if (await fetch(url).then(() => true, () => false)) return
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`${what} did not come up at ${url}`)
}

/**
 * Runs a binary from node_modules/.bin in its own process group and waits
 * until `url` answers. stop() kills the whole group: killing only `npx` or
 * the shell would leave the real server running and holding its port.
 */
export async function start(bin, args, { url, env = {}, what = bin } = {}) {
  const child = spawn(resolve(ROOT, 'node_modules/.bin', bin), args, {
    cwd: ROOT, stdio: 'ignore', detached: true, env: { ...process.env, ...env },
  })
  const exited = new Promise((r) => child.once('exit', r))
  const stop = async () => {
    try { process.kill(-child.pid, 'SIGTERM') } catch { return } // already gone
    await exited
  }
  try {
    await Promise.race([waitFor(url, what), exited.then(() => { throw new Error(`${what} exited before it was up`) })])
  } catch (e) {
    await stop()
    throw e
  }
  return { stop }
}

/** The app in dev mode (mock). Port 5180, so it doesn't collide with your own `npm run dev` on 5173. */
export function startDev(port = Number(process.env.PORT ?? 5180)) {
  const url = `http://localhost:${port}/`
  return start('vite', ['--port', String(port), '--strictPort'], { url, what: 'vite dev' }).then((s) => ({ ...s, url }))
}

/** Signs in through the real form (any email works against the mock; the code is 123456) and picks a desk. */
export async function signIn(page, email = 'op214@cortai.example') {
  await page.getByPlaceholder('OP-214 or you@example.com').fill(email)
  await page.locator('.signin .btn.primary').click()
  await page.getByPlaceholder('123456').fill('123456')
  await page.locator('.signin .btn.primary').click()
  await page.locator('.signin .btn', { hasText: /^Desk / }).first().click()
  await page.locator('.queue-region').waitFor()
}

/** `--name value` and `--flag` from argv. */
export function args(argv = process.argv.slice(2)) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = true
    else out[a.slice(2)] = argv[++i]
  }
  return out
}
