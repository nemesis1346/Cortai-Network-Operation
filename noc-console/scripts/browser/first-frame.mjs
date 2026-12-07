// Lane open → first picture and → first live frame, against a running go2rtc
// (video/README.md). Yassine's point 4.
//
//   VITE_GO2RTC_URL=http://localhost:1984 npm run measure:first-frame
//   … -- --runs 12                 more runs (default 8)
//   … -- --wall-first              open the camera wall first, so the lane's still is already loaded
//
// Each run is a fresh browser (nothing cached): sign in, open the top queue
// alert as a lane and time, from the click, the first picture of any kind
// in the lane's video (the still, or the video if it comes first) and the
// first decoded video frame. Timed in the page, at screen refresh rate.
import { args, launch, signIn, startDev } from './lib.mjs'

const opt = args()
const RUNS = Number(opt.runs ?? 8)
if (!process.env.VITE_GO2RTC_URL) {
  console.error('Set VITE_GO2RTC_URL to a running go2rtc, e.g. VITE_GO2RTC_URL=http://localhost:1984 (video/README.md).')
  process.exit(1)
}

const dev = await startDev()
const browser = await launch()
const rows = []
let failed = false
try {
  for (let r = 0; r < RUNS; r++) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
    const page = await ctx.newPage()
    await page.goto(dev.url)
    await signIn(page, 'op@example.com')
    if (opt['wall-first']) {
      await page.keyboard.press('w')
      await page.waitForTimeout(3000)
      await page.keyboard.press('Escape')
    }
    await page.waitForTimeout(500)
    await page.evaluate(() => {
      const ff = (window.__ff = { t0: null, picture: null, video: null })
      document.addEventListener('click', (e) => {
        if (ff.t0 === null && e.target.closest('.queue-region .row')) ff.t0 = performance.now()
      }, true)
      const tick = () => {
        const box = document.querySelector('.ws-video')
        if (box && ff.t0 !== null) {
          const img = box.querySelector('img.video-slot-poster')
          const v = box.querySelector('video')
          if (ff.picture === null && img?.complete && img.naturalWidth) ff.picture = performance.now()
          if (ff.video === null && v?.videoWidth && v.readyState >= 2) {
            ff.video = performance.now()
            if (ff.picture === null) ff.picture = ff.video
          }
        }
        if (ff.video === null) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const row = page.locator('.queue-region .row').first()
    const cam = ((await row.textContent()).match(/Cam \d+/) ?? ['?'])[0]
    await row.click()
    await page.waitForFunction(() => window.__ff.video !== null, null, { timeout: 20000 }).catch(() => {})
    const ff = await page.evaluate(() => window.__ff)
    const ms = (t) => (t === null ? null : Math.round(t - ff.t0))
    rows.push({ picture: ms(ff.picture), video: ms(ff.video) })
    console.log(`run ${r + 1}: ${cam}  first picture ${ms(ff.picture) ?? '-'} ms, first live frame ${ms(ff.video) ?? 'none in 20 s'}`)
    await ctx.close()
  }
} catch (e) {
  failed = true
  console.log(`SCRIPT ERROR: ${e.message}`)
} finally {
  await browser.close()
  await dev.stop()
}
const stat = (k) => {
  const v = rows.map((x) => x[k]).filter((x) => x !== null).sort((a, b) => a - b)
  return v.length ? `median ${v[Math.floor(v.length / 2)]} ms, min ${v[0]}, max ${v.at(-1)} (${v.length}/${rows.length} runs)` : 'none'
}
console.log(`\nfirst picture:    ${stat('picture')}\nfirst live frame: ${stat('video')}`)
process.exit(failed || rows.some((x) => x.video === null) ? 1 : 0)
