import { useCallback, useEffect, useRef, useState } from 'react'
import { Answer } from './components/Answer'
import { Board, songKey } from './components/Board'
import { Cat, catColor } from './components/Cat'
import { EndScreen } from './components/EndScreen'
import { Header } from './components/Header'
import { Setup } from './components/Setup'
import { catalog, dataVersionFor, isSample, preloadArt } from './data'
import { type Action, randomSeed, reduce, roundSongs, scores } from './game'
import { loadGame, loadMode, loadVolume, saveGame, saveMode, saveVolume } from './storage'
import type { GameState, Mode } from './types'
import { CLIP_SECONDS, ClipPlayer, type Clip, type ClipState } from './youtube'
import { createRoom, fetchWaitingCount, forgetRoom, me, roomFromPath, roomPath, saveMe } from './online/net'
import { OnlineRoom, QuickMatch } from './online/Online'

const IDLE: ClipState = { key: null, status: 'idle' }
/** The winning song plays by itself for this long when the answer comes up. */
const WINNER_SECONDS = 15
const topSong = (songs: { views: number }[]) => songs.reduce((best, s, i) => (s.views > songs[best].views ? i : best), 0)

export default function App() {
  const [saved, setSaved] = useState(() => loadGame(dataVersionFor, catalog))
  const [game, setGame] = useState<GameState | null>(null)
  const ref = useRef<GameState | null>(null)
  // Mode chosen on the start screen (it themes the start screen live); a game keeps its own.
  const [setupMode, setSetupModeState] = useState<Mode>(loadMode)
  const setSetupMode = (m: Mode) => {
    setSetupModeState(m)
    saveMode(m)
  }
  /** Songs of a round of the game (the current round by default): a year's list, or a head to head pair. */
  const songsOf = (g: GameState, round = g.round) => roundSongs(g, catalog, round)
  const [needsTap, setNeedsTap] = useState(false)
  // 3-2-1 veneer before each year; 0 = fading out. The board, art and first
  // clip warm up underneath it.
  const [count, setCount] = useState<number | null>(null)
  const [volume, setVolumeState] = useState(loadVolume)
  const setVolume = (v: number) => {
    setVolumeState(v)
    saveVolume(v)
    playerRef.current?.setVolume(v)
  }
  const [selected, setSelected] = useState<number | null>(null)
  const [unavailable, setUnavailable] = useState<Set<string>>(() => new Set())

  // --- online rooms (src/online/) -----------------------------------------
  // A room link (/r/CODE) opens that room; the start screen's Online switch makes one.
  const [room, setRoom] = useState<string | null>(() => roomFromPath())
  const [online, setOnline] = useState(() => roomFromPath() != null)
  const [create, setCreate] = useState<{ name: string; cat: number; mode: Mode; startYear?: number; host: boolean } | null>(null)
  const [matching, setMatching] = useState<{ name: string; cat: number; mode: Mode; startYear: number } | null>(null)
  const [waiting, setWaiting] = useState(0)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  useEffect(() => {
    if (!online || room || matching) return
    let active = true
    const poll = () => void fetchWaitingCount().then((n) => active && setWaiting(n))
    poll()
    const t = window.setInterval(poll, 15_000)
    return () => {
      active = false
      window.clearInterval(t)
    }
  }, [online, room, matching])
  const [look, setLook] = useState<{ mode: Mode; phase: string }>({ mode: 'classic', phase: 'setup' })
  const onLook = useCallback((mode: Mode, phase: string) => setLook((l) => (l.mode === mode && l.phase === phase ? l : { mode, phase })), [])
  useEffect(() => {
    const pop = () => {
      playerRef.current?.halt()
      setCreate(null)
      setRoom(roomFromPath())
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  const goRoom = (code: string | null) => {
    if (location.pathname !== roomPath(code)) history.pushState(null, '', roomPath(code))
    setRoom(code)
  }
  const makeRoom = async (name: string, cat: number, mode: Mode, startYear: number) => {
    saveMe(name, cat)
    setCreating(true)
    setCreateError(null)
    try {
      const code = await createRoom()
      setCreate({ name, cat, mode, startYear, host: true })
      goRoom(code)
    } catch {
      setCreateError("Can't reach the server")
    } finally {
      setCreating(false)
    }
  }

  const joinRoom = (code: string, name: string, cat: number) => {
    saveMe(name, cat)
    setCreateError(null)
    setCreate({ name, cat, mode: 'h2h', host: false })
    goRoom(code)
  }

  const startRandom = (name: string, cat: number, mode: Mode, startYear: number) => {
    saveMe(name, cat)
    setCreateError(null)
    setMatching({ name, cat, mode, startYear })
  }

  // --- clip player -------------------------------------------------------
  const layerRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<ClipPlayer | null>(null)
  const [clip, setClip] = useState<ClipState>(IDLE)
  useEffect(() => {
    if (!playerRef.current && layerRef.current) {
      playerRef.current = new ClipPlayer(layerRef.current, (key) => document.querySelector<HTMLElement>(`[data-art="${CSS.escape(key)}"]`))
      playerRef.current.setVolume(loadVolume())
    }
    return playerRef.current?.subscribe(setClip)
  }, [])
  useEffect(() => {
    if (clip.status === 'unavailable' && clip.key && !unavailable.has(clip.key)) {
      setUnavailable((s) => new Set(s).add(clip.key!))
    }
  }, [clip, unavailable])

  // --- state ------------------------------------------------------------
  const act = useCallback((a: Action) => {
    const next = reduce(ref.current, a, catalog)
    ref.current = next
    setGame(next)
    saveGame(next)
  }, [])

  // Clips are keyed by song, so a key always means the same video, across rounds and games.
  const clipOf = (round: number, idx: number, seconds = CLIP_SECONDS, fade = true): Clip => {
    const s = songsOf(ref.current!, round)[idx]
    return { key: songKey(s), videoId: s.videoId, previewUrl: s.previewUrl, deezerId: s.deezerId, previewStart: s.previewStart, start: s.clipStart, seconds, fade }
  }

  // Clips that carry on by themselves (onEnd set, or `fade`) fade out at the end.
  const playSong = useCallback((round: number, idx: number, onEnd?: () => void, seconds = CLIP_SECONDS, fade = true) => {
    playerRef.current?.play(clipOf(round, idx, seconds, fade), onEnd)
  }, [])

  /** Tap on a card: pause or resume its clip if it is the one on, else play it. */
  const toggle = (round: number, idx: number, onEnd?: () => void, seconds?: number) => {
    const p = playerRef.current
    if (!p || !ref.current) return
    if (p.state.key === songKey(songsOf(ref.current, round)[idx])) {
      if (p.state.status === 'paused') return p.resume()
      if (p.state.status === 'playing') return p.pause()
      // Still loading means it hasn't started: maybe the browser refused to start it without a tap (Safari on
      // iPhone, first clip after the countdown). A tap starts it afresh, inside the tap, instead of stopping it.
    }
    playSong(round, idx, onEnd, seconds)
  }

  // Pre-warm: cue whatever clip the game will auto-play next, and decode art.
  useEffect(() => {
    const p = playerRef.current
    if (!p || !game) return
    const r = game.round
    const order = game.rounds[r].order
    if (game.phase === 'reveal' && game.revealed < order.length) {
      p.prepare(clipOf(r, order[game.revealed]))
    } else if (game.phase === 'pick') {
      // The answer opens on the winner: cue it now, like the reveal's next clip (cue only, nothing plays).
      p.prepare(clipOf(r, topSong(songsOf(game))))
    } else if (game.phase === 'answer' && game.rounds[r + 1]) {
      // Every round is dealt up front, so the next round's first clip can be cued while the answer is on screen.
      p.prepare(clipOf(r + 1, game.rounds[r + 1].order[0]))
      preloadArt(songsOf(game, r + 1))
    } else p.prepare(null)
  }, [game])

  useEffect(() => {
    if (game) preloadArt(songsOf(game))
  }, [game?.rounds, game?.round])


  // Keep the card that just flipped in on screen (phones scroll the board).
  useEffect(() => {
    if (game?.phase !== 'reveal' || !game.revealed) return
    document.querySelector('.slot.flip')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [game?.phase, game?.revealed])

  /** Flip the next card and play its clip; when the clip ends, flip the next one. */
  const revealNext = useCallback(() => {
    const g = ref.current
    if (!g || g.phase !== 'reveal') return
    setNeedsTap(false)
    const order = g.rounds[g.round].order
    if (g.revealed >= order.length) return
    const idx = order[g.revealed]
    act({ type: 'reveal' })
    playSong(g.round, idx, revealNext)
  }, [act, playSong])

  useEffect(() => {
    if (count == null) return
    const t = window.setTimeout(
      () => {
        if (count > 1) return setCount(count - 1)
        if (count === 1) {
          setCount(0)
          revealNext()
        } else setCount(null)
      },
      count ? 1000 : 350,
    )
    return () => window.clearTimeout(t)
  }, [count, revealNext])

  const halt = () => playerRef.current?.halt()

  const start = (players: string[], avatars: number[] | null, startYear: number, mode: Mode) => {
    // The whole game is dealt from one seed by the game core (src/game/deal.ts): this is the only randomness here.
    // Head to head ignores the start year: its pairs come from any years.
    act({ type: 'start', mode, players, ...(avatars ? { avatars } : {}), startYear, seed: randomSeed(), dataVersion: dataVersionFor(mode) })
    setSaved(null)
    setUnavailable(new Set())
    setCount(3)
  }

  const resume = () => {
    if (!saved) return
    ref.current = saved
    setGame(saved)
    setSaved(null)
    if (saved.phase === 'reveal') setNeedsTap(true)
  }

  if (matching) {
    return shell(
      null,
      <QuickMatch
        name={matching.name}
        cat={matching.cat}
        mode={matching.mode}
        startYear={matching.startYear}
        onMatched={(code) => {
          setMatching(null)
          setCreate(null)
          goRoom(code)
        }}
        onPrivateRoom={() => {
          const { name, cat, mode, startYear } = matching
          setMatching(null)
          void makeRoom(name || 'Player', cat, mode, startYear)
        }}
        onCancel={() => setMatching(null)}
      />,
    )
  }

  if (room) {
    return shell(
      null,
      <OnlineRoom
        key={room}
        code={room}
        create={create}
        media={{ player: playerRef, clip, unavailable, volume, setVolume }}
        onLook={onLook}
        onExit={() => {
          forgetRoom(room)
          setCreate(null)
          goRoom(null)
        }}
      />,
    )
  }

  if (!game) {
    return shell(
      null,
        <Setup
          online={online}
          onOnline={setOnline}
          me={(({ name, cat }) => ({ name, cat }))(me())}
          onCreate={makeRoom}
          onJoinCode={joinRoom}
          onRandom={startRandom}
          waiting={waiting}
          busy={creating}
          error={online ? createError : null}
          mode={setupMode}
          onMode={setSetupMode}
          saved={saved}
          onResume={resume}
          onDiscard={() => {
            saveGame(null)
            setSaved(null)
          }}
          onStart={start}
        />,
    )
  }

  const round = game.round
  const dealt = game.rounds[round]
  const year = dealt.year
  const songs = songsOf(game)
  const sc = scores(game)
  // Home keeps the game: setup offers to resume it.
  const goHome = () => {
    halt()
    setCount(null)
    setNeedsTap(false)
    const g = ref.current
    ref.current = null
    setGame(null)
    setSaved(g && g.phase !== 'end' ? g : null)
  }
  const endGame = () => {
    halt()
    act({ type: 'end' })
  }

  let body
  switch (game.phase) {
    case 'reveal': {
      const done = game.revealed >= dealt.order.length
      body = (
        <main className="round-main">
          <Board
            year={year}
            songs={songs}
            order={dealt.order}
            revealed={game.revealed}
            clip={clip}
            unavailable={unavailable}
            animateLast
            onToggle={(i) => toggle(round, i, () => ref.current?.phase === 'reveal' && revealNext())}
          />
          <footer className="actions">
            {needsTap ? (
              <button className="btn primary big" onClick={(e) => (e.stopPropagation(), revealNext())}>
                {game.revealed ? 'Continue' : 'Play'}
              </button>
            ) : done ? (
              <button
                className="btn primary big"
                onClick={(e) => {
                  e.stopPropagation()
                  halt()
                  setSelected(null)
                  act({ type: 'startPredictions' })
                }}
              >
                Start picking
              </button>
            ) : (
              <button className="btn skip" onClick={(e) => (e.stopPropagation(), halt(), revealNext())}>
                Next
              </button>
            )}
          </footer>
        </main>
      )
      break
    }
    case 'pick': {
      const name = game.players[game.picker]
      const cat = game.players.length > 1 ? (game.avatars?.[game.picker] ?? game.picker) : null
      body = (
        <main className="round-main">
          <Board
            year={year}
            songs={songs}
            order={dealt.order}
            revealed={dealt.order.length}
            clip={clip}
            unavailable={unavailable}
            selected={selected}
            onSelect={setSelected}
            onToggle={(i) => toggle(round, i)}
          />
          <footer className="actions">
            {/* Whose turn it is lives on the lock button: their cat + "now picking", then "Lock in" once they pick.
                It re-mounts per player so the turn change pops. */}
            <button
              key={game.picker}
              className={'btn primary big lock' + (cat != null ? ' turn' : '') + (selected == null ? ' waiting' : '')}
              style={cat != null ? ({ '--cat': catColor(cat) } as React.CSSProperties) : undefined}
              disabled={selected == null}
              aria-label={cat != null ? (selected == null ? `${name} now picking` : `Lock in for ${name}`) : 'Lock in'}
              onClick={() => {
                if (selected == null) return
                halt()
                // Scoring looks the views up itself, by song id: the lock carries only the pick.
                act({ type: 'lock', song: selected })
                setSelected(null)
                // Last pick: the answer comes up and its winner plays by itself (inside this tap, so autoplay is allowed).
                const g = ref.current
                if (g?.phase === 'answer') {
                  playSong(round, topSong(songs), undefined, WINNER_SECONDS, true)
                }
              }}
            >
              {cat != null && <Cat cat={cat} size={34} />}
              {cat != null && selected == null ? (
                <span className="lock-txt">
                  <b>{name}</b> now picking
                </span>
              ) : (
                <span className="lock-txt">Lock in</span>
              )}
            </button>
          </footer>
        </main>
      )
      break
    }
    case 'answer':
      body = (
        <Answer
          game={game}
          songs={songs}
          clip={clip}
          unavailable={unavailable}
          onToggle={(i) => toggle(round, i, undefined, 10)}
          onNext={() => {
            halt()
            act({ type: 'nextRound' })
            if (ref.current?.phase === 'reveal') setCount(3)
          }}
        />
      )
      break
    case 'end':
      body = (
        <EndScreen
          game={game}
          onAgain={() => start(game.players, game.avatars ?? null, game.rounds[0]?.year ?? 0, game.mode ?? 'classic')}
          onSetup={() => {
            ref.current = null
            setGame(null)
          }}
        />
      )
      break
  }

  return shell(
    game,
    <>
      {game.phase !== 'end' && (
        <Header
          year={year ?? 0}
          byRound={game.mode === 'h2h'}
          round={game.round}
          totalRounds={game.rounds.length}
          players={game.players}
          avatars={game.players.length > 1 ? (game.avatars ?? game.players.map((_, i) => i)) : undefined}
          picker={game.phase === 'pick' ? game.picker : null}
          onHome={goHome}
          scores={sc}
          played={game.results.length}
          volume={volume}
          onVolume={setVolume}
          onEnd={endGame}
        />
      )}
      {body}
    </>,
  )

  // One stable tree so the YouTube player's mount point never remounts.
  function shell(g: GameState | null, content: React.ReactNode) {
    const m = room ? look.mode : matching ? matching.mode : g ? g.mode : setupMode
    const phase = room ? look.phase : (g?.phase ?? 'setup')
    return (
      <div className={'app phase-' + phase + (m === 'cult' ? ' cult' : '') + ((room || g) && m === 'h2h' ? ' h2h' : '') + (m === 'h2h' ? ' theme-h2h' : '') + (room ? ' online' : '')}>
        {isSample && <div className="sample-banner">Sample data</div>}
        <div className="screen">{content}</div>
        {g && count != null && (
          <div className={'countdown' + (count === 0 ? ' out' : '')} aria-live="polite">
            <span className={'cd-year' + (g.mode === 'h2h' ? ' cd-round' : '')}>{g.mode === 'h2h' ? `Round ${g.round + 1}` : g.rounds[g.round]?.year}</span>
            {count > 0 && (
              <span key={count} className="cd-num">
                {count}
              </span>
            )}
          </div>
        )}
        <div ref={layerRef} className="player-layer" />
      </div>
    )
  }
}
