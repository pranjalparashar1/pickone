// Fetches each candidate film's soundtrack track list from English Wikipedia
// and writes data/tracklists/<year>.json:
//   { "<film>": { page, tracks: [{ title, singers }] } }
// The resolver uses these as the real song names, so upload titles that put a
// singer or lyricist where the song name goes no longer leak into the game, and
// tracks with no upload found are listed for searching.
// Run: node scripts/tracklists.mjs [year...] [--refresh]   (needs en.wikipedia.org; no key)
// --refresh re-fetches films that already have a track list (track lists fetched before the Dec 2026
// parser fix have cut-off singer names and song titles).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const API = 'https://en.wikipedia.org/w/api.php'
const UA = { 'User-Agent': 'pickone-tracklists/1.0 (non-commercial party game)' }
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))

async function call(params) {
  const q = new URLSearchParams({ format: 'json', formatversion: '2', ...params })
  for (let t = 0; ; t++) {
    const r = await fetch(`${API}?${q}`, { headers: UA })
    const text = await r.text()
    try {
      const j = JSON.parse(text)
      await sleep(700)
      return j
    } catch {
      // Wikipedia rate-limits busy shared IPs: back off and retry.
      if (t >= 7) throw new Error(`Wikipedia: ${r.status} ${text.slice(0, 80)}`)
      await sleep(3000 * 2 ** Math.min(t, 4))
    }
  }
}

/** Pages with descriptions and wikitext, following redirects. Keyed by the title asked for. */
async function pages(titles) {
  const out = {}
  for (let i = 0; i < titles.length; i += 20) {
    const batch = titles.slice(i, i + 20)
    const j = await call({ action: 'query', redirects: '1', prop: 'description|revisions', rvprop: 'content', rvslots: 'main', titles: batch.join('|') })
    const alias = new Map()
    for (const n of j.query?.normalized ?? []) alias.set(n.to, n.from)
    for (const n of j.query?.redirects ?? []) alias.set(n.to, alias.get(n.from) ?? n.from)
    for (const p of j.query?.pages ?? []) {
      if (p.missing || !p.revisions) continue
      out[alias.get(p.title) ?? p.title] = { title: p.title, desc: p.description ?? '', text: p.revisions[0].slots.main.content }
    }
  }
  return out
}

