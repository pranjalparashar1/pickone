import { describe, expect, it } from 'vitest'
import { catalog as realCatalog } from '../data'
import {
  type Action,
  type Catalog,
  type GameState,
  type GameStateV1,
  type Song,
  deal,
  endStats,
  H2H_MAX_RATIO,
  H2H_ROUNDS,
  makeCatalog,
  migrateV1,
  pickPair,
  planYears,
  reduce,
  roundSongs,
  scores,
  seededRandom,
  shuffled,
  songId,
  winnersOf,
} from '.'

// --- a small made-up catalog --------------------------------------------

const song = (year: number, title: string, views: number): Song => ({
  year,
  title,
  film: null,
  isFilm: false,
  singers: [],
  videoId: `v-${year}-${title}`,
  views,
  viewsAsOf: '2026-12-14',
  clipStart: 60,
})
// Two years of three songs: 1995's top song is B, 1996's is F.
const tiny = makeCatalog(
  [song(1995, 'A', 10), song(1995, 'B', 100), song(1995, 'C', 50), song(1996, 'D', 7), song(1996, 'E', 3), song(1996, 'F', 90)],
  [],
)

const run = (actions: Action[], cat: Catalog = tiny, from: GameState | null = null) =>
  actions.reduce<GameState | null>((g, a) => reduce(g, a, cat), from)

/** Index of the round's top song, by the catalog's views. */
const topIndex = (g: GameState, cat: Catalog = tiny) => {
  const songs = roundSongs(g, cat)
  return songs.reduce((best, s, i) => (s.views > songs[best].views ? i : best), 0)
}

// --- scoring ------------------------------------------------------------

describe('winnersOf', () => {
  it('picks the top song', () => expect(winnersOf([5, 100, 50])).toEqual([1]))
  it('has one winner when there is a clear #1, however close', () => expect(winnersOf([256_847_155, 255_919_587, 9])).toEqual([0]))
  it('shares a win only on an exact tie', () => expect(winnersOf([100, 100, 98])).toEqual([0, 1]))
})

describe('planYears', () => {
  const ys = [1980, 1981, 1982, 1983]
  it('plays on to the last year', () => expect(planYears(ys, 1981)).toEqual([1981, 1982, 1983]))
})

it('shuffled is a permutation', () => {
  expect([...shuffled(10)].sort((a, b) => a - b)).toEqual([...Array(10).keys()])
})

// --- a full pass-and-play game -------------------------------------------

describe('a full pass-and-play game', () => {
  it('runs reveal, turn-by-turn picks, scoring and end', () => {
    let g = run([{ type: 'start', players: ['A', 'B'], avatars: [2, 0], startYear: 1995, seed: 7, dataVersion: 'x' }])!
    expect(g).toMatchObject({ version: 2, phase: 'reveal', round: 0, avatars: [2, 0], seed: 7 })
    expect(g.rounds.map((r) => r.year)).toEqual([1995, 1996])
    // A year's songs keep the list order the board has always used: most views first.
    expect(roundSongs(g, tiny).map((s) => s.title)).toEqual(['B', 'C', 'A'])
    for (let i = 0; i < 5; i++) g = run([{ type: 'reveal' }], tiny, g)!
    expect(g.revealed).toBe(3)
    g = run([{ type: 'startPredictions' }], tiny, g)!
    expect(g).toMatchObject({ phase: 'pick', picker: 0 })
    g = run([{ type: 'lock', song: 0 }], tiny, g)!
    expect(g).toMatchObject({ phase: 'pick', picker: 1 })
    g = run([{ type: 'lock', song: 2 }], tiny, g)!
    expect(g.phase).toBe('answer')
    expect(g.results[0]).toEqual({ round: 0, year: 1995, picks: [0, 2], winners: [0] })
    expect(scores(g)).toEqual([1, 0])
    g = run([{ type: 'nextRound' }], tiny, g)!
    expect(g).toMatchObject({ phase: 'reveal', round: 1, revealed: 0, currentPicks: [] })
    g = run([{ type: 'startPredictions' }, { type: 'lock', song: 1 }, { type: 'lock', song: 1 }], tiny, g)!
    g = run([{ type: 'nextRound' }], tiny, g)!
    expect(g.phase).toBe('end')
    const st = endStats(g)
    expect(st.winners).toEqual(['A'])
    expect(st.hardest).toEqual({ round: 1, year: 1996, correct: 0 })
    expect(st.range).toEqual([1995, 1996])
  })

  it('ignores a lock for a song the round does not have', () => {
    const g = run([{ type: 'start', players: ['A'], startYear: 1995, seed: 1, dataVersion: 'x' }, { type: 'startPredictions' }])!
    expect(run([{ type: 'lock', song: 3 }], tiny, g)).toBe(g)
    expect(run([{ type: 'lock', song: -1 }], tiny, g)).toBe(g)
  })
})

