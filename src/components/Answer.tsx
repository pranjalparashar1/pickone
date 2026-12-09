import { formatViews } from '../data'
import type { GameState, Song } from '../types'
import type { ClipState } from '../youtube'
import { songKey } from './Board'
import { Icon } from './Icon'

interface Props {
  game: GameState
  songs: Song[]
  clip: ClipState
  onPlay: (song: number) => void
  onNext: () => void
}


export function Answer({ game, songs, clip, onPlay, onNext }: Props) {
  const result = game.results[game.results.length - 1]
  const top = Math.max(...songs.map((s) => s.views))
  const ranked = songs.map((s, i) => ({ s, i })).sort((a, b) => b.s.views - a.s.views)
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
                {pickers.length > 0 && (
                  <div className="pickers">
                    {pickers.map((n, k) => (
                      <span key={k} className="pick-chip">
                        {n}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <button className={'play' + (playing ? ' on' : '')} aria-label={`Play 10 seconds of ${s.title}`} title="Play 10 seconds" onClick={() => onPlay(i)}>
                <Icon name="play" size={16} />
              </button>
            </li>
          )
        })}
      </ol>


      <footer className="actions">
        <button className="btn primary" onClick={onNext}>
          {last ? 'Finish' : `Next · ${game.years[game.round + 1]}`}
        </button>
      </footer>
    </main>
  )
}
