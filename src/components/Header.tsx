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
      <span className="year" aria-label={`Year ${year}, round ${round + 1} of ${totalRounds}`} title={`Round ${round + 1} of ${totalRounds}`}>
        {year}
      </span>
      <ul className="strip" aria-label="Scores">
        {players.map((p, i) => (
          <li key={i} title={p}>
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