describe('scoring trusts only the catalog', () => {
  it('ignores views passed in with a lock', () => {
    let g = run([{ type: 'start', players: ['A', 'B'], startYear: 1995, seed: 3, dataVersion: 'x' }, { type: 'startPredictions' }])!
    // A caller claims song 2 (A, really 10 views) has a billion views and song 0 (B, really 100) has none.
    const spoof = (song: number) => ({ type: 'lock', song, views: [0, 1, 1e9] }) as unknown as Action
    g = run([spoof(2), spoof(0)], tiny, g)!
    expect(g.results[0].winners).toEqual([0])
    expect(scores(g)).toEqual([0, 1])
  })

  it('scores against the real data the same way', () => {
    let g = run([{ type: 'start', players: ['Solo'], startYear: 2001, seed: 11, dataVersion: 'x' }, { type: 'startPredictions' }], realCatalog)!
    const top = topIndex(g, realCatalog)
    g = run([{ type: 'lock', song: top, views: Array(10).fill(0) } as unknown as Action], realCatalog, g)!
    expect(g.results[0].winners).toEqual([top])
    expect(scores(g)).toEqual([1])
  })
})

// --- seeded dealing -----------------------------------------------------

describe('deal', () => {
  it('deals the same game from the same seed, in every mode', () => {
    for (const mode of ['classic', 'cult', 'h2h'] as const) {
      const startYear = mode === 'cult' ? 2000 : 1990
      for (const seed of [0, 1, 42, 0xdeadbeef]) {
        expect(deal({ mode, startYear, seed }, realCatalog)).toEqual(deal({ mode, startYear, seed }, realCatalog))
      }
      // ...and a different game from a different seed.
      expect(deal({ mode, startYear, seed: 1 }, realCatalog)).not.toEqual(deal({ mode, startYear, seed: 2 }, realCatalog))
    }
  })

  it('gives the same game to two reducers started with the same seed', () => {
    const start: Action = { type: 'start', mode: 'h2h', players: ['A', 'B'], startYear: 0, seed: 99, dataVersion: 'x' }
    expect(run([start], realCatalog)).toEqual(run([start], realCatalog))
  })

  it('deals classic and cult from the start year to the last, every song of the year, in a shuffled order', () => {
    for (const mode of ['classic', 'cult'] as const) {
      const ys = realCatalog.years(mode)
      const rounds = deal({ mode, startYear: ys[3], seed: 5 }, realCatalog)
      expect(rounds.map((r) => r.year)).toEqual(ys.slice(3))
      for (const r of rounds) {
        expect(r.songs).toEqual(realCatalog.songs(r.year!, mode).map(songId))
        expect([...r.order].sort((a, b) => a - b)).toEqual([...r.songs.keys()])
      }
      // Not every round can come out in rank order (that would give the answer away).
      expect(rounds.some((r) => r.order.some((v, i) => v !== i))).toBe(true)
    }
  })

  it('never puts a classic song in a cult game', () => {
    for (let seed = 0; seed < 50; seed++) {
      for (const r of deal({ mode: 'cult', startYear: 0, seed }, realCatalog)) {
        const classic = new Set(realCatalog.songs(r.year!, 'classic').map(songId))
        for (const id of r.songs) expect(classic.has(id), `${r.year} ${id}`).toBe(false)
      }
    }
  })

  it('keys head to head rounds by round, not by stand-in years', () => {
    const g = run([{ type: 'start', mode: 'h2h', players: ['A', 'B'], startYear: 1990, seed: 8, dataVersion: 'x' }], realCatalog)!
    expect(g.rounds).toHaveLength(H2H_ROUNDS)
    for (const r of g.rounds) {
      expect(r.year).toBeUndefined()
      expect(r.songs).toHaveLength(2)
    }
  })
})

