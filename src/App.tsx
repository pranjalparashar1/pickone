import { useCallback, useEffect, useRef, useState } from 'react'
import { Answer } from './components/Answer'
import { Board, songKey } from './components/Board'
import { Cat, catColor } from './components/Cat'
import { EndScreen } from './components/EndScreen'
import { Header } from './components/Header'
import { Setup } from './components/Setup'
import { dataVersionFor, isSample, preloadArt, songsFor as songsForMode, yearsFor } from './data'
import { type Action, H2H_ROUNDS, pickPair, planYears, reduce, scores, shuffled } from './game'
import { loadGame, loadH2H, loadMode, loadVolume, saveGame, saveH2H, saveMode, saveVolume } from './storage'
import type { GameState, Mode } from './types'
import { CLIP_SECONDS, ClipPlayer, type Clip, type ClipState } from './youtube'

const IDLE: ClipState = { key: null, status: 'idle' }
/** The winning song plays by itself for this long when the answer comes up. */
const WINNER_SECONDS = 15
const topSong = (songs: { views: number }[]) => songs.reduce((best, s, i) => (s.views > songs[best].views ? i : best), 0)

export default function App() {
  const [saved, setSaved] = useState(() => loadGame(dataVersionFor))
  const [game, setGame] = useState<GameState | null>(null)
  const ref = useRef<GameState | null>(null)
  // Mode chosen on the start screen (it themes the start screen live); a game keeps its own.
  const [setupMode, setSetupModeState] = useState<Mode>(loadMode)
  const setSetupMode = (m: Mode) => {
    setSetupModeState(m)
    saveMode(m)
  }
  // Head to head: hidden mode, shown by 5 taps on the logo.
  const [h2h, setH2H] = useState(loadH2H)
  const toggleH2H = () => {
    const on = !h2h
    setH2H(on)
    saveH2H(on)
    if (!on && setupMode === 'h2h') setSetupMode('classic')
    if (on) setSetupMode('h2h')
  }
  /** Songs of a year in the current game's mode (head to head: the round's two songs). */
  const songsFor = (year: number, g: GameState | null) => {
    const list = songsForMode(year, g?.mode ?? 'classic')
    const pair = g?.pairs?.[g.years.indexOf(year)]
    return pair ? pair.map((i) => list[i]) : list
  }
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

  // --- clip player -------------------------------------------------------
  const layerRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<ClipPlayer | null>(null)
  const [clip, setClip] = useState<ClipState>(IDLE)
  useEffect(() => {
    if (!playerRef.current && layerRef.current) {
      playerRef.current = new ClipPlayer(layerRef.current, (key) => document.querySelector<HTMLElement>(`[data-art="${key}"]`))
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
    const next = reduce(ref.current, a)
    ref.current = next
    setGame(next)
    saveGame(next)
  }, [])

  const clipOf = (year: number, idx: number, seconds = CLIP_SECONDS, fade = false): Clip => {
    const s = songsFor(year, ref.current)[idx]
    return { key: songKey(year, idx), videoId: s.videoId, start: s.clipStart, seconds, fade }
  }

  // Clips that carry on by themselves (onEnd set, or `fade`) fade out at the end.
  const playSong = useCallback((year: number, idx: number, onEnd?: () => void, seconds = CLIP_SECONDS, fade = !!onEnd) => {
    playerRef.current?.play(clipOf(year, idx, seconds, fade), onEnd)
  }, [])

  /** Tap on a card: pause or resume its clip if it is the one on, else play it. */
  const toggle = (year: number, idx: number, onEnd?: () => void, seconds?: number) => {
    const p = playerRef.current
    if (!p) return
    if (p.state.key === songKey(year, idx)) {
      if (p.state.status === 'paused') return p.resume()
      if (p.state.status === 'playing') return p.pause()
      // Still loading means it hasn't started: maybe the browser refused to start it without a tap (Safari on
      // iPhone, first clip after the countdown). A tap starts it afresh, inside the tap, instead of stopping it.
    }
    playSong(year, idx, onEnd, seconds)
  }

  // Order of the next year, drawn early so its first clip can be cued while
  // the answer is on screen.
  const nextOrderRef = useRef<{ round: number; order: number[] } | null>(null)
  const nextOrder = (g: GameState) => {
    const ny = g.years[g.round + 1]
    if (ny == null) return []
    if (nextOrderRef.current?.round !== g.round) nextOrderRef.current = { round: g.round, order: newOrder(ny) }
    return nextOrderRef.current.order
  }

  // Pre-warm: cue whatever clip the game will auto-play next, and decode art.
  useEffect(() => {
    const p = playerRef.current
    if (!p || !game) return
    const y = game.years[game.round]
    if (game.phase === 'reveal' && game.revealed < game.order.length) {
      p.prepare(clipOf(y, game.order[game.revealed]))
    } else if (game.phase === 'pick') {
      // The answer opens on the winner: cue it now, like the reveal's next clip (cue only, nothing plays).
      p.prepare(clipOf(y, topSong(songsFor(y, game))))
    } else if (game.phase === 'answer' && game.years[game.round + 1] != null) {
      const ny = game.years[game.round + 1]
      p.prepare(clipOf(ny, nextOrder(game)[0]))
      preloadArt(songsFor(ny, game))
    } else p.prepare(null)
  }, [game])

  useEffect(() => {
    if (game) preloadArt(songsFor(game.years[game.round], game))
  }, [game?.years, game?.round])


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
    if (g.revealed >= g.order.length) return
    const idx = g.order[g.revealed]
    act({ type: 'reveal' })
    playSong(g.years[g.round], idx, revealNext)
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

  function newOrder(year: number, mode: Mode = ref.current?.mode ?? 'classic') {
    return shuffled(mode === 'h2h' ? 2 : songsForMode(year, mode).length)
  }

  const start = (players: string[], avatars: number[] | null, startYear: number, mode: Mode) => {
    // Head to head ignores the start year: its round slots span every year, so a game always has all its rounds.
    const ys = mode === 'h2h' ? yearsFor(mode).slice(0, H2H_ROUNDS) : planYears(yearsFor(mode), startYear)
    const used = new Set<number>()
    const pool = songsForMode(ys[0], mode).map((s) => s.views)
    const pairs = mode === 'h2h' ? ys.map(() => { const p = pickPair(pool, Math.random, used); p.forEach((i) => used.add(i)); return p }) : undefined
    act({ type: 'start', mode, players, ...(avatars ? { avatars } : {}), years: ys, order: newOrder(ys[0], mode), dataVersion: dataVersionFor(mode), ...(pairs ? { pairs } : {}) })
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

  if (!game) {
    return shell(
      null,
        <Setup
          mode={setupMode}
          onMode={setSetupMode}
          h2h={h2h}
          onSecret={toggleH2H}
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

  const year = game.years[game.round]
  const songs = songsFor(year, game)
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
      const done = game.revealed >= game.order.length
      body = (
        <main className="round-main">
          <Board
            year={year}
            songs={songs}
            order={game.order}
            revealed={game.revealed}
            clip={clip}
            unavailable={unavailable}
            animateLast
            onToggle={(i) => toggle(year, i, () => ref.current?.phase === 'reveal' && revealNext())}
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
            order={game.order}
            revealed={game.order.length}
            clip={clip}
            unavailable={unavailable}
            selected={selected}
            onSelect={setSelected}
            onToggle={(i) => toggle(year, i)}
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
                act({ type: 'lock', song: selected, views: songs.map((s) => s.views) })
                setSelected(null)
                // Last pick: the answer comes up and its winner plays by itself (inside this tap, so autoplay is allowed).
                const g = ref.current
                if (g?.phase === 'answer') {
                  playSong(year, topSong(songs), undefined, WINNER_SECONDS, true)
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
          onToggle={(i) => toggle(year, i, undefined, 10)}
          onNext={() => {
            halt()
            const g = ref.current!
            act({ type: 'nextYear', order: nextOrder(g) })
            if (ref.current?.phase === 'reveal') setCount(3)
          }}
        />
      )
      break
    case 'end':
      body = (
        <EndScreen
          game={game}
          onAgain={() => start(game.players, game.avatars ?? null, game.years[0], game.mode ?? 'classic')}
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
          year={year}
          byRound={game.mode === 'h2h'}
          round={game.round}
          totalRounds={game.years.length}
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
    return (
      <div className={'app phase-' + (g?.phase ?? 'setup') + ((g ? g.mode : setupMode) === 'cult' ? ' cult' : '') + (g?.mode === 'h2h' ? ' h2h' : '')}>
        {isSample && <div className="sample-banner">Sample data</div>}
        <div className="screen">{content}</div>
        {g && count != null && (
          <div className={'countdown' + (count === 0 ? ' out' : '')} aria-live="polite">
            <span className={'cd-year' + (g.mode === 'h2h' ? ' cd-round' : '')}>{g.mode === 'h2h' ? `Round ${g.round + 1}` : g.years[g.round]}</span>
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
