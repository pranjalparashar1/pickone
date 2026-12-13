// Screenshots of one round (reveal, pick, answer) on desktop and phone.
//   node scripts/shots.mjs <url> <outdir> [--stub]
// --stub swaps the YouTube player and thumbnails for stand-ins (offline checks).
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { mkdirSync } from 'node:fs'

const [url, out, flag] = process.argv.slice(2)
const stub = flag === '--stub'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})

const STUB_YT = () => {
  window.YT = {
    Player: function (el, opts) {
      const box = document.createElement('div')
      box.style.cssText = 'width:100%;height:100%;display:grid;place-items:center;background:#000;color:#fff;font:12px sans-serif'
      box.textContent = 'YouTube player (stand-in)'
      el.replaceWith(box)
      const fire = (d, ms) => setTimeout(() => opts.events.onStateChange?.({ data: d }), ms)
      setTimeout(() => opts.events.onReady?.(), 30)
      let played = false
      return {
        loadVideoById: () => ((played = true), fire(3, 100), fire(1, 400)),
        cueVideoById: () => fire(5, 100),
        // Like a browser refusing playVideo() on a cued player that never played.
        playVideo: () => played && fire(1, 50),
        pauseVideo: () => fire(2, 10),
        seekTo: () => {},
        setVolume: () => {},
        stopVideo: () => {},
      }
    },
  }
}

async function run(name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  if (stub) {
    await page.addInitScript(STUB_YT)
    await page.route('**/iframe_api', (r) => r.fulfill({ body: '' }))
    await page.route(/ytimg|wikimedia/, (r) => {
      const h = [...r.request().url()].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 0)
      r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="hsl(${h},45%,40%)"/></svg>` })
    })
  }
  // A name left over from an earlier game, as on the person's own device.
  await page.addInitScript(() => localStorage.getItem('save-one-hindi:names:v1') || localStorage.setItem('save-one-hindi:names:v1', '["pranjal"]'))
  await page.goto(url)
  if (process.env.SOLO) while ((await page.locator('.stepper output').textContent()) !== '1') await page.getByRole('button', { name: 'Fewer players' }).click()
  else while ((await page.locator('.stepper output').textContent()) !== '3') await page.getByRole('button', { name: 'More players' }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/${name}-0-setup.png`, fullPage: true })
  if (await page.locator('.cat-btn').count()) {
    await page.locator('.cat-btn').nth(1).click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${out}/${name}-0a-cats.png`, fullPage: true })
    await page.locator('.cat-choice').nth(3).click()
  }
  await page.click('button[type=submit]')
  await page.waitForTimeout(1200)
  await page.screenshot({ path: `${out}/${name}-0b-countdown.png` })
  await page.waitForTimeout(2800)
  for (let i = 0; i < 5; i++) {
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await page.waitForTimeout(i === 4 ? 2500 : 700)
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: `${out}/${name}-1-reveal.png` })
  while (!(await page.getByRole('button', { name: 'Start picking' }).count())) {
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await page.waitForTimeout(300)
  }
  await page.getByRole('button', { name: 'Start picking' }).click()
  await page.waitForTimeout(500)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: `${out}/${name}-2-turn.png` })
  const me = page.getByRole('button', { name: /^I'm / })
  if (await me.count()) await me.click()
  await page.waitForTimeout(400)
  const pick = page.locator('.plaster .pick')
  await ((await pick.count()) ? pick.nth(2) : page.locator('.slot .face').nth(2)).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/${name}-2b-pick.png` })
  // every player locks in a pick
  const lock = page.locator('.actions .btn.lock, .actions button:has-text("Lock in")').first()
  for (let n = 0; n < 8 && (await lock.count()); n++) {
    if (n) await ((await pick.count()) ? pick.nth(n) : page.locator('.slot .face').nth(n)).click()
    await lock.click()
    await page.waitForTimeout(200)
    const me2 = page.getByRole('button', { name: /^I'm / })
    if (await me2.count()) await me2.click()
    await page.waitForTimeout(300)
  }
  // v1.5 plays the winner by itself; older builds need a tap.
  await page.waitForTimeout(800)
  if (!(await page.locator('.slot.live-playing, .slot.live-loading').count())) await page.locator('.slot .art').first().click()
  await page.waitForTimeout(1800)
  await page.mouse.move(0, 0)
  await page.screenshot({ path: `${out}/${name}-3-answer.png` })
  await ctx.close()
}

await run('desktop', { width: 1440, height: 900 })
await run('phone', { width: 390, height: 844 })
await browser.close()
