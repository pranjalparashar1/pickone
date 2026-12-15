import { describe, expect, it } from 'vitest'
import { makeCatalog, type Song } from '../src/game'
import classic from '../data/songs.json'
import cult from '../data/cult/songs.json'
import {
  ANSWER_MS,
  type ClientMsg,
  H2H_PICK_MS,
  HOST_GRACE_MS,
  PICK_MS,
  EMPTY_MS,
  LONELY_MS,
  ROOM_TTL_MS,
  type RoomState,
  type ServerMsg,
  type Result,
  alarm,
  cleanName,
  createRoom,
  disconnect,
  isRoomCode,
  join,
  message,
  newRoomCode,
  nextAlarm,
  parse,
} from './core'

const catalog = makeCatalog(classic as Song[], cult as Song[])
const lastYear = catalog.years('classic').at(-1)!

/** A small test harness: a room, a clock, and every message each player has been sent. */
function room() {
  let now = 1_000_000
  let s: RoomState = createRoom('K7M2P', now)
  const inbox: Record<string, ServerMsg[]> = {}
  const ids: Record<string, string> = {}
  const tokens: Record<string, string> = {}
  const deliver = (r: Result) => {
    s = r.state
    for (const o of r.out) for (const p of s.seats) if (o.to === '*' || o.to === p.id) (inbox[p.id] ??= []).push(o.msg)
    return r
  }
  const api = {
    get state() {
      return s
    },
    now: () => now,
    tick: (ms: number) => (now += ms),
    join(name: string, opts: { token?: string } = {}) {
      const r = join(s, { type: 'JOIN', clientId: `client-${name}`, reconnectToken: opts.token ?? tokens[name], name, cat: 1 }, now, catalog)
      if ('error' in r) return r.error
      ids[name] = r.playerId
      deliver(r)
      const w = inbox[r.playerId].find((m) => m.type === 'WELCOME')
      if (w && w.type === 'WELCOME') tokens[name] = w.reconnectToken
      return r.playerId
    },
    send(name: string, m: ClientMsg) {
      return deliver(message(s, ids[name], m, now, catalog))
    },
    drop(name: string) {
      return deliver(disconnect(s, ids[name], now, catalog))
    },
    fire() {
      const r = alarm(s, now, catalog)
      deliver(r)
      return r
    },
    id: (name: string) => ids[name],
    token: (name: string) => tokens[name],
    last(name: string, type: ServerMsg['type']) {
      return (inbox[ids[name]] ?? []).filter((m) => m.type === type).at(-1)
    },
    songs: () => s.game!.rounds[s.game!.round].songs,
    top: () => catalog.byId(s.game!.rounds[s.game!.round].songs[0])!,
  }
  return api
}

/** A room with Ana (host), Bo and Cy, playing classic from `year`. */
function playing(year = lastYear - 1) {
  const r = room()
  r.join('Ana')
  r.join('Bo')
  r.join('Cy')
  r.send('Ana', { type: 'CONFIG', mode: 'classic', startYear: year })
  r.send('Ana', { type: 'START' })
  return r
}

describe('room codes and names', () => {
  it('makes 5-character codes from the unambiguous alphabet', () => {
    for (let i = 0; i < 50; i++) expect(isRoomCode(newRoomCode())).toBe(true)
    expect(isRoomCode('K7M2O')).toBe(false)
    expect(isRoomCode('K7M2')).toBe(false)
  })

  it('cleans names', () => {
    expect(cleanName('  Ana \u200b\u0007 ')).toBe('Ana')
    expect(cleanName('a'.repeat(40))).toHaveLength(16)
    expect(cleanName(42)).toBe('')
  })

  it('parses only small JSON objects with a type', () => {
    expect(parse('{"type":"START"}')).toEqual({ type: 'START' })
    expect(parse('nope')).toBeNull()
    expect(parse('[1]')).toBeNull()
    expect(parse(`{"type":"JOIN","name":"${'x'.repeat(2000)}"}`)).toBeNull()
  })
})

