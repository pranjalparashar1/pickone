// Plays one short online game against a running rooms Worker, with two made-up players, to check the real
// Durable Object end to end (sockets, storage, alarms aside). No packages needed (Node 22's WebSocket).
//
//   npm run dev                                   (in one terminal)
//   node scripts/room-smoke.mjs http://localhost:5173
//
// Against a deployed Worker, pass its address and an allowed site as the origin:
//   node scripts/room-smoke.mjs https://pickone.pranjalparashar1.workers.dev https://pickonesong.pages.dev
const base = process.argv[2] ?? 'http://localhost:5173'
const origin = process.argv[3] ?? base
const wsBase = base.replace(/^http/, 'ws')

let failures = 0
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures++
}

/** A socket that queues what it receives, so the script can wait for a message type. */
function player(code) {
  const ws = new WebSocket(`${wsBase}/api/room/${code}`, { headers: { Origin: origin } })
  const inbox = []
  const waiters = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    inbox.push(m)
    for (const w of [...waiters]) if (w.type === m.type) (waiters.splice(waiters.indexOf(w), 1), w.resolve(m))
  })
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', reject)
  })
  return {
    ws,
    opened,
    send: (m) => ws.send(JSON.stringify(m)),
    /** The next message of this type (or one already received and not yet taken). */
    next(type, ms = 5000) {
      const i = inbox.findIndex((m) => m.type === type)
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0])
      return new Promise((resolve, reject) => {
        const w = { type, resolve }
        waiters.push(w)
        setTimeout(() => reject(new Error(`no ${type} within ${ms} ms`)), ms)
      })
    },
    clear: () => inbox.splice(0),
  }
}

const refused = await fetch(`${base}/api/rooms`, { method: 'POST', headers: { Origin: 'https://example.com' } })
check(refused.status === 403, `a foreign site can't create rooms (${refused.status})`)
const ghost = player('AAAAA')
check(await ghost.opened.then(() => false, () => true), 'an unknown room code is refused')

const res = await fetch(`${base}/api/rooms`, { method: 'POST', headers: { Origin: origin } })
const { code } = await res.json()
check(res.status === 201 && /^[A-Z2-9]{5}$/.test(code), `created room ${code}`)

const ana = player(code)
const bo = player(code)
await Promise.all([ana.opened, bo.opened])
ana.send({ type: 'JOIN', clientId: 'smoke-ana-0001', name: 'Ana', cat: 1 })
const welcome = await ana.next('WELCOME')
bo.send({ type: 'JOIN', clientId: 'smoke-bo-00001', name: 'Bo', cat: 2 })
const boWelcome = await bo.next('WELCOME')
const lobby = await bo.next('ROOM_STATE')
check(lobby.players?.length >= 1 && lobby.hostId === welcome.playerId, 'both joined, Ana hosts')

// Head to head keeps it short: 8 rounds of 2 songs.
ana.send({ type: 'CONFIG', mode: 'h2h' })
ana.send({ type: 'START' })
const start = await bo.next('ROUND_START')
check(start.songs.length === 2 && !JSON.stringify(start).includes('views'), 'round 1 dealt, no views')

ana.send({ type: 'PICK', roundIndex: 0, songId: start.songs[0].id })
const locked = await bo.next('PLAYER_LOCKED')
check(locked.playerId === welcome.playerId && locked.lockedCount === 1, 'Bo sees Ana lock in')
bo.send({ type: 'PICK', roundIndex: 0, songId: start.songs[1].id })
const reveal = await ana.next('ROUND_REVEAL')
check(reveal.winners.length === 1 && reveal.ranking[0].views > 0, 'round closes early with the answer')

// Bo refreshes: a new socket with the saved token takes the seat and score back.
const boScore = reveal.scores[boWelcome.playerId]
bo.ws.close()
await new Promise((r) => setTimeout(r, 300))
const bo2 = player(code)
await bo2.opened
bo2.send({ type: 'JOIN', clientId: 'smoke-bo-00001', reconnectToken: boWelcome.reconnectToken, name: 'Bo', cat: 2 })
await bo2.next('WELCOME')
const back = await bo2.next('ROOM_STATE')
check(back.phase === 'reveal' && back.players.find((p) => p.id === boWelcome.playerId)?.score === boScore, 'Bo reconnects with his seat and score')

ana.send({ type: 'NEXT' })
const r2 = await bo2.next('ROUND_START')
check(r2.roundIndex === 1, 'host taps Next: round 2 starts')

for (const p of [ana, bo2]) p.ws.close()
console.log(failures ? `${failures} check(s) failed` : 'all checks passed')
process.exit(failures ? 1 : 0)
