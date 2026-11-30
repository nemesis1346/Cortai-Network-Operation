// Real screenshots for the help articles' figures, with each numbered
// hotspot placed on its element's live position.
//
//   npm run help:shots                     updates public/help/img/*.webp and their entries in help.json
//   npm run help:shots -- --out <dir>      writes PNGs + figures.json to <dir> instead, touches nothing
//
// Covers the five figures re-shot for point 6: sign-in, sign-in-error,
// lock-screen, history-list, incident-record. Takes about 1.5 minutes: the
// lock screen has to wait out the 30 s resend cooldown, and the first
// incident is left open long enough to collect stills and transcript.
// Review the result with `git diff` and in the Help panel (F1) before committing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ROOT, args, launch, signIn, startDev } from './lib.mjs'

const opt = args()
const OUT = opt.out ? resolve(String(opt.out)) : null
const HELP_JSON = resolve(ROOT, 'public/help/help.json')
const MEMO = 'Same white sedan as Tuesday, left after announcement.'
const SCALE = 2 // 2× pixels, as the other help figures

// help.json is written compact and must round-trip byte for byte, so a
// regenerated figure shows in `git diff` as just that figure.
const helpRaw = readFileSync(HELP_JSON, 'utf8')
const help = JSON.parse(helpRaw)
if (!OUT && JSON.stringify(help) !== helpRaw) {
  console.error('public/help/help.json is not in the compact form this script writes; refusing to rewrite it.')
  process.exit(1)
}

const dev = await startDev()
const browser = await launch()
const figures = {}
const pngs = {}
const errors = []

async function fresh() {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: SCALE })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(dev.url)
  return page
}

/** Screenshot `root` (plus `pad` px around it) and place each spot on its target:
 * side 'l' = near the left edge, 'c' = centred; always vertically centred. */
async function capture(page, id, root, alt, caption, spots, pad = 0) {
  await page.mouse.move(1, 1) // no hover state left on whatever was clicked last
  await page.waitForTimeout(150)
  const el = await page.locator(root).first().boundingBox()
  const box = { x: el.x - pad, y: el.y - pad, width: el.width + 2 * pad, height: el.height + 2 * pad }
  const pct = (n) => Math.round(n * 100) / 100
  const placed = []
  for (const [sel, label, sub, side] of spots) {
    const b = await page.locator(sel).first().boundingBox()
    if (!b) throw new Error(`${id}: no element for spot "${label}" (${sel})`)
    const x = side === 'c' ? b.x + b.width / 2 : b.x + 4
    const y = b.y + b.height / 2
    placed.push([pct(((x - box.x) / box.width) * 100), pct(((y - box.y) / box.height) * 100), label, sub, side])
  }
  const png = await page.screenshot({ clip: box })
  // Real pixel size from the PNG header: rounding the CSS box can be off by one.
  pngs[id] = png
  figures[id] = { w: png.readUInt32BE(16), h: png.readUInt32BE(20), alt, caption, spots: placed }
  console.log(`${id}: ${figures[id].w}×${figures[id].h}, ${placed.length} spots`)
}

/** PNG → WebP (quality 0.9) using Chrome's own encoder, so no image tooling is needed. */
async function toWebp(png) {
  const page = await browser.newPage()
  const dataUrl = await page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    c.getContext('2d').drawImage(img, 0, 0)
    return c.toDataURL('image/webp', 0.9)
  }, `data:image/png;base64,${png.toString('base64')}`)
  await page.close()
  if (!dataUrl.startsWith('data:image/webp')) throw new Error('This Chrome cannot encode WebP')
  return Buffer.from(dataUrl.split(',')[1], 'base64')
}

