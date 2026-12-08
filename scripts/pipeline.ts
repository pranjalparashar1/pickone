#!/usr/bin/env node
// Data pipeline for data/songs.json. Every view count and video id comes from
// the YouTube Data API v3. Nothing here guesses or invents them.
//
//   YOUTUBE_API_KEY=... node scripts/pipeline.ts resolve 1995 [1996 ...] [--force] [--budget 9000]
//     Reads data/candidates/<year>.json, searches YouTube for each candidate and
//     writes data/review/<year>.json: the best match plus alternatives, with
//     "approved": false. A person then checks each match, fixes wrong ones
//     (swap videoId to an alternative or paste one), sets clipStart, and sets
//     "approved": true.
//
//   YOUTUBE_API_KEY=... node scripts/pipeline.ts snapshot [--top 10] [--as-of 2027-01-01] [--include-unreviewed]
//     Fetches fresh view counts for every approved song in ONE run (one
//     snapshot date for the whole dataset), keeps the top N per year and writes
//     data/songs.json plus a frozen copy in data/snapshots/.
//
// Quota: search.list = 100 units, videos.list = 1 unit per 50 ids. The default
// daily quota is 10,000 units, so `resolve` stops at --budget and can be
// re-run the next day; finished candidates are skipped.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const DATA = join(ROOT, 'data')
const API = 'https://www.googleapis.com/youtube/v3'
// Placeholder until a person sets the hook by ear: most songs are past the intro by 1:00.
const DEFAULT_CLIP_START = 60

interface Candidate {
  title: string
  film: string | null
  isFilm: boolean
  singers: string[]
  composer?: string | null
  /** Optional custom search query. */
  query?: string
  /** Optional shorter title to match against upload titles (e.g. the hook line uploads use). */
  matchTitle?: string
  /** Optional: a video id found by hand; skips the search. */
  videoId?: string
  clipStart?: number
}

interface VideoInfo {
  videoId: string
  title: string
  channel: string
  views: number
  embeddable: boolean
}

interface ReviewEntry extends Candidate {
  year: number
  videoId: string | null
  channel: string | null
  videoTitle: string | null
  /** Views when resolved, for review only. The snapshot refetches them. */
  viewsAtResolve: number | null
  alternatives: VideoInfo[]
  clipStart: number | undefined
  approved: boolean
  note?: string
}

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt
}
const key = process.env.YOUTUBE_API_KEY
let units = 0

async function api(path: string, params: Record<string, string>, cost: number) {
  if (!key) throw new Error('Set YOUTUBE_API_KEY')
  const url = `${API}/${path}?${new URLSearchParams({ ...params, key })}`
  const res = await fetch(url)
  units += cost
  if (!res.ok) throw new Error(`${path} ${res.status}: ${await res.text()}`)
  return res.json() as Promise<any>
}

async function videos(ids: string[]): Promise<VideoInfo[]> {
  const out: VideoInfo[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const j = await api('videos', { part: 'snippet,statistics,status', id: ids.slice(i, i + 50).join(','), maxResults: '50' }, 1)
    for (const v of j.items ?? []) {
      out.push({
        videoId: v.id,
        title: v.snippet.title,
        channel: v.snippet.channelTitle,
        views: Number(v.statistics.viewCount ?? 0),
        embeddable: v.status?.embeddable !== false,
      })
    }
  }
  return out
}

// Uploads that are not "the song itself".
const NOT_THE_SONG = /\b(cover|remix|reprise|lofi|lo-fi|slowed|reverb|karaoke|instrumental|jukebox|mashup|unplugged|8d|ringtone|status|whatsapp|dj\b|full album|all songs|nonstop|non-stop|medley)\b/i

// Channels that put out official Hindi film and music uploads.
const OFFICIAL = /^(T-Series|Saregama Music|Zee Music Company|Sony Music India|Tips Official|Tips Music|YRF|Venus|Venus Movies|Universal Music India|Ishtar Music|Eros Now Music|Shemaroo Filmi Gaane|Shemaroo|Times Music|Speed Records|Saregama Hindi|Rajshri|Goldmines Gaane Sune Ansune|Pen Movies|Bollywood Classics|90's Gaane|Saregama Ghazal|Saregama Bollywood Classics)$/i

const norm = (t: string) =>
  t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(h)\b/g, '').replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/\s+/g, ' ').trim()

/** Share of the candidate title's words found in the video title. */
function titleMatch(c: Candidate, v: VideoInfo) {
  const words = norm(c.matchTitle ?? c.title).split(' ').filter((w) => w.length > 1)
  const hay = ' ' + norm(v.title) + ' '
  return words.filter((w) => hay.includes(' ' + w) || hay.includes(w + ' ')).length / Math.max(1, words.length)
}

function plausible(c: Candidate, v: VideoInfo) {
  if (!v.embeddable) return false
  const extra = v.title.match(NOT_THE_SONG)
  if (extra && !NOT_THE_SONG.test(c.title)) return false
  if (/\b(revibe|recreat|cover|female version|unplugged|new|remake|2\.0)\b/i.test(v.title) && !/\bnew\b/i.test(c.title)) return false
  if (titleMatch(c, v) < 0.75) return false
  // For film songs the film name should appear too (catches same-title songs from other films).
  if (c.isFilm && c.film && titleMatch({ ...c, title: c.film, matchTitle: undefined }, v) < 0.5) return false
  return true
}

/** Highest-viewed plausible upload, preferring official channels. */
function pick(c: Candidate, found: VideoInfo[]) {
  const ok = found.filter((v) => plausible(c, v))
  return ok.find((v) => OFFICIAL.test(v.channel.trim())) ?? ok[0]
}

