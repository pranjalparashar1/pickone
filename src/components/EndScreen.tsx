import { endStats } from '../game'
import type { GameState } from '../types'

interface Props {
  game: GameState
  onAgain: () => void
  onSetup: () => void
}

export function EndScreen({ game, onAgain, onSetup }: Props) {
  const st = endStats(game)
  return (
    <main className="end">
      <p className="kicker">Final</p>
      {st.winners.length ? (
        <h1 className="logo">
          {st.winners.join(' & ')} <span>{st.winners.length > 1 ? 'win' : 'wins'}</span>
        </h1>
      ) : (
        <h1 className="logo">{game.results.length ? <>Nobody <span>scored</span></> : 'No rounds played'}</h1>
      )}
      {st.range && (
        <p className="tagline">
          {st.range[0] === st.range[1] ? st.range[0] : `${st.range[0]}–${st.range[1]}`} · {game.results.length}{' '}
          {game.results.length === 1 ? 'round' : 'rounds'}
        </p>
      )}
      <ol className="card-panel leader final">
        {st.players.map((p, i) => (
          <li key={i}>
            <span>{p.name}</span>
            <small>
              {p.correct}/{game.results.length} correct
            </small>
            <b>{p.score}</b>
          </li>
        ))}
      </ol>
      {st.hardest && game.results.length > 1 && (
        <p className="hardest">
          Hardest year: <b>{st.hardest.year}</b> ({st.hardest.correct} of {game.players.length} got it)
        </p>
      )}
      <div className="actions">
        <button className="btn ghost" onClick={onSetup}>
          New setup
        </button>
        <button className="btn primary" onClick={onAgain}>
          Play again
        </button>
      </div>
    </main>
  )
}