let failed = false
try {
  // 1. sign-in: the code step, right after "Send code".
  let page = await fresh()
  await page.getByPlaceholder('OP-214 or you@example.com').fill('op214@cortai.example')
  await page.locator('.signin .btn.primary').click()
  await page.locator('#signin-code').waitFor()
  await capture(page, 'sign-in', '.signin-card', 'Sign-in card at the code step',
    'No password: your operator ID or email, then a 6-digit code.', [
      ['.signin-sub', 'Where the code went', 'the address you entered', 'l'],
      ['#signin-code', 'Code', '6 digits, valid 10 minutes, single use', 'l'],
      ['.signin-card .btn.primary', 'Verify', 'or press Enter in the code field', 'c'],
      ['.signin-row .btn >> nth=0', 'Resend code', 'available again 30 seconds after the last one', 'c'],
      ['.signin-row .btn >> nth=1', 'Use a different email', 'back to the first step', 'c'],
    ], 28)

  // 2. sign-in-error: a wrong code.
  await page.locator('#signin-code').fill('999999')
  await page.locator('.signin-card .btn.primary').click()
  await page.locator('.signin-err').waitFor()
  await capture(page, 'sign-in-error', '.signin-card', 'Sign-in card after a wrong code', '', [
    // Numbered top to bottom: the error shows under the field.
    ['#signin-code', 'Code field', 're-check the email and enter the code again', 'l'],
    ['.signin-err', 'Form error', 'what went wrong and how many attempts are left', 'l'],
  ], 28)
  await page.close()

  // 3. lock-screen: two lanes open, locked from the palette right after
  // signing in, so it shows the code being sent once the cooldown ends.
  page = await fresh()
  await signIn(page)
  await page.locator('.queue-region .row').first().click()
  await page.locator('.ws-close-btn').waitFor()
  await page.locator('.queue-region .row').first().click()
  await page.waitForTimeout(500)
  await page.keyboard.press('Control+k')
  await page.locator('.palette-input').fill('Lock screen')
  await page.locator('.palette').getByText('Lock screen', { exact: true }).click()
  await page.locator('#lock-code').waitFor()
  await page.waitForFunction(() => /sent to/.test(document.querySelector('.signin-sub')?.textContent ?? ''), null, { timeout: 45000 })
  await capture(page, 'lock-screen', '.signin-card', 'Lock screen with two lanes open', '', [
    ['.signin-sub', 'Signed-in operator', 'and where the fresh code was sent', 'l'],
    ['#lock-code', 'Code', 'Enter unlocks', 'l'],
    ['.signin-card .btn.primary', 'Unlock', 'or press Enter', 'c'],
    ['.signin-row .btn >> nth=1', 'Sign in as another operator', 'only with no lanes open', 'c'],
    ['.lock-away', "While you're away", 'lanes keep counting; alarms waiting in the queue', 'l'],
  ], 28)
  await page.close()

  // 4 + 5. history-list and incident-record: three closed incidents.
  page = await fresh()
  await signIn(page)
  for (let i = 0; i < 3; i++) {
    await page.locator('.queue-region .row').first().click()
    await page.locator('.ws-close-btn').waitFor()
    await page.waitForTimeout(i === 0 ? 9000 : 1500) // the first lives long enough for stills and transcript
    await page.locator('.ws-close-btn').click()
    await page.locator('[aria-labelledby="co-title"] textarea').fill(MEMO)
    await page.getByRole('button', { name: 'Record and close' }).click()
    await page.locator('.modal.record').waitFor()
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)
  }
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.locator('.modal.history').waitFor()
  await capture(page, 'history-list', '.modal.history', 'History list with three closed incidents', '', [
    ['.hist-search', 'Search', 'site name or incident title', 'l'],
    ['.hist-date', 'Filters', 'date, site, priority, operator', 'l'],
    ['.hist-row >> nth=0', 'Record', 'newest first; select to open', 'l'],
    ['.hist-count', 'Count', 'shown of closed this shift', 'l'],
  ])
  // Oldest row = the first close, the one with the most activity.
  await page.locator('.hist-row').last().click()
  await page.locator('.modal.record').waitFor()
  await page.waitForTimeout(300)
  await capture(page, 'incident-record', '.modal.record', 'Incident record, Evidence tab', '', [
    ['#rec-title', 'Record', 'site and incident; sealed at closing, read-only', 'l'],
    ['.modal.record .tabs', 'Tabs', 'evidence, timeline, transcript, notes, operator', 'l'],
    ['.modal.record .modal-foot .btn >> nth=0', 'Copy link', 'copies a link to this record', 'c'],
  ])
  await page.close()

  if (OUT) {
    mkdirSync(OUT, { recursive: true })
    for (const [id, png] of Object.entries(pngs)) writeFileSync(resolve(OUT, `${id}.png`), png)
    writeFileSync(resolve(OUT, 'figures.json'), JSON.stringify(figures, null, 2))
    console.log(`\nWrote ${Object.keys(pngs).length} PNGs and figures.json to ${OUT}`)
  } else {
    for (const [id, fig] of Object.entries(figures)) {
      const entry = help.figures[id]
      if (!entry) throw new Error(`help.json has no figure "${id}"`)
      writeFileSync(resolve(ROOT, 'public/help/img', entry.src), await toWebp(pngs[id]))
      help.figures[id] = { src: entry.src, ...fig } // keeps src and the key order help.json uses
    }
    writeFileSync(HELP_JSON, JSON.stringify(help))
    console.log('\nUpdated public/help/img and help.json. Check `git diff` and the Help panel (F1).')
  }
} catch (e) {
  failed = true
  console.log(`SCRIPT ERROR: ${e.message}`)
} finally {
  await browser.close()
  await dev.stop()
}
console.log(`page errors: ${errors.length ? JSON.stringify(errors) : 'none'}`)
process.exit(failed || errors.length ? 1 : 0)