/** Within H2H_MAX_RATIO and not a tie. */
const fair = (x: number, y: number) => x !== y && Math.max(x, y) <= H2H_MAX_RATIO * Math.min(x, y)
/** True when song a has at least one partner in the pool that meets the 2x rule. */
const hasFairPartner = (views: number[], a: number) => views.some((v, i) => i !== a && fair(views[a], v))

describe('head to head pairs', () => {
  it('keeps a pair within 2x whenever the first song has a partner within 2x', () => {
    // 10 has no partner within 2x; every other song does.
    const views = [1000, 900, 600, 300, 10]
    for (let k = 0; k < 500; k++) {
      const [a, b] = pickPair(views, seededRandom(k))
      expect(a).not.toBe(b)
      if (hasFairPartner(views, a)) expect(fair(views[a], views[b]), `${views[a]} vs ${views[b]}`).toBe(true)
    }
  })

  it('allows exactly 2x and nothing more', () => {
    const views = [100, 200, 201]
    for (let k = 0; k < 200; k++) {
      const [a, b] = pickPair(views, seededRandom(k))
      // 100 and 201 are more than 2x apart, so they are never paired: 100 only ever meets 200.
      expect([views[a], views[b]].sort((x, y) => x - y)).not.toEqual([100, 201])
    }
  })

  it('never pairs two songs with the same views', () => {
    const views = [500, 500, 700]
    for (let k = 0; k < 200; k++) {
      const [a, b] = pickPair(views, seededRandom(k))
      expect(views[a]).not.toBe(views[b])
    }
  })

  it('avoids songs already used while at least two fresh songs are left', () => {
    const views = [1000, 900, 800, 700, 600, 500]
    const used = new Set([0, 1, 2])
    for (let k = 0; k < 200; k++) {
      for (const i of pickPair(views, seededRandom(k), used)) expect(used.has(i)).toBe(false)
    }
  })

  it('deals real games with every pair within 2x and no song twice in a game', () => {
    const pool = realCatalog.h2hPool()
    const views = pool.map((s) => s.views)
    // Every song in the pool has a partner within 2x, so no pair ever needs the fallback.
    for (let i = 0; i < views.length; i++) expect(hasFairPartner(views, i), `song ${i} (${views[i]} views)`).toBe(true)
    for (let seed = 0; seed < 300; seed++) {
      const seen = new Set<string>()
      for (const r of deal({ mode: 'h2h', startYear: 0, seed }, realCatalog)) {
        const [a, b] = r.songs.map((id) => realCatalog.byId(id)!.views)
        expect(fair(a, b), `${a} vs ${b}`).toBe(true)
        for (const id of r.songs) {
          expect(seen.has(id), `seed ${seed}: ${id} twice`).toBe(false)
          seen.add(id)
        }
      }
    }
  })
})

describe('head to head end stats', () => {
  it('has no year range and names the hardest round by its number', () => {
    let g = run([{ type: 'start', mode: 'h2h', players: ['A', 'B'], startYear: 0, seed: 21, dataVersion: 'x' }], realCatalog)!
    for (let r = 0; r < H2H_ROUNDS; r++) {
      const top = topIndex(g, realCatalog)
      // A is always right; B is right except in round 4.
      g = run([{ type: 'startPredictions' }, { type: 'lock', song: top }, { type: 'lock', song: r === 4 ? 1 - top : top }, { type: 'nextRound' }], realCatalog, g)!
    }
    expect(g.phase).toBe('end')
    expect(g.results.map((r) => r.round)).toEqual([...Array(H2H_ROUNDS).keys()])
    expect(g.results.every((r) => r.year === undefined)).toBe(true)
    const st = endStats(g)
    expect(st.range).toBeNull()
    expect(st.hardest).toEqual({ round: 4, correct: 1 })
    expect(scores(g)).toEqual([H2H_ROUNDS, H2H_ROUNDS - 1])
  })
})