const strip = (s) =>
  s
    .replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\{(?:lang|transl|nowrap)\|(?:[^|{}]*\|)?([^|{}]*)\}\}/gi, '$1')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/'''?|<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** A singer's name with no leftover markup: "[[KK (singer)" (a link cut off at its "|") becomes "KK (singer)"
 *  minus the disambiguation, so "KK"; a cut-off template ("{{hlist") or a stray "}" goes. */
export const cleanSinger = (s) =>
  s
    .replace(/\[\[|\]\]/g, '')
    .replace(/\{\{.*$/, '')
    .replace(/[{}]/g, '')
    .replace(/^(?:rap|vocals|additional vocals|featuring)(?: by)?\s*:\s*/i, '')
    .replace(/\s*\((?:singer|rapper|musician|composer|band|actor|actress|lyricist)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()

/** Clean names, dropping anything that isn't a name: empty strings and track lengths such as "04:41". */
export const cleanSingers = (list) => list.map(cleanSinger).filter((x) => x && !/^\d{1,2}:\d{2}$/.test(x))

const singersOf = (s) => cleanSingers(s.split(/,|&| and /))

/** Tracks from {{Track listing}} templates and from song tables. */
export function parseTracks(text) {
  const tracks = []
  // {{Track listing ... | title1 = X | extra1 = singers ...}}
  for (const m of text.matchAll(/\{\{\s*track ?listing/gi)) {
    let depth = 0
    let end = m.index
    for (let i = m.index; i < text.length - 1; i++) {
      if (text[i] === '{' && text[i + 1] === '{') depth++, i++
      else if (text[i] === '}' && text[i + 1] === '}') {
        depth--, i++
        if (!depth) {
          end = i
          break
        }
      }
    }
    // end is the second brace of the closing }}: cut before both, so the last field doesn't end in "}".
    const block = text.slice(m.index, end - 1)
    const field = {}
    // A field's value runs to the next "|" that is not inside a [[link|text]] or {{template|...}}: links are
    // tried first, so "[[KK (singer)|KK]], [[Shreya Ghoshal]]" is read whole instead of stopping at "[[KK (singer)".
    for (const f of block.matchAll(/\|\s*([a-z_]+)(\d+)\s*=\s*((?:\[\[[^\]]*\]\]|\{\{[^{}]*\}\}|[^|])*)/gi)) {
      ;(field[f[2]] ??= {})[f[1].toLowerCase()] = strip(f[3])
    }
    for (const n of Object.keys(field).sort((a, b) => a - b)) {
      const t = field[n].title
      if (t) tracks.push({ title: t, singers: singersOf(field[n].extra ?? '') })
    }
  }
  if (tracks.length) return tracks
  // Wikitables whose header has a Song/Title/Track column.
  for (const tm of text.matchAll(/\{\|[\s\S]*?\n\|\}/g)) {
    const rows = tm[0].split(/\n\|-[^\n]*/).map((r) => r.trim())
    const head = rows.find((r) => /^!/m.test(r))
    const body = rows.filter((r) => r !== head)
    if (!head) continue
    const hs = head
      .replace(/^\{\|[^\n]*\n?/, '')
      .split(/\n!|!!/)
      .map((h) => strip(h.replace(/^!/, '').replace(/^[^|]*\|(?!\|)/, '')).toLowerCase())
    const col = hs.findIndex((h) => /^(song|song title|title|track|song name)\b/.test(h))
    if (col < 0) continue
    const sing = hs.findIndex((h) => /singer|artist|vocal/.test(h))
    for (const r of body) {
      if (!r.startsWith('|') && !r.startsWith('!')) continue
      const cells = r
        .replace(/^[|!]/, '')
        .split(/\n[|!]|\|\||!!/)
        .map((c) => strip(c.replace(/^[^|[\]{}]*\|(?!\|)/, '')))
      const t = cells[col]
      if (t && !/^total|^length/i.test(t)) tracks.push({ title: t.replace(/^"|"$/g, ''), singers: sing >= 0 ? singersOf(cells[sing] ?? '') : [] })
    }
    if (tracks.length) return tracks
  }
  return tracks
}

const refresh = process.argv.includes('--refresh')

const isFilmOf = (p, y) => p && /film/i.test(p.desc) && new RegExp(`\\b${y}\\b`).test(p.desc)
const isFilmPage = (p, y) => p && (isFilmOf(p, y) || (/\{\{\s*infobox film/i.test(p.text) && new RegExp(`\\b${y}\\b`).test(p.text.slice(0, 4000))))

async function year(y) {
  const cand = JSON.parse(readFileSync(`data/candidates/${y}.json`, 'utf8'))
  const films = Array.isArray(cand) ? [...new Set(cand.map((s) => s.film).filter(Boolean))].map((film) => ({ film })) : [...(cand.films ?? []), ...[...new Set((cand.songs ?? []).map((s) => s.film).filter(Boolean))].map((film) => ({ film }))]
  const uniq = [...new Map(films.map((f) => [f.film, f])).values()]
  const path = `data/tracklists/${y}.json`
  const out = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  // --refresh fetches every film again, e.g. after a parser fix; otherwise only films with no track list yet.
  const todo = uniq.filter((f) => refresh || !out[f.film]?.tracks?.length)
  if (!todo.length) return out
  const names = (f) => [f.film, ...(f.aliases ?? [])]
  // Pass 1: the film's page under its usual titles.
  const tries = todo.flatMap((f) => names(f).flatMap((n) => [`${n} (${y} film)`, `${n} (film)`, n, `${n} (${y} Hindi film)`]))
  const got = await pages([...new Set(tries)])
  const filmPage = new Map()
  for (const f of todo) {
    for (const n of names(f)) {
      const p = [`${n} (${y} film)`, `${n} (${y} Hindi film)`, `${n} (film)`, n].map((t) => got[t]).find((p) => isFilmPage(p, y))
      if (p) {
        filmPage.set(f.film, p)
        break
      }
    }
  }
  // Pass 2: a separate soundtrack page, linked from the film page or named after it.
  const sTries = new Map()
  for (const f of todo) {
    const p = filmPage.get(f.film)
    if (p && parseTracks(p.text).length) continue
    const linked = p ? [...p.text.matchAll(/\{\{\s*(?:main|further|see also)\s*\|\s*([^|}]*soundtrack[^|}]*)/gi), ...p.text.matchAll(/\[\[([^|\]]*\(soundtrack\)|[^|\]]*\(\d{4} soundtrack\))/gi)].map((m) => m[1].trim()) : []
    sTries.set(f.film, [...linked, ...names(f).flatMap((n) => [`${n} (soundtrack)`, `${n} (${y} soundtrack)`])])
  }
  const sGot = await pages([...new Set([...sTries.values()].flat())])
  for (const f of todo) {
    const p = filmPage.get(f.film)
    let tracks = p ? parseTracks(p.text) : []
    let page = p?.title ?? null
    if (!tracks.length) {
      for (const t of sTries.get(f.film) ?? []) {
        const s = sGot[t]
        if (s && parseTracks(s.text).length) {
          tracks = parseTracks(s.text)
          page = s.title
          break
        }
      }
    }
    out[f.film] = { page, tracks }
  }
  mkdirSync('data/tracklists', { recursive: true })
  writeFileSync(path, JSON.stringify(out, null, 1) + '\n')
  const n = Object.values(out)
  console.log(`${y}: ${n.filter((x) => x.tracks.length).length}/${n.length} films with track lists, ${n.reduce((a, x) => a + x.tracks.length, 0)} tracks. Missing: ${Object.entries(out).filter(([, x]) => !x.tracks.length).map(([k]) => k).join(', ') || 'none'}`)
  return out
}

// Only fetch when run as a script, so tests can import parseTracks without touching the network.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ys = process.argv.slice(2).map(Number).filter(Boolean)
  for (const y of ys.length ? ys : Array.from({ length: 36 }, (_, i) => 1990 + i)) await year(y)
}
