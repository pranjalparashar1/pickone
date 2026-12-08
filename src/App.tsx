import { useCallback, useEffect, useRef, useState } from 'react'
import { Answer } from './components/Answer'
import { Board, songKey } from './components/Board'
import { EndScreen } from './components/EndScreen'
import { Header } from './components/Header'
import { Setup } from './components/Setup'
import { dataVersion, isSample, songsFor, years as allYears } from './data'
import { type Action, planYears, reduce, scores, shuffled } from './game'
import { loadGame, saveGame, saveNames } from './storage'
import type { GameState } from './types'
import { CLIP_SECONDS, ClipPlayer, type ClipState } from './youtube'

const IDLE: ClipState = { key: null, status: 'idle' }

export default function App() {
  const [saved, setSaved] = useState(() => loadGame(dataVersion))
  const [game, setGame] = useState<GameState | null>(null)
  const ref = useRef<GameState | null>(null)
  const [needsTap, setNeedsTap] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  const [unavailable, setUnavailable] = useState<Set<string>>(() => new Set())

  // --- clip player -------------------------------------------------------
  const dockRef = useRef<HTMLDivElement>(null)
  const playerRef = useRef<ClipPlayer | null>(null)
  const [clip, setClip] = useState<ClipState>(IDLE)
  useEffect(() => {
    if (!playerRef.current && dockRef.current) playerRef.current = new ClipPlayer(dockRef.current)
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

  const playSong = useCallback((year: number, idx: number, onEnd?: () => void, seconds = CLIP_SECONDS) => {
    const s = songsFor(year)[idx]
    playerRef.current?.play(songKey(year, idx), s.videoId, s.clipStart, onEnd, seconds)
  }, [])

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

  const halt = () => playerRef.current?.halt()

  const newOrder = (year: number) => shuffled(songsFor(year).length)

  const start = (players: string[], startYear: number, count: number | null) => {
    saveNames(players)
    const ys = planYears(allYears, startYear, count)
    act({ type: 'start', players, years: ys, order: newOrder(ys[0]), dataVersion })
    setSaved(null)
    setUnavailable(new Set())
    revealNext() // inside the tap, so it unlocks audio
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
  const songs = songsFor(year)
  const sc = scores(game)
  const endGame = () => {
    halt()
    act({ type: 'end' })
  }

  let body
  switch (game.phase) {
    case 'reveal': {
      const done = game.revealed >= game.order.length
      body = (
        <main
          className="round-main"
          onClick={() => {
            if (done || needsTap) return
            halt()
            revealNext()
          }}
        >
          <Board
            year={year}
            songs={songs}
            order={game.order}
            revealed={game.revealed}
            clip={clip}
            unavailable={unavailable}
            animateLast
            onPlay={(i) => playSong(year, i, () => ref.current?.phase === 'reveal' && revealNext())}
          />
          <footer className="actions">
            {needsTap ? (
              <button className="btn primary big" onClick={(e) => (e.stopPropagation(), revealNext())}>
                {game.revealed ? 'Continue' : 'Start round'}
              </button>
            ) : done ? (
              <button
                className="btn primary big"
                onClick={(e) => {
                  e.stopPropagation()
                  halt()
                  act({ type: 'startPredictions' })
                }}
              >
                Everyone ready? Start predictions
              </button>
            ) : (
              <button className="btn ghost" onClick={(e) => (e.stopPropagation(), halt(), revealNext())}>
                Next ›<span className="hint"> or tap anywhere</span>
              </button>
            )}
          </footer>
        </main>
      )
      break
    }
    case 'handoff': {
      const name = game.players[game.picker]
      body = (
        <main className="handoff">
          <p className="kicker">
            Prediction {game.picker + 1} of {game.players.length}
          </p>
          <h1 className="logo">
            Pass to <span>{name}</span>
          </h1>
          <p className="tagline">Which {year} song has the most YouTube views today?</p>
          <button
            className="btn primary big"
            onClick={() => {
              setSelected(null)
              act({ type: 'showPicker' })
            }}
          >
            I'm {name}, show me
          </button>
        </main>
      )
      break
    }
    case 'pick': {
      const name = game.players[game.picker]
      body = (
        <main className="round-main">
          <p className="pick-prompt">
            <b>{name}</b>, pick the most-viewed song of {year}
          </p>
          <Board
            year={year}
            songs={songs}
            order={game.order}
            revealed={game.order.length}
            clip={clip}
            unavailable={unavailable}
            selected={selected}
            onSelect={setSelected}
            onPlay={(i) => playSong(year, i)}
          />
          <footer className="actions">
            <button
              className="btn primary big"
              disabled={selected == null}
              onClick={() => {
                if (selected == null) return
                halt()
                act({ type: 'lock', song: selected, views: songs.map((s) => s.views) })
                setSelected(null)
              }}
            >
              {selected == null ? 'Tap a song' : `Lock in “${songs[selected].title}”`}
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
          onPlay={(i) => playSong(year, i, undefined, 10)}
          onNext={() => {
            halt()
            const g = ref.current!
            const ny = g.years[g.round + 1]
            act({ type: 'nextYear', order: ny ? newOrder(ny) : [] })
            revealNext()
          }}
          onEnd={endGame}
        />
      )
      break
    case 'end':
      body = (
        <EndScreen
          game={game}
          onAgain={() => start(game.players, game.years[0], game.years.length)}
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
      {game.phase !== 'end' && game.phase !== 'handoff' && (
        <Header year={year} round={game.round} totalRounds={game.years.length} players={game.players} scores={sc} onEnd={endGame} />
      )}
      {body}
    </>,
  )

  // One stable tree so the YouTube player's mount point never remounts.
  function shell(g: GameState | null, content: React.ReactNode) {
    return (
      <div className={'app phase-' + (g?.phase ?? 'setup')}>
        {isSample && <div className="sample-banner">Sample data · made-up titles and view counts</div>}
        <div className="screen">{content}</div>
        <Dock dockRef={dockRef} clip={clip} />
      </div>
    )
  }
}

function Dock({ dockRef, clip }: { dockRef: React.RefObject<HTMLDivElement | null>; clip: ClipState }) {
  const visible = clip.status === 'loading' || clip.status === 'playing'
  return <div ref={dockRef} className={'dock' + (visible ? ' show' : '')} aria-hidden={!visible} />
}
