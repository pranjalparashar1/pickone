import { artFor, formatViews } from '../data'
import { songId } from '../game/catalog'
import type { RoundResult, Song } from '../types'
import type { ClipState } from '../youtube'
import { Cat, catColor } from './Cat'
import { Icon } from './Icon'

interface Props {
  /** The round's year; absent in head to head, whose songs come from any years. */
  year?: number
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
  /** Answer phase: each player's cat (multiplayer only). */
  avatars?: number[]
  /** Answer phase: the ranking has landed, so losing cards step back. */
  settled?: boolean
  /** Flip the newest card in (reveal phase only). */
  animateLast?: boolean
}

/** A card's clip key: the song's id, so a key always means the same video, in any round of any game. */
export const songKey = (s: Song) => songId(s)

export function Board(p: Props) {
  const { year, songs, order, revealed, clip, unavailable, selected, onSelect, onToggle, result, players, avatars, animateLast, settled } = p
  const total = songs.reduce((a, s) => a + s.views, 0) || 1
  const shares = shareLabels(songs.map((s) => s.views / total))
  const mode = result ? 'answer' : onSelect ? 'pick' : 'reveal'
  return (
    <ol
      className={'board ' + mode + (settled ? ' settled' : '')}
      aria-label={year != null ? `Songs of ${year}` : 'Songs'}
      // phones lay cards out two per row: count the rows that carry a picker tag, so CSS can size the playing card to fit
      style={result ? ({ '--tagrows': new Set(order.flatMap((songIdx, slot) => (result.picks.includes(songIdx) ? [slot >> 1] : []))).size } as React.CSSProperties) : undefined}
    >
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
        const key = songKey(s)
        const live = clip.key === key ? clip.status : 'idle'
        const on = live === 'playing' || live === 'loading'
        const ytLive = live !== 'idle' && live !== 'unavailable' && clip.key === key && clip.source === 'youtube'
        const noClip = unavailable.has(key) || live === 'unavailable'
        const art = artFor(s)
        const win = result?.winners.includes(songIdx)
        const pickers = result && players ? players.flatMap((_, i) => (result.picks[i] === songIdx ? [i] : [])) : []
        // A losing pick keeps its fade but gets a ring (1.5px, +2px per extra picker) in each picker's cat colour.
        const rings = !win && pickers.length ? pickers.map((i, k) => `0 0 0 ${1.5 + k * 2}px ${avatars ? catColor(avatars[i]) : 'var(--sienna)'}`) : null
        const style: Record<string, string> = {}
        if (result) style['--d'] = `${(order.length - slot) * 60}ms`
        if (rings) style['--ring'] = rings.join(', ')
        const label = noClip ? 'Clip unavailable' : on ? 'Pause' : live === 'paused' ? 'Resume' : 'Play clip'
        const cls = ['slot', 'filled', 'live-' + live]
        if (animateLast && slot === revealed - 1) cls.push('flip')
        if (selected === songIdx) cls.push('selected')
        if (win) cls.push('win')
        if (pickers.length) cls.push('picked')
        if (noClip) cls.push('no-clip')
        if (rings) cls.push('ringed')
        if (ytLive) cls.push('live-yt')
        if (live !== 'idle' && clip.key === key && clip.fading) cls.push('fading')
        return (
          <li key={result ? songIdx : slot} className={cls.join(' ')} style={result ? (style as React.CSSProperties) : undefined}>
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
              {!ytLive && (
                <span className={'art-btn' + (on ? ' on' : '')} aria-hidden>
                  <Icon name={on ? 'pause' : 'play'} size={20} />
                </span>
              )}
              {result && <span className="rank">{slot + 1}</span>}
            </button>
            <div className="plaster">
              <div className="txt">
                <span className="title" title={s.title}>
                  {s.title}
                </span>
                {result ? (
                  <span className="views">
                    {/* phones show the rank here, beside the share, so it stays readable however short the art gets */}
                    <span className="rank rank-inline" aria-hidden>
                      {slot + 1}
                    </span>
                    <b>{shares[songIdx]}</b>
                    <span className="raw">{formatViews(s.views)} views</span>
                  </span>
                ) : (
                  s.isFilm && <span className="film">{s.film}</span>
                )}
              </div>
              {ytLive && (on || live === 'paused') && (
                <button className="mini" aria-label={on ? 'Pause' : 'Resume'} onClick={(e) => (e.stopPropagation(), onToggle(songIdx))}>
                  <Icon name={on ? 'pause' : 'play'} size={16} />
                </button>
              )}
              {onSelect && (
                <button className="pick" aria-pressed={selected === songIdx} onClick={(e) => (e.stopPropagation(), onSelect(songIdx))}>
                  <span className="pick-txt">{selected === songIdx ? 'Picked' : 'Pick'}</span>
                  <span className="pick-dot" aria-hidden>
                    <Icon name="check" size={16} />
                  </span>
                </button>
              )}
              {result && (
                <>
                  {pickers.length > 0 && (
                    <div className="pickers">
                      {pickers.map((i) => (
                        <span
                          key={i}
                          className={'pick-chip' + (avatars ? ' has-cat' : '')}
                          style={avatars ? ({ '--cat': catColor(avatars[i]) } as React.CSSProperties) : undefined}
                        >
                          {avatars && <Cat cat={avatars[i]} size={18} />}
                          {players![i]}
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
function share(f: number, extra = 0) {
  const p = f * 100
  const d = (p >= 10 ? 0 : 1) + extra
  return (d ? p.toFixed(d).replace(/\.?0+$/, '') : String(Math.round(p))) + '%'
}

/** Shares for a board: two different view counts never show the same number (17.4% and 17.3%, not 17% twice). */
export function shareLabels(fs: number[]) {
  return fs.map((f, i) => {
    for (let extra = 0; extra < 3; extra++) {
      const l = share(f, extra)
      if (!fs.some((g, j) => j !== i && g !== f && share(g, extra) === l)) return l
    }
    return share(f, 3)
  })
}

