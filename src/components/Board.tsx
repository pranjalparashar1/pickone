import { artFor, formatViews } from '../data'
import type { RoundResult, Song } from '../types'
import type { ClipState } from '../youtube'
import { Icon } from './Icon'

interface Props {
  year: number
  songs: Song[]
  /** Song index shown in each slot, in slot order. */
  order: number[]
  revealed: number
  clip: ClipState
  unavailable: Set<string>
  onToggle: (song: number) => void
  /** Pick phase. */
  selected?: number | null
  onSelect?: (song: number) => void
  /** Answer phase: cards are ranked by views. */
  result?: RoundResult
  players?: string[]
  /** Answer phase: the ranking has landed, so losing cards step back. */
  settled?: boolean
  /** Flip the newest card in (reveal phase only). */
  animateLast?: boolean
}

export const songKey = (year: number, i: number) => `${year}:${i}`

export function Board(p: Props) {
  const { year, songs, order, revealed, clip, unavailable, selected, onSelect, onToggle, result, players, animateLast, settled } = p
  const total = songs.reduce((a, s) => a + s.views, 0) || 1
  const mode = result ? 'answer' : onSelect ? 'pick' : 'reveal'
  return (
    <ol className={'board ' + mode + (settled ? ' settled' : '')} aria-label={`Songs of ${year}`}>
      {order.map((songIdx, slot) => {
        if (slot >= revealed) {
          return (
            <li key={slot} className="slot empty" aria-label="Not revealed yet">
              <div className="art" />
              <div className="plaster" />
            </li>
          )
        }
        const s = songs[songIdx]
        const key = songKey(year, songIdx)
        const live = clip.key === key ? clip.status : 'idle'
        const on = live === 'playing' || live === 'loading'
        const noClip = unavailable.has(key) || live === 'unavailable'
        const art = artFor(s)
        const win = result?.winners.includes(songIdx)
        const pickers = result && players ? players.filter((_, i) => result.picks[i] === songIdx) : []
        const label = noClip ? 'Clip unavailable' : on ? 'Pause' : live === 'paused' ? 'Resume' : 'Play clip'
        const cls = ['slot', 'filled', 'live-' + live]
        if (animateLast && slot === revealed - 1) cls.push('flip')
        if (selected === songIdx) cls.push('selected')
        if (win) cls.push('win')
        if (pickers.length) cls.push('picked')
        if (noClip) cls.push('no-clip')
        return (
          <li key={result ? songIdx : slot} className={cls.join(' ')} style={result ? ({ '--d': `${(order.length - slot) * 60}ms` } as React.CSSProperties) : undefined}>
            <button
              className="art"
              data-art={key}
              aria-label={`${label}: ${s.title}`}
              title={label}
              onClick={(e) => {
                e.stopPropagation()
                if (!noClip) onToggle(songIdx)
              }}
            >
              {art && (
                <img
                  src={art.src}
                  alt=""
                  className={art.poster ? 'poster' : 'thumb'}
                  draggable={false}
                  onError={(e) => {
                    // A poster that fails to load falls back to the clip's YouTube thumbnail.
                    const img = e.currentTarget
                    if (img.className === 'poster' && s.videoId) {
                      img.className = 'thumb'
                      img.src = `https://i.ytimg.com/vi/${s.videoId}/hqdefault.jpg`
                    }
                  }}
                />
              )}
              <span className="art-btn" aria-hidden>
                {on ? <Eq /> : <Icon name="play" size={22} />}
              </span>
              {result && <span className="rank">{slot + 1}</span>}
            </button>
            <div className="plaster">
              <div className="txt">
                <span className="title" title={s.title}>
                  {s.title}
                </span>
                {result ? (
                  <span className="views">
                    <b>{share(s.views / total)}</b>
                    <span className="raw">{formatViews(s.views)} views</span>
                  </span>
                ) : (
                  s.isFilm && <span className="film">{s.film}</span>
                )}
              </div>
              {(on || live === 'paused') && (
                <button className="mini" aria-label={on ? 'Pause' : 'Resume'} onClick={(e) => (e.stopPropagation(), onToggle(songIdx))}>
                  <Icon name={on ? 'pause' : 'play'} size={16} />
                </button>
              )}
              {onSelect && (
                <button className="pick" aria-pressed={selected === songIdx} onClick={(e) => (e.stopPropagation(), onSelect(songIdx))}>
                  {selected === songIdx ? 'Picked' : 'Pick'}
                </button>
              )}
              {result && (
                <>
                  {pickers.length > 0 && (
                    <div className="pickers">
                      {pickers.map((n, k) => (
                        <span key={k} className="pick-chip">
                          {n}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** Share of the year's total views: 34%, 4.2%, 0.8%. */
function share(f: number) {
  const p = f * 100
  return (p >= 10 ? Math.round(p) : p.toFixed(1).replace(/\.0$/, '')) + '%'
}

function Eq() {
  return (
    <span className="eq">
      <i />
      <i />
      <i />
    </span>
  )
}