describe('lobby', () => {
  it('makes the first player host and sends everyone the seats', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    expect(r.state.hostId).toBe(r.id('Ana'))
    const snap = r.last('Ana', 'ROOM_STATE')
    expect(snap).toMatchObject({ phase: 'lobby', players: [{ name: 'Ana' }, { name: 'Bo' }] })
    // Tokens and device ids never reach other players.
    expect(JSON.stringify(snap)).not.toContain(r.token('Bo'))
    expect(JSON.stringify(snap)).not.toContain('client-Bo')
  })

  it('caps rooms at 8 players and refuses bad names', () => {
    const r = room()
    for (let i = 0; i < 8; i++) expect(r.join(`P${i}`)).not.toMatch(/^(full|bad)/)
    expect(r.join('P8')).toBe('full')
    expect(room().join('   ')).toBe('bad-name')
  })

  it('lets only the host configure and start', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.send('Bo', { type: 'START' })
    expect(r.last('Bo', 'ERROR')).toEqual({ type: 'ERROR', code: 'not-host' })
    expect(r.state.phase).toBe('lobby')
    r.send('Ana', { type: 'CONFIG', mode: 'cult', startYear: 1500 })
    expect(r.state).toMatchObject({ mode: 'cult', startYear: catalog.years('cult')[0] })
  })

  it('lets the host kick a player in the lobby', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    const res = r.send('Ana', { type: 'KICK', playerId: r.id('Bo') })
    expect(res.close).toEqual([r.id('Bo')])
    expect(r.state.seats.map((p) => p.name)).toEqual(['Ana'])
  })

  it('refuses newcomers once the game has started', () => {
    const r = playing()
    expect(r.join('Dee')).toBe('in-progress')
  })
})

