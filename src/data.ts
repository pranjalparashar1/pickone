import type { Mode, Song } from './types'

// data/songs.json is the real, API-sourced snapshot. Until it exists, the app
// falls back to data/songs.sample.json, which is made up and clearly labelled.
const real = import.meta.glob<Song[]>('../data/songs.json', { eager: true, import: 'default' })
const sample = import.meta.glob<Song[]>('../data/songs.sample.json', { eager: true, import: 'default' })

const all: Song[] = Object.values(real)[0] ?? Object.values(sample)[0] ?? []

export const isSample = all.length > 0 && all.some((s) => s.sample)

// Cult classic mode: ten cult classics per year, 1997-2014 (data/cult/songs.json, built by `pipeline.ts cult`).
const cultAll: Song[] = Object.values(import.meta.glob<Song[]>('../data/cult/songs.json', { eager: true, import: 'default' }))[0] ?? []

function byYear(list: Song[]) {
  const m = new Map<number, Song[]>()
  for (const s of list) m.set(s.year, [...(m.get(s.year) ?? []), s])
  for (const l of m.values()) l.sort((a, b) => b.views - a.views)
  return m
}
const maps: Record<Mode, Map<number, Song[]>> = {
  classic: byYear(all),
  cult: byYear(isSample ? [] : cultAll),
  // Head to head: one round per year of the game, but each pair comes from the whole pool below.
  h2h: byYear(isSample ? all : [...all, ...cultAll]),
}
/** Head to head draws its pairs from every song of every year (top 10s plus cult classics), most views first. */
const h2hPool = [...maps.h2h.values()].flat().sort((a, b) => b.views - a.views)

export const yearsFor = (mode: Mode) => [...maps[mode].keys()].sort((a, b) => a - b)
export const years = yearsFor('classic')
/** Modes shown on the start screen (cult needs the real dataset). Head to head is hidden: 5 taps on the logo show it. */
export const modes: Mode[] = (['classic', 'cult'] as const).filter((m) => maps[m].size > 0)

export function songsFor(year: number, mode: Mode = 'classic'): Song[] {
  return mode === 'h2h' ? h2hPool : maps[mode].get(year) ?? []
}

export const viewsAsOf = all[0]?.viewsAsOf ?? ''
export const dataVersion = `${viewsAsOf}:${all.length}:${isSample ? 'sample' : 'real'}`
/** A saved game resumes only on the same data it started with. */
export const dataVersionFor = (mode: Mode) => mode === 'cult' ? `cult:${cultAll[0]?.viewsAsOf ?? ''}:${cultAll.length}` : mode === 'h2h' ? `h2h2:${dataVersion}:${cultAll.length}` : dataVersion

export function formatDate(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso + 'T00:00:00Z')
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export function formatViews(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace(/\.0$/, '') + 'M'
  if (n >= 1e3) return Math.round(n / 1e3) + 'K'
  return String(n)
}

// Poster per film from Wikipedia (scripts/posters.mjs); otherwise the YouTube
// thumbnail of the clip's own video.
const posters = Object.values(import.meta.glob<Record<string, string>>('../data/posters.json', { eager: true, import: 'default' }))[0] ?? {}

export function artFor(s: Song): { src: string; poster: boolean } | null {
  if (s.isFilm && s.film) {
    const p = posters[`${s.film}|${s.year}`]
    if (p) return { src: p, poster: true }
  }
  return s.videoId ? { src: `https://i.ytimg.com/vi/${s.videoId}/hqdefault.jpg`, poster: false } : null
}

/** Preload artwork so cards flip in with their picture already decoded. */
export function preloadArt(list: Song[]) {
  for (const s of list) {
    const art = artFor(s)
    if (!art) continue
    const img = new Image()
    img.decoding = 'async'
    img.src = art.src
  }
}
