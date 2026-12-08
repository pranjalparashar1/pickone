import { useState } from 'react'
import { formatDate, isSample, viewsAsOf, years } from '../data'
import { loadNames } from '../storage'
import type { GameState } from '../types'

export const MAX_PLAYERS = 8
const LENGTHS: { label: string; count: number | null }[] = [
  { label: 'Play on (stop any time)', count: null },
  { label: '10 years', count: 10 },
  { label: '5 years', count: 5 },
]

interface Props {
  saved: GameState | null
  onResume: () => void
  onDiscard: () => void
  onStart: (players: string[], startYear: number, count: number | null) => void
}

export function Setup({ saved, onResume, onDiscard, onStart }: Props) {
  const [names, setNames] = useState<string[]>(() => {
    const n = loadNames()
    return n.length ? n : ['Player 1', 'Player 2']
  })
  const [startYear, setStartYear] = useState(years[0] ?? 1980)
  const [lengthIdx, setLengthIdx] = useState(0)

  const setCount = (c: number) => {
    const n = Math.max(1, Math.min(MAX_PLAYERS, c))
    setNames((prev) => Array.from({ length: n }, (_, i) => prev[i] ?? `Player ${i + 1}`))
  }

  const remaining = years.filter((y) => y >= startYear).length
  const count = LENGTHS[lengthIdx].count
  const rounds = count == null ? remaining : Math.min(count, remaining)

  if (years.length === 0) {
    return (
      <main className="setup">
        <h1 className="logo">Save One</h1>
        <p>No song data found. Add data/songs.json (see README).</p>
      </main>
    )
  }

  return (
    <main className="setup">
      <header className="setup-head">
        <p className="kicker">Hindi songs · {years[0]}–{years[years.length - 1]}</p>
        <h1 className="logo">
          Save <span>One</span>
        </h1>
        <p className="tagline">Hear the year's top songs. Guess which one India still plays the most.</p>
      </header>

      {saved && (
        <section className="resume card-panel">
          <p>
            <strong>Resume game?</strong> {saved.players.join(', ')} · year {saved.years[saved.round]}
          </p>
          <div className="row">
            <button className="btn primary" onClick={onResume}>
              Resume
            </button>
            <button className="btn ghost" onClick={onDiscard}>
              New game
            </button>
          </div>
        </section>
      )}

      <form
        className="card-panel setup-form"
        onSubmit={(e) => {
          e.preventDefault()
          onStart(
            names.map((n, i) => n.trim() || `Player ${i + 1}`),
            startYear,
            count,
          )
        }}
      >
        <div className="field">
          <span className="label">Players</span>
          <div className="stepper">
            <button type="button" className="btn round" aria-label="Fewer players" onClick={() => setCount(names.length - 1)} disabled={names.length <= 1}>
              −
            </button>
            <output aria-live="polite">{names.length}</output>
            <button type="button" className="btn round" aria-label="More players" onClick={() => setCount(names.length + 1)} disabled={names.length >= MAX_PLAYERS}>
              +
            </button>
          </div>
        </div>

        <div className="names">
          {names.map((n, i) => (
            <input
              key={i}
              aria-label={`Name of player ${i + 1}`}
              value={n}
              maxLength={16}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setNames((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}
            />
          ))}
        </div>

        <label className="field">
          <span className="label">Start year</span>
          <select value={startYear} onChange={(e) => setStartYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>

        <div className="field">
          <span className="label">Length</span>
          <div className="chips" role="radiogroup" aria-label="Game length">
            {LENGTHS.map((l, i) => (
              <button
                type="button"
                key={l.label}
                role="radio"
                aria-checked={i === lengthIdx}
                className={'chip' + (i === lengthIdx ? ' on' : '')}
                onClick={() => setLengthIdx(i)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>

        <button type="submit" className="btn primary big">
          Start · {rounds} {rounds === 1 ? 'round' : 'rounds'}
        </button>
      </form>

      <p className="fine">
        {isSample ? 'Sample data: titles and view counts are made up for testing. ' : ''}
        {viewsAsOf && `Views as of ${formatDate(viewsAsOf)}.`} Clips play from the official YouTube uploads.
      </p>
    </main>
  )
}