// --- online picks -------------------------------------------------------

describe('online picks', () => {
  const ids = ['p-ana', 'p-bo', 'p-cy']
  const online = () =>
    run([{ type: 'start', players: ['Ana', 'Bo', 'Cy'], playerIds: ids, startYear: 1995, seed: 4, dataVersion: 'x' }, { type: 'startPredictions' }])!
  const songOf = (g: GameState, i: number) => g.rounds[g.round].songs[i]

  it('takes picks in any order and scores them by player', () => {
    const g0 = online()
    const picks: Record<string, number> = { 'p-ana': 1, 'p-bo': 0, 'p-cy': 2 }
    const finish = (order: string[]) => run(order.map((id) => ({ type: 'pickOnline', playerId: id, songId: songOf(g0, picks[id]) })), tiny, g0)!
    const a = finish(['p-cy', 'p-ana', 'p-bo'])
    const b = finish(['p-bo', 'p-cy', 'p-ana'])
    expect(a.phase).toBe('answer')
    expect(a.results).toEqual(b.results)
    // Picks line up with seats, whatever order they came in. B (index 0) is 1995's top song.
    expect(a.results[0]).toEqual({ round: 0, year: 1995, picks: [1, 0, 2], winners: [0] })
    expect(scores(a)).toEqual([0, 1, 0])
  })

  it('waits for every player before the answer', () => {
    let g = online()
    g = run([{ type: 'pickOnline', playerId: 'p-bo', songId: songOf(g, 0) }, { type: 'pickOnline', playerId: 'p-ana', songId: songOf(g, 0) }], tiny, g)!
    expect(g.phase).toBe('pick')
    expect(g.picksById).toEqual({ 'p-bo': 0, 'p-ana': 0 })
  })

  it('takes one pick per player and rejects strangers, unknown songs and turn-by-turn locks', () => {
    let g = online()
    g = run([{ type: 'pickOnline', playerId: 'p-ana', songId: songOf(g, 2) }], tiny, g)!
    expect(run([{ type: 'pickOnline', playerId: 'p-ana', songId: songOf(g, 0) }], tiny, g)).toBe(g)
    expect(run([{ type: 'pickOnline', playerId: 'p-zed', songId: songOf(g, 0) }], tiny, g)).toBe(g)
    expect(run([{ type: 'pickOnline', playerId: 'p-bo', songId: 'v-1996-F' }], tiny, g)).toBe(g)
    expect(run([{ type: 'lock', song: 0 }], tiny, g)).toBe(g)
  })

  it('only takes picks while picking', () => {
    const g = run([{ type: 'start', players: ['Ana', 'Bo', 'Cy'], playerIds: ids, startYear: 1995, seed: 4, dataVersion: 'x' }])!
    expect(g.phase).toBe('reveal')
    expect(run([{ type: 'pickOnline', playerId: 'p-ana', songId: songOf(g, 0) }], tiny, g)).toBe(g)
  })

  it('closes a round early with no pick (-1) for players who did not pick', () => {
    let g = online()
    g = run([{ type: 'pickOnline', playerId: 'p-bo', songId: songOf(g, 0) }, { type: 'closeRound' }], tiny, g)!
    expect(g.phase).toBe('answer')
    expect(g.results[0].picks).toEqual([-1, 0, -1])
    expect(scores(g)).toEqual([0, 1, 0])
    expect(run([{ type: 'closeRound' }], tiny, g)).toBe(g)
  })

  it('clears picks for the next round', () => {
    let g = online()
    g = run(ids.map((id) => ({ type: 'pickOnline', playerId: id, songId: songOf(g, 0) })), tiny, g)!
    g = run([{ type: 'nextRound' }, { type: 'startPredictions' }], tiny, g)!
    expect(g).toMatchObject({ round: 1, phase: 'pick', picksById: {} })
  })

  it('leaves pass-and-play to lock', () => {
    const g = run([{ type: 'start', players: ['A', 'B'], startYear: 1995, seed: 4, dataVersion: 'x' }, { type: 'startPredictions' }])!
    expect(run([{ type: 'pickOnline', playerId: 'A', songId: songOf(g, 0) }], tiny, g)).toBe(g)
  })

  it('refuses to start with player ids that do not match the players', () => {
    expect(run([{ type: 'start', players: ['A', 'B'], playerIds: ['x'], startYear: 1995, seed: 1, dataVersion: 'x' }])).toBeNull()
    expect(run([{ type: 'start', players: ['A', 'B'], playerIds: ['x', 'x'], startYear: 1995, seed: 1, dataVersion: 'x' }])).toBeNull()
  })
})

