import { useState } from 'react'
import { years } from '../data'
import { loadNames } from '../storage'
import type { GameState } from '../types'
import { Icon } from './Icon'

export const MAX_PLAYERS = 8
const LENGTHS: { label: string; count: number | null; tip: string }[] = [
  { label: 'All', count: null, tip: 'Every year from the start year. End any time.' },
  { label: '10', count: 10, tip: '10 years' },
  { label: '5', count: 5, tip: '5 years' },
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

  const count = LENGTHS[lengthIdx].count

  if (years.length === 0) {
    return (
      <main className="setup">
        <Logo />
        <p>No song data found. Add data/songs.json (see README).</p>
      </main>
    )
  }

  return (
    <main className="setup">
      <header className="setup-head">
        <Logo />
      </header>

      {saved && (
        <div className="resume row">
          <button className="btn primary" onClick={onResume} title={saved.players.join(', ')}>
            Resume {saved.years[saved.round]}
          </button>
          <button className="btn ghost" onClick={onDiscard}>
            New game
          </button>
        </div>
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
              <Icon name="minus" />
            </button>
            <output aria-live="polite">{names.length}</output>
            <button type="button" className="btn round" aria-label="More players" onClick={() => setCount(names.length + 1)} disabled={names.length >= MAX_PLAYERS}>
              <Icon name="plus" />
            </button>
          </div>
        </div>

        {names.length > 1 && (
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
        )}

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
          <span className="label">Years</span>
          <div className="chips" role="radiogroup" aria-label="Number of years">
            {LENGTHS.map((l, i) => (
              <button
                type="button"
                key={l.label}
                role="radio"
                aria-checked={i === lengthIdx}
                className={'chip' + (i === lengthIdx ? ' on' : '')}
                title={l.tip}
                onClick={() => setLengthIdx(i)}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>

        <button type="submit" className="btn primary big">
          Start
        </button>
      </form>

    </main>
  )
}

export function Logo() {
  return (
    <h1 className="logo" aria-label="pickone">
      pick<span>one</span>
    </h1>
  )
}
