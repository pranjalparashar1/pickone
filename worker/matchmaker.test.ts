import { describe, expect, it } from 'vitest'
import { makeCatalog, type Song } from '../src/game'
import classic from '../data/songs.json'
import cult from '../data/cult/songs.json'
import { createMatchRoom, join } from './core'
import { dequeue, enqueue, normalizeEntry, type QueueEntry } from './matchmaker-core'

const catalog = makeCatalog(classic as Song[], cult as Song[])

const entry = (id: string, clientId: string, name: string, joinedAt: number, cat = 0, mode: QueueEntry['mode'] = 'h2h'): QueueEntry => ({
  id,
  clientId,
  name,
  cat,
  mode,
  startYear: 1981,
  joinedAt,
})

describe('matchmaker queue', () => {
  it('queues the first player and pairs immediately when a second distinct player joins', () => {
    const a = entry('s1', 'client-aaaaaaaa', 'Ana', 1000, 1)
    const b = entry('s2', 'client-bbbbbbbb', 'Bo', 2000, 2)
    const r1 = enqueue([], a)
    expect(r1.pair).toBeNull()
    expect(r1.queue).toEqual([a])

    const r2 = enqueue(r1.queue, b)
    expect(r2.pair).toEqual([a, b])
    expect(r2.queue).toEqual([])
  })

  it('never matches a player against themselves (same clientId replaces old socket)', () => {
    const a1 = entry('s1', 'client-aaaaaaaa', 'Ana', 1000)
    const a2 = entry('s2', 'client-aaaaaaaa', 'Ana', 2000)
    const r1 = enqueue([], a1)
    const r2 = enqueue(r1.queue, a2)
    expect(r2.pair).toBeNull()
    expect(r2.replacedId).toBe('s1')
    expect(r2.queue).toEqual([a2])
  })

  it('pairs FIFO across multiple waiters and removes cancelled players cleanly', () => {
    const a = entry('s1', 'client-aaaaaaaa', 'Ana', 1000)
    const b = entry('s2', 'client-bbbbbbbb', 'Bo', 2000)
    const c = entry('s3', 'client-cccccccc', 'Cy', 3000)
    let q = [b, a]
    q = dequeue(q, 's1')
    const r = enqueue(q, c)
    expect(r.pair).toEqual([b, c])
    expect(r.queue).toEqual([])
  })

  it('normalizes names and rejects malformed clientIds', () => {
    expect(normalizeEntry('s1', { clientId: 'short', name: 'Ana', cat: 0 }, 1000)).toBeNull()
    expect(normalizeEntry('s1', { clientId: 'client-12345678', name: '   ', cat: 999 }, 1000)).toEqual({
      id: 's1',
      clientId: 'client-12345678',
      name: '',
      cat: 0,
      mode: 'h2h',
      startYear: 1981,
      joinedAt: 1000,
    })
  })

  it('pairs only players in the same mode (classic, cult, h2h)', () => {
    const a = entry('s1', 'client-aaaaaaaa', 'Ana', 1000, 0, 'classic')
    const b = entry('s2', 'client-bbbbbbbb', 'Bo', 2000, 1, 'h2h')
    const c = entry('s3', 'client-cccccccc', 'Cy', 3000, 2, 'classic')
    const r1 = enqueue([], a)
    const r2 = enqueue(r1.queue, b)
    expect(r2.pair).toBeNull()
    expect(r2.queue).toHaveLength(2)
    const r3 = enqueue(r2.queue, c)
    expect(r3.pair).toEqual([a, c])
    expect(r3.queue).toEqual([b])
  })

  it('createMatchRoom starts directly in H2H Round 1 with distinct cats and valid reconnect tokens', () => {
    const { state, tokens } = createMatchRoom(
      'K7M2P',
      [
        { clientId: 'client-aaaaaaaa', name: 'Ana', cat: 2 },
        { clientId: 'client-bbbbbbbb', name: 'Bo', cat: 2 },
      ],
      10_000,
      catalog,
      42,
    )
    expect(state.phase).toBe('playing')
    expect(state.mode).toBe('h2h')
    expect(state.seats).toHaveLength(2)
    expect(state.seats[0].cat).toBe(2)
    expect(state.seats[1].cat).toBe(3)
    expect(state.game?.rounds).toHaveLength(8)

    const j1 = join(state, { type: 'JOIN', clientId: 'client-aaaaaaaa', reconnectToken: tokens['client-aaaaaaaa'], name: 'Ana', cat: 2 }, 10_500, catalog)
    expect('error' in j1).toBe(false)
    if (!('error' in j1)) {
      const j2 = join(j1.state, { type: 'JOIN', clientId: 'client-bbbbbbbb', reconnectToken: tokens['client-bbbbbbbb'], name: 'Bo', cat: 2 }, 10_800, catalog)
      expect('error' in j2).toBe(false)
      if (!('error' in j2)) {
        expect(j2.state.seats.every((s) => s.connected)).toBe(true)
        expect(j2.state.phase).toBe('playing')
      }
    }
  })
})
