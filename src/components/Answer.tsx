import { formatDate, formatViews, viewsAsOf } from '../data'
import { roundPoints, scores } from '../game'
import type { GameState, Song } from '../types'
import type { ClipState } from '../youtube'
import { songKey } from './Board'

interface Props {
  game: GameState
  songs: Song[]
  clip: ClipState
  onPlay: (song: number) => void
  onNext: () => void
  onEnd: () => void
}

const initial = (name: string) => name.trim().charAt(0).toUpperCase() || '?'

export function Answer({ game, songs, clip, onPlay, onNext, onEnd }: Props) {
  const result = game.results[game.results.length - 1]
  const top = Math.max(...songs.map((s) => s.views))
  const ranked = songs.map((s, i) => ({ s, i })).sort((a, b) => b.s.views - a.s.views)
  const total = scores(game)
  const leaderboard = game.players.map((name, p) => ({ name, p, score: total[p] })).sort((a, b) => b.score - a.score)
  const last = game.round + 1 >= game.years.length

  return (
    <main className="answer">
      <ol className="ranked">
        {ranked.map(({ s, i }, rank) => {
          const pickers = game.players.filter((_, p) => result.picks[p] === i)
          const win = result.winners.includes(i)
          const key = songKey(result.year, i)
          const playing = clip.key === key && clip.status !== 'idle'
          return (
            <li key={i} className={'rank-row' + (win ? ' win' : '')} style={{ animationDelay: `${(ranked.length - rank) * 70}ms` }}>
              <span className="rk">{rank + 1}</span>
              <div className="rk-body">
                <div className="rk-top">
                  <span className="title">{s.title}</span>
                  <span className="views">{formatViews(s.views)}</span>
                </div>
                <div className="bar">
                  <i style={{ width: `${Math.max(2, (s.views / top) * 100)}%` }} />
                </div>
                <div className="rk-meta">
                  <span className="film">{s.isFilm ? s.film : 'Non-film'}</span>
                  <span className="pickers">
                    {pickers.map((n) => (
                      <span key={n} className="pick-chip" title={n}>
                        {initial(n)}
                      </span>
                    ))}
                  </span>
                </div>
              </div>
              <button className={'play' + (playing ? ' on' : '')} aria-label={`Play 10 seconds of ${s.title}`} onClick={() => onPlay(i)}>
                ▶
              </button>
            </li>
          )
        })}
      </ol>

      <section className="card-panel scores">
        <h2>Round {game.round + 1}</h2>
        <ul className="round-scores">
          {game.players.map((name, p) => {
            const pts = roundPoints(result, p)
            return (
              <li key={p} className={pts ? 'got' : ''}>
                <span>{name}</span>
                <span className="pick-of">{songs[result.picks[p]].title}</span>
                <b>{pts ? '+1' : '0'}</b>
              </li>
            )
          })}
        </ul>
        <h2>Leaderboard</h2>
        <ol className="leader">
          {leaderboard.map((l) => (
            <li key={l.p}>
              <span>{l.name}</span>
              <b>{l.score}</b>
            </li>
          ))}
        </ol>
        <p className="fine">Views as of {formatDate(viewsAsOf)}. Songs within 1% of the top count as correct. ▶ plays 10 seconds.</p>
      </section>

      <footer className="actions">
        <button className="btn ghost" onClick={onEnd}>
          End game
        </button>
        <button className="btn primary" onClick={onNext}>
          {last ? 'Finish' : `Next year · ${game.years[game.round + 1]}`}
        </button>
      </footer>
    </main>
  )
}
