// Plays a short online room in two browser windows against `npm run dev` and saves a screenshot of each screen.
// Uses the Playwright and Chromium that come with Claude Code's cloud workspace (no package added).
//
//   npm run dev                                     (in one terminal)
//   node scripts/online-e2e.mjs http://localhost:5173 /tmp/online-shots
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')

const base = process.argv[2] ?? 'http://localhost:5173'
const out = process.argv[3] ?? '/tmp/online-shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true }
const host = await (await browser.newContext(phone)).newPage()
const guest = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
for (const [who, p] of [['host', host], ['guest', guest]]) {
  p.on('pageerror', (e) => console.log(`${who} page error: ${e.message}`))
  p.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_TUNNEL') && console.log(`${who} console: ${m.text()}`))
}
let failures = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures++
}
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png` })

// Host: Online, a name, Create room.
await host.goto(base)
await shot(host, '01-start-pass-and-play')
await host.getByRole('radio', { name: 'Online' }).click()
await host.getByPlaceholder('Your name').fill('Ana')
await shot(host, '02-start-online')
await host.getByRole('button', { name: 'Create room' }).click()
await host.waitForURL(/\/r\/[A-Z2-9]{5}$/)
const link = host.url()
check(true, `room created: ${link}`)
await host.getByText('Ana').waitFor()

const code = link.slice(-5)
check(await host.getByRole('button', { name: 'Share code to start' }).isDisabled(), 'the host can\'t start alone')
check((await host.locator('.invite-code').textContent()) === code, `the lobby shows the room code ${code}`)

// Guest: Online, a name, types the code in lower case, Join.
await guest.goto(base)
await guest.getByRole('radio', { name: 'Online' }).click()
await guest.getByPlaceholder('Your name').fill('Bo')
check(await guest.getByRole('button', { name: 'Join' }).isDisabled(), 'Join waits for a full code')
await guest.getByPlaceholder('Room code').fill(code.toLowerCase())
check((await guest.getByPlaceholder('Room code').inputValue()) === code, 'the code field upper-cases what was typed')
await shot(guest, '03-join-by-code')
await guest.getByRole('button', { name: 'Join' }).click()
await host.getByText('Bo').waitFor()
check(true, 'host sees the guest in the lobby')
check(guest.url().endsWith('/r/' + code), 'the guest is in the same room')

// Online rooms are head to head only: no mode or year to choose.
check((await host.locator('.mode-btn, .year-pick').count()) === 0, 'the lobby has no mode or year pickers')
await shot(host, '04-lobby-host')
await shot(guest, '05-lobby-guest')
check(await guest.getByRole('button', { name: 'Waiting for host' }).isDisabled(), 'only the host can start')
await host.getByRole('button', { name: 'Start', exact: true }).click()

/** Listen through a round by skipping, pick the first song, lock in. */
async function playRound(p, who, round, last) {
  await p.getByRole('button', { name: 'Play', exact: true }).click()
  for (let i = 0; i < 12; i++) {
    const next = p.getByRole('button', { name: 'Next', exact: true })
    if (!(await next.isVisible().catch(() => false))) break
    await next.click()
  }
  await p.locator('.plaster .pick').first().click()
  if (round === 0) await shot(p, `06-pick-${who}`)
  await p.getByRole('button', { name: 'Lock in' }).click()
  // The last player's lock closes the round at once, straight to the answer.
  if (!last) await p.getByRole('button', { name: 'Waiting for Bo' }).waitFor()
}

// Head to head: 8 rounds of two songs.
const ROUNDS = 8
for (let round = 0; round < ROUNDS; round++) {
  await playRound(host, 'host', round, false)
  if (round === 0) await shot(host, '07-locked-host')
  await playRound(guest, 'guest', round, true)
  await host.locator('.board.answer').waitFor()
  await guest.locator('.board.answer').waitFor()
  check(true, `round ${round + 1}: both see the answer`)
  if (round === 0) {
    await host.waitForTimeout(1600)
    await shot(host, '08-answer-host')
    await shot(guest, '09-answer-guest')
  }
  if (round < ROUNDS - 1) await host.getByRole('button', { name: /^Next/ }).click()
}
await host.getByRole('button', { name: 'Finish' }).click()
await host.locator('.end').waitFor()
await shot(host, '10-results-host')

// Refresh mid-lobby after a rematch: the guest gets its seat back.
await host.getByRole('button', { name: 'Play again' }).click()
await guest.getByRole('button', { name: 'Waiting for host' }).waitFor()
await guest.reload()
await guest.getByRole('button', { name: 'Waiting for host' }).waitFor()
check((await host.locator('.lobby-players li').count()) === 2, 'guest is back in the lobby after a refresh, without a second seat')

// A made-up room code, typed, then as an old-style link.
await guest.goto(base)
await guest.getByRole('radio', { name: 'Online' }).click()
await guest.getByPlaceholder('Room code').fill('aaaaa')
await guest.getByRole('button', { name: 'Join' }).click()
await guest.getByText('Room not found').waitFor({ timeout: 15000 })
await shot(guest, '11-not-found')
check(true, 'a typed unknown code shows Room not found')
await guest.goto(base + '/r/AAAAA')
await guest.getByText('Room not found').waitFor({ timeout: 15000 })
check(true, 'an unknown room link shows Room not found')

await browser.close()
console.log(failures ? `${failures} failed` : 'all passed')
process.exit(failures ? 1 : 0)