const readJson = <T,>(p: string, d: T): T => (existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : d)
const writeJson = (p: string, v: unknown) => writeFileSync(p, JSON.stringify(v, null, 2) + '\n')

async function resolve(years: number[]) {
  const budget = Number(opt('budget', '9000'))
  mkdirSync(join(DATA, 'review'), { recursive: true })
  for (const year of years) {
    const cands = readJson<Candidate[]>(join(DATA, 'candidates', `${year}.json`), [])
    if (!cands.length) {
      console.warn(`No candidates for ${year}`)
      continue
    }
    const reviewPath = join(DATA, 'review', `${year}.json`)
    const review = readJson<ReviewEntry[]>(reviewPath, [])
    const done = new Map(review.map((r) => [`${r.title}|${r.film}`, r]))
    for (const c of cands) {
      const id = `${c.title}|${c.film}`
      if (done.has(id) && done.get(id)!.videoId && !flag('force')) continue
      if (units + 101 > budget) {
        writeJson(reviewPath, [...done.values()])
        console.log(`Stopped at quota budget (${units} units). Re-run to continue.`)
        return
      }
      let found: VideoInfo[]
      if (c.videoId) {
        found = await videos([c.videoId])
      } else {
        const q = c.query ?? [c.title, c.film ?? '', c.isFilm ? 'song' : c.singers[0] ?? '', 'video'].join(' ').trim()
        const s = await api('search', { part: 'id', type: 'video', q, maxResults: '10', regionCode: 'IN', relevanceLanguage: 'hi' }, 100)
        found = await videos((s.items ?? []).map((it: any) => it.id.videoId).filter(Boolean))
      }
      found.sort((a, b) => b.views - a.views)
      const best = c.videoId ? found[0] : pick(c, found)
      const prev = done.get(id)
      done.set(id, {
        ...c,
        year,
        videoId: best?.videoId ?? null,
        channel: best?.channel ?? null,
        videoTitle: best?.title ?? null,
        viewsAtResolve: best?.views ?? null,
        alternatives: found.filter((v) => v !== best).slice(0, 5),
        clipStart: prev?.clipStart ?? c.clipStart,
        approved: false,
        note: !best
          ? 'No plausible upload found. Paste a videoId by hand.'
          : OFFICIAL.test(best.channel.trim()) ? undefined : `Not a known official channel (${best.channel}). Check it.`,
      })
      console.log(`${year}  ${c.title.padEnd(36)} → ${best ? `${best.views.toLocaleString()}  ${best.title} [${best.channel}]` : 'NOT FOUND'}`)
    }
    const all = [...done.values()].sort((a, b) => (b.viewsAtResolve ?? 0) - (a.viewsAtResolve ?? 0))
    writeJson(reviewPath, all)
    console.log(`Wrote ${reviewPath} (${all.length} songs). ${units} quota units used so far.`)
  }
}

async function snapshot() {
  const top = Number(opt('top', '10'))
  const asOf = opt('as-of', new Date().toISOString().slice(0, 10))
  const includeUnreviewed = flag('include-unreviewed')
  const dir = join(DATA, 'review')
  const entries: ReviewEntry[] = readdirSync(dir)
    .filter((f) => /^\d{4}\.json$/.test(f))
    .flatMap((f) => readJson<ReviewEntry[]>(join(dir, f), []))
  const usable = entries.filter((e) => e.videoId && (e.approved || includeUnreviewed))
  const skipped = entries.length - usable.length
  if (skipped) console.warn(`Skipping ${skipped} songs that are not approved or have no videoId.`)
  const stats = new Map((await videos(usable.map((e) => e.videoId!))).map((v) => [v.videoId, v]))
  const byYear = new Map<number, any[]>()
  for (const e of usable) {
    const v = stats.get(e.videoId!)
    if (!v) {
      console.warn(`Video gone: ${e.year} ${e.title} (${e.videoId})`)
      continue
    }
    if (e.clipStart == null) console.warn(`No clipStart yet: ${e.year} ${e.title}. Using ${DEFAULT_CLIP_START}s.`)
    const rec = {
      year: e.year,
      title: e.title,
      film: e.film,
      isFilm: e.isFilm,
      singers: e.singers,
      composer: e.composer ?? null,
      videoId: v.videoId,
      channel: v.channel,
      views: v.views,
      viewsAsOf: asOf,
      clipStart: e.clipStart ?? DEFAULT_CLIP_START,
    }
    byYear.set(e.year, [...(byYear.get(e.year) ?? []), rec])
  }
  const songs = [...byYear.keys()]
    .sort((a, b) => a - b)
    .flatMap((y) => {
      const list = byYear.get(y)!.sort((a, b) => b.views - a.views)
      if (list.length < top) console.warn(`${y}: only ${list.length} songs, wanted ${top}.`)
      return list.slice(0, top)
    })
  mkdirSync(join(DATA, 'snapshots'), { recursive: true })
  writeJson(join(DATA, 'songs.json'), songs)
  writeJson(join(DATA, 'snapshots', `songs-${asOf}.json`), songs)
  console.log(`Wrote data/songs.json: ${songs.length} songs, ${byYear.size} years, views as of ${asOf}. ${units} quota units.`)
}

const [cmd, ...rest] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.match(/^--(budget|top|as-of)$/))
if (cmd === 'resolve') await resolve(rest.map(Number).filter(Boolean))
else if (cmd === 'snapshot') await snapshot()
else console.log('Usage: node scripts/pipeline.ts resolve <year...> | snapshot   (see header of this file)')