describe('rounds', () => {
  it('starts a round with a deadline and no views', () => {
    const r = playing()
    const start = r.last('Bo', 'ROUND_START')!
    expect(start).toMatchObject({ roundIndex: 0, year: lastYear - 1, deadlineMs: r.now() + PICK_MS })
    expect(start.type === 'ROUND_START' && start.songs).toHaveLength(10)
    expect(JSON.stringify(start)).not.toMatch(/views/)
    expect(JSON.stringify(r.last('Bo', 'ROOM_STATE'))).not.toMatch(/views/)
  })

  it('closes early the moment every player has locked in, and scores by song id', () => {
    const r = playing()
    const [top, other] = [r.songs()[0], r.songs()[1]]
    r.send('Ana', { type: 'PICK', roundIndex: 0, songId: top })
    expect(r.last('Cy', 'PLAYER_LOCKED')).toEqual({ type: 'PLAYER_LOCKED', playerId: r.id('Ana'), lockedCount: 1, totalConnected: 3 })
    // Lock-ins never say which song.
    expect(JSON.stringify(r.last('Cy', 'PLAYER_LOCKED'))).not.toContain(top)
    r.send('Bo', { type: 'PICK', roundIndex: 0, songId: other })
    expect(r.state.phase).toBe('playing')
    r.send('Cy', { type: 'PICK', roundIndex: 0, songId: top })
    expect(r.state.phase).toBe('reveal')
    const rev = r.last('Bo', 'ROUND_REVEAL')!
    expect(rev).toMatchObject({ winners: [top], scores: { [r.id('Ana')]: 1, [r.id('Bo')]: 0, [r.id('Cy')]: 1 }, nextAtMs: r.now() + ANSWER_MS })
    expect(rev.type === 'ROUND_REVEAL' && rev.ranking[0]).toEqual({ id: top, views: r.top().views })
  })

  it('closes at the deadline, and nobody who missed it scores', () => {
    const r = playing()
    r.send('Ana', { type: 'PICK', roundIndex: 0, songId: r.songs()[0] })
    r.tick(PICK_MS - 1)
    r.fire()
    expect(r.state.phase).toBe('playing')
    r.tick(1)
    expect(nextAlarm(r.state)).toBe(r.now())
    r.fire()
    expect(r.state.phase).toBe('reveal')
    expect(r.state.game!.results[0].picks).toEqual([0, -1, -1])
  })

  it('rejects late picks, second picks, wrong rounds and songs not in the round', () => {
    const r = playing()
    r.send('Ana', { type: 'PICK', roundIndex: 0, songId: r.songs()[3] })
    r.send('Ana', { type: 'PICK', roundIndex: 0, songId: r.songs()[0] })
    expect(r.last('Ana', 'ERROR')).toEqual({ type: 'ERROR', code: 'bad-pick' })
    expect(r.state.game!.picksById![r.id('Ana')]).toBe(3)
    r.send('Bo', { type: 'PICK', roundIndex: 1, songId: r.songs()[0] })
    expect(r.last('Bo', 'ERROR')).toEqual({ type: 'ERROR', code: 'late' })
    r.send('Bo', { type: 'PICK', roundIndex: 0, songId: 'not-a-song' })
    expect(r.last('Bo', 'ERROR')).toEqual({ type: 'ERROR', code: 'bad-pick' })
    r.tick(PICK_MS)
    r.send('Bo', { type: 'PICK', roundIndex: 0, songId: r.songs()[0] })
    expect(r.last('Bo', 'ERROR')).toEqual({ type: 'ERROR', code: 'late' })
  })

  it('moves on after the answer hold, or sooner when the host taps Next', () => {
    const r = playing(lastYear - 2)
    r.tick(PICK_MS)
    r.fire()
    r.tick(ANSWER_MS)
    r.fire()
    expect(r.state).toMatchObject({ phase: 'playing', game: { round: 1 } })
    r.tick(PICK_MS)
    r.fire()
    r.send('Bo', { type: 'NEXT' })
    expect(r.state.phase).toBe('reveal')
    r.send('Ana', { type: 'NEXT' })
    expect(r.state).toMatchObject({ phase: 'playing', game: { round: 2 } })
  })

  it('ends after the last round and can go back to the lobby for a rematch', () => {
    const r = playing(lastYear)
    for (const p of ['Ana', 'Bo', 'Cy']) r.send(p, { type: 'PICK', roundIndex: 0, songId: r.songs()[0] })
    expect(r.state).toMatchObject({ phase: 'ended', deadlineMs: null })
    expect(r.last('Bo', 'GAME_OVER')).toEqual({ type: 'GAME_OVER', finalScores: { [r.id('Ana')]: 1, [r.id('Bo')]: 1, [r.id('Cy')]: 1 } })
    expect(r.last('Bo', 'ROUND_REVEAL')).toMatchObject({ nextAtMs: null })
    r.send('Ana', { type: 'REMATCH' })
    expect(r.state).toMatchObject({ phase: 'lobby', game: null })
  })

  it('gives head to head rounds 45 seconds and two songs', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.send('Ana', { type: 'CONFIG', mode: 'h2h' })
    r.send('Ana', { type: 'START' })
    const start = r.last('Bo', 'ROUND_START')!
    expect(start).toMatchObject({ deadlineMs: r.now() + H2H_PICK_MS })
    expect(start.type === 'ROUND_START' && start.songs).toHaveLength(2)
    expect(r.state.game!.rounds).toHaveLength(8)
  })
})

