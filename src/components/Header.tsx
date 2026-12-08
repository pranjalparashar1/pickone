import { useState } from 'react'

interface Props {
  year: number
  round: number
  totalRounds: number
  players: string[]
  scores: number[]
  onEnd: () => void
}

export function Header({ year, round, totalRounds, players, scores, onEnd }: Props) {
  const [confirm, setConfirm] = useState(false)
  return (
    <header className="game-head">
      <div className="year-wrap">
        <span className="year" aria-label={`Year ${year}`}>
          {year}
        </span>
        <span className="round">
          Round {round + 1}
          <small> of {totalRounds}</small>
        </span>
      </div>
      <ul className="strip" aria-label="Scores">
        {players.map((p, i) => (
          <li key={i}>
            <span className="pn">{p}</span>
            <b>{scores[i]}</b>
          </li>
        ))}
      </ul>
      <button
        className={'btn tiny' + (confirm ? ' danger' : ' ghost')}
        onClick={() => (confirm ? onEnd() : setConfirm(true))}
        onBlur={() => setConfirm(false)}
      >
        {confirm ? 'Yes, end' : 'End'}
      </button>
    </header>
  )
}