// --- saves from before the shared core ----------------------------------

describe('version 1 saves', () => {
  const v1Classic: GameStateV1 = {
    version: 1,
    dataVersion: 'x',
    players: ['A', 'B'],
    avatars: [1, 3],
    years: [1995, 1996],
    round: 1,
    phase: 'pick',
    order: [2, 0, 1],
    revealed: 3,
    picker: 1,
    currentPicks: [2],
    results: [{ year: 1995, picks: [0, 1], winners: [0] }],
  }

  it('carries a classic game over with the same songs, order, turn and score', () => {
    const g = migrateV1(v1Classic, tiny, 1)!
    expect(g).toMatchObject({ version: 2, round: 1, phase: 'pick', picker: 1, currentPicks: [2], avatars: [1, 3], revealed: 3 })
    expect(g.rounds[1]).toEqual({ year: 1996, songs: ['v-1996-F', 'v-1996-D', 'v-1996-E'], order: [2, 0, 1] })
    expect(g.results).toEqual([{ round: 0, year: 1995, picks: [0, 1], winners: [0] }])
    expect(scores(g)).toEqual([1, 0])
    // It plays on to the end.
    const done = run([{ type: 'lock', song: 0 }, { type: 'nextRound' }], tiny, g)!
    expect(done.phase).toBe('end')
    expect(scores(done)).toEqual([1, 1])
    expect(endStats(done).range).toEqual([1995, 1996])
  })

  it('carries a head to head game over, dropping its stand-in years', () => {
    const pool = realCatalog.h2hPool()
    const old: GameStateV1 = {
      version: 1,
      mode: 'h2h',
      dataVersion: 'x',
      players: ['A', 'B'],
      years: [1981, 1982, 1983],
      pairs: [
        [0, 5],
        [10, 12],
        [40, 41],
      ],
      round: 1,
      phase: 'reveal',
      order: [1, 0],
      revealed: 1,
      picker: 0,
      currentPicks: [],
      results: [{ year: 1981, picks: [1, 0], winners: [0] }],
    }
    const g = migrateV1(old, realCatalog, 1)!
    expect(g.rounds.map((r) => r.year)).toEqual([undefined, undefined, undefined])
    expect(g.rounds[1]).toEqual({ songs: [songId(pool[10]), songId(pool[12])], order: [1, 0] })
    expect(roundSongs(g, realCatalog).map((s) => s.title)).toEqual([pool[10].title, pool[12].title])
    expect(g.results).toEqual([{ round: 0, picks: [1, 0], winners: [0] }])
    expect(endStats(g).range).toBeNull()
  })

  it('gives up on a save that does not fit the data', () => {
    expect(migrateV1({ ...v1Classic, years: [1990] }, tiny, 1)).toBeNull()
    expect(migrateV1({ ...v1Classic, mode: 'h2h' }, tiny, 1)).toBeNull()
  })
})