describe('disconnects and reconnects', () => {
  it('lets a player take their seat and score back mid-round, with their pick', () => {
    const r = playing(lastYear - 2)
    for (const p of ['Ana', 'Bo', 'Cy']) r.send(p, { type: 'PICK', roundIndex: 0, songId: r.songs()[0] })
    r.send('Ana', { type: 'NEXT' })
    r.send('Bo', { type: 'PICK', roundIndex: 1, songId: r.songs()[2] })
    r.drop('Bo')
    expect(r.state.seats.find((p) => p.name === 'Bo')).toMatchObject({ connected: false })
    // Someone else can't take the seat without the token.
    expect(r.join('Bo', { token: 'wrong' })).toBe('bad-token')
    expect(r.join('Bo')).toBe(r.id('Bo'))
    const snap = r.last('Bo', 'ROOM_STATE')!
    expect(snap).toMatchObject({ phase: 'playing', roundIndex: 1, myPick: r.songs()[2] })
    expect(snap.type === 'ROOM_STATE' && snap.players.find((p) => p.id === r.id('Bo'))).toMatchObject({ score: 1, connected: true, locked: true })
  })

  it('never waits for away players', () => {
    const r = playing()
    r.drop('Cy')
    r.send('Ana', { type: 'PICK', roundIndex: 0, songId: r.songs()[0] })
    r.send('Bo', { type: 'PICK', roundIndex: 0, songId: r.songs()[0] })
    expect(r.state.phase).toBe('reveal')
    // And the last connected player leaving can close the round too.
    const r2 = playing()
    r2.send('Ana', { type: 'PICK', roundIndex: 0, songId: r2.songs()[0] })
    r2.send('Bo', { type: 'PICK', roundIndex: 0, songId: r2.songs()[0] })
    r2.drop('Cy')
    expect(r2.state.phase).toBe('reveal')
  })

  it('hands the room to the next connected player after the host is away 30 seconds', () => {
    const r = playing()
    r.drop('Ana')
    r.tick(HOST_GRACE_MS - 1)
    r.fire()
    expect(r.state.hostId).toBe(r.id('Ana'))
    r.tick(1)
    r.fire()
    expect(r.state.hostId).toBe(r.id('Bo'))
    expect(r.last('Bo', 'ROOM_STATE')).toMatchObject({ hostId: r.id('Bo') })
  })

  it('keeps the host seat if the host comes back in time', () => {
    const r = playing()
    r.drop('Ana')
    r.tick(10_000)
    r.join('Ana')
    r.tick(HOST_GRACE_MS)
    r.fire()
    expect(r.state.hostId).toBe(r.id('Ana'))
  })

  it('drops non-host players who leave the lobby', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.drop('Bo')
    expect(r.state.seats.map((p) => p.name)).toEqual(['Ana'])
  })
})

describe('expiry', () => {
  it('expires 30 minutes after the last activity', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.tick(ROOM_TTL_MS - 1)
    expect(r.fire().expired).toBe(false)
    r.tick(1)
    expect(nextAlarm(r.state)).toBe(r.now())
    expect(r.fire().expired).toBe(true)
  })

  it('expires 5 minutes after it was made if nobody else joins', () => {
    const r = room()
    r.join('Ana')
    r.tick(LONELY_MS - 1)
    expect(r.fire().expired).toBe(false)
    r.tick(1)
    expect(nextAlarm(r.state)).toBe(r.now())
    expect(r.fire().expired).toBe(true)
  })

  it('keeps a lobby someone joined, even if they refresh after 5 minutes', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.tick(LONELY_MS + 1000)
    r.drop('Bo')
    expect(r.fire().expired).toBe(false)
    expect(typeof r.join('Bo')).toBe('string')
  })

  it('expires a minute after everyone has left, but a quick refresh keeps it', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.send('Ana', { type: 'START' })
    r.drop('Ana')
    r.drop('Bo')
    r.tick(EMPTY_MS - 1)
    expect(r.fire().expired).toBe(false)
    expect(r.join('Ana')).toBe(r.id('Ana'))
    r.drop('Ana')
    r.tick(EMPTY_MS)
    expect(r.fire().expired).toBe(true)
  })

  it('needs a second player before the host can start', () => {
    const r = room()
    r.join('Ana')
    r.send('Ana', { type: 'START' })
    expect(r.state.phase).toBe('lobby')
    expect(r.last('Ana', 'ERROR')).toEqual({ type: 'ERROR', code: 'need-players' })
    r.join('Bo')
    r.send('Ana', { type: 'START' })
    expect(r.state.phase).toBe('playing')
  })

  it('LEAVE gives up the seat and hands the host over at once', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    const res = r.send('Ana', { type: 'LEAVE' })
    expect(res.close).toEqual([r.id('Ana')])
    expect(r.state.seats.map((p) => p.name)).toEqual(['Bo'])
    expect(r.state.hostId).toBe(r.id('Bo'))
  })
})

