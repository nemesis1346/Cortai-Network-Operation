// One Escape closes exactly one layer, the top one (src/hooks/useEscapeLayer.ts).
//
//   npm run check:escape
//
// Starts the app (mock) on :5180, stacks modals the way an operator would
// and checks what's open after every Escape. Exits 1 on any failure; on a
// script error it saves a screenshot to escape-error.png in the temp folder.
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch, signIn, startDev } from './lib.mjs'

const LAYERS = {
  report: '.modal.shift-report', settings: '.modal.settings', history: '.modal.history', record: '.modal.record',
  help: '.modal.help', lightbox: '.help-lightbox-backdrop', palette: '.palette', closeout: '[aria-labelledby="co-title"]',
  discard: '[aria-labelledby="discard-title"]', dispatch: '[aria-labelledby="dispatch-confirm-title"]', wall: '.wall-overlay',
  camview: '.camera-workspace',
}

const dev = await startDev()
const browser = await launch()
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
let pass = 0
let fail = 0

const openList = async () => {
  const open = []
  for (const [name, sel] of Object.entries(LAYERS)) if (await page.locator(sel).count()) open.push(name)
  return open.join('+') || 'nothing'
}
const esc = async () => {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
}
const check = (name, ok, detail) => {
  ok ? pass++ : fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
}
const expectOpen = async (name, want) => {
  const got = await openList()
  check(name, got === want, `open = ${got}${got === want ? '' : `  (expected ${want})`}`)
}
const click = (name) => page.getByRole('button', { name, exact: true }).first().click()

try {
  await page.goto(dev.url)
  await signIn(page, 'op@example.com')

  console.log('-- 1. Help (F1) over Shift report')
  await click('Shift report'); await page.keyboard.press('F1'); await page.waitForTimeout(400)
  await expectOpen('both up', 'report+help')
  await esc(); await expectOpen('Esc #1 closes Help only', 'report')
  await esc(); await expectOpen('Esc #2 closes Shift report', 'nothing')

  console.log('-- 2. Palette (Ctrl+K) over Settings')
  await click('Settings'); await page.keyboard.press('Control+k'); await page.waitForTimeout(300)
  await expectOpen('both up, focus in palette search', 'settings+palette')
  await esc(); await expectOpen('Esc #1 closes the palette only', 'settings')
  await esc(); await expectOpen('Esc #2 closes Settings', 'nothing')

  console.log('-- 3. Help lightbox inside Help')
  await page.keyboard.press('F1'); await page.waitForTimeout(400)
  await page.locator('.help-figure').first().click(); await page.waitForTimeout(300)
  await expectOpen('lightbox up', 'help+lightbox')
  await esc(); await expectOpen('Esc #1 closes the lightbox only', 'help')
  await esc(); await expectOpen('Esc #2 closes Help', 'nothing')

  console.log('-- 4. Closeout: typed memo, then the discard confirm')
  await page.locator('.queue-region .row').first().click(); await page.locator('.ws-close-btn').waitFor()
  await page.locator('.ws-close-btn').click()
  const memo = page.locator('[aria-labelledby="co-title"] textarea')
  await memo.fill('Half-written memo about the sedan')
  await esc(); await expectOpen('Esc #1 asks before discarding the memo', 'closeout+discard')
  await esc(); await expectOpen('Esc #2 closes the confirm, memo kept', 'closeout')
  const kept = await memo.inputValue()
  check('memo still there', kept.startsWith('Half-written'), `"${kept}"`)
  await memo.fill('Same white sedan as Tuesday, left after announcement.')
  await page.getByRole('button', { name: 'Record and close' }).click(); await page.waitForTimeout(400)

  console.log('-- 5. Record over History')
  await expectOpen('Record view after close', 'record')
  await esc(); await expectOpen('Esc closes it', 'nothing')
  await click('History'); await page.waitForTimeout(300)
  await page.locator('.hist-row').first().click(); await page.waitForTimeout(300)
  await expectOpen('Record over History', 'history+record')
  await esc(); await expectOpen('Esc #1 closes the Record only', 'history')
  await esc(); await expectOpen('Esc #2 closes History', 'nothing')

  console.log('-- 6. Dispatch confirm')
  await page.locator('.queue-region .row').first().click(); await page.locator('.ws-close-btn').waitFor()
  await page.getByRole('button', { name: /Confirm dispatch/ }).first().click(); await page.waitForTimeout(200)
  await expectOpen('dispatch confirm up', 'dispatch')
  await esc(); await expectOpen('Esc cancels it', 'nothing')
  const ladder = await page.locator('.ws-decide').textContent()
  check('dispatch not sent', !/Dispatch confirmed|Dispatched/.test(ladder))

  console.log('-- 7. Camera wall, then camera view with Help on top')
  await page.keyboard.press('w'); await page.waitForTimeout(300)
  await expectOpen('wall up', 'wall')
  await esc(); await expectOpen('Esc closes the wall', 'nothing')
  await page.keyboard.press('w'); await page.waitForTimeout(300)
  await page.locator('.tile', { hasText: '20 · ' }).click(); await page.waitForTimeout(300) // a live camera in the mock
  await page.keyboard.press('F1'); await page.waitForTimeout(400)
  await expectOpen('camera view + Help', 'help+camview')
  await esc(); await expectOpen('Esc #1 closes Help, camera view stays', 'camview')
  await esc(); await expectOpen('Esc #2 back to the lane', 'nothing')

  console.log('-- 8. Escape with nothing open')
  await esc(); await expectOpen('still nothing open', 'nothing')
  check('still on the lane', (await page.locator('.ws-close-btn').count()) > 0)
} catch (e) {
  fail++
  const shot = join(tmpdir(), 'escape-error.png')
  await page.screenshot({ path: shot }).catch(() => {})
  console.log(`SCRIPT ERROR: ${e.message}\nScreenshot: ${shot}`)
} finally {
  await browser.close()
  await dev.stop()
}
if (errors.length) fail++
console.log(`\n${pass} passed, ${fail} failed; page errors: ${errors.length ? JSON.stringify(errors) : 'none'}`)
process.exit(fail ? 1 : 0)