describe('player leaves mid-game (pause / resume / end)', () => {
  it('freezes a 2-player game when one leaves, and resumes where it stopped if they rejoin', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.send('Ana', { type: 'CONFIG', mode: 'h2h' })
    r.send('Ana', { type: 'START' })
    r.tick(10_000)
    r.drop('Bo')
    expect(r.state.phase).toBe('playing')
    expect(r.state.deadlineMs).toBeNull()
    expect(r.state.paused).toEqual({ leftName: 'Bo', remainingMs: H2H_PICK_MS - 10_000 })
    // Picks and alarms do nothing while paused.
    r.send('Ana', { type: 'PICK', roundIndex: 0, songId: r.songs()[0] })
    expect(r.last('Ana', 'ERROR')).toEqual({ type: 'ERROR', code: 'paused' })
    r.tick(H2H_PICK_MS)
    r.fire()
    expect(r.state.phase).toBe('playing')
    // Bo rejoins: unpauses and restores remaining time.
    expect(r.join('Bo')).toBe(r.id('Bo'))
    expect(r.state.paused).toBeUndefined()
    expect(r.state.deadlineMs).toBe(r.now() + H2H_PICK_MS - 10_000)
  })

  it('lets the remaining player end a paused game immediately', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.send('Ana', { type: 'CONFIG', mode: 'h2h' })
    r.send('Ana', { type: 'START' })
    // Host disconnects; guest is the one remaining and can end the game.
    r.drop('Ana')
    expect(r.state.paused?.leftName).toBe('Ana')
    r.send('Bo', { type: 'END_GAME' })
    expect(r.state.phase).toBe('ended')
    expect(r.state.paused).toBeUndefined()
    expect(r.state.deadlineMs).toBeNull()
    expect(r.last('Bo', 'GAME_OVER')).toBeDefined()
    const snap = r.last('Bo', 'ROOM_STATE')!
    expect(snap.type === 'ROOM_STATE' && snap.reveal).toBeUndefined()
  })
})

describe('room chat', () => {
  it('broadcasts sanitized chat messages during play and after the game ends', () => {
    const r = room()
    r.join('Ana')
    r.join('Bo')
    r.send('Ana', { type: 'CONFIG', mode: 'h2h' })
    r.send('Ana', { type: 'START' })
    r.send('Ana', { type: 'CHAT', text: '  hello\nworld  ' })
    const sent = r.last('Bo', 'CHAT')
    expect(sent?.type).toBe('CHAT')
    if (sent?.type === 'CHAT') {
      expect(sent.msg).toMatchObject({ name: 'Ana', text: 'hello world' })
    }
    // Blank messages are ignored.
    r.send('Bo', { type: 'CHAT', text: '   ' })
    expect(r.state.chat).toHaveLength(1)
    // Post-game chat still works after END_GAME.
    r.send('Ana', { type: 'END_GAME' })
    expect(r.state.phase).toBe('ended')
    r.send('Bo', { type: 'CHAT', text: 'gg!' })
    expect(r.state.chat).toHaveLength(2)
    expect(r.state.chat![1].text).toBe('gg!')
    // Reconnecting player receives chat history in ROOM_STATE.
    r.drop('Ana')
    r.join('Ana')
    const snap = r.last('Ana', 'ROOM_STATE')
    expect(snap?.type === 'ROOM_STATE' && snap.chat?.map((c) => c.text)).toEqual(['hello world', 'gg!'])
  })
})
