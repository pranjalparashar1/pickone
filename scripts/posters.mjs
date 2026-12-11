// Finds a poster for every film in data/songs.json from English Wikipedia's
// page image (the infobox poster) and writes data/posters.json:
//   { "<film>|<year>": "<thumbnail url>" }
// Songs without a poster fall back to their YouTube thumbnail in the app.
// Run: node scripts/posters.mjs   (needs en.wikipedia.org; no API key)
import { readFileSync, writeFileSync } from 'node:fs'

const songs = JSON.parse(readFileSync('data/songs.json', 'utf8'))
const out = {}
try {
  Object.assign(out, JSON.parse(readFileSync('data/posters.json', 'utf8')))
} catch {
  /* first run */
}
const films = [...new Map(songs.filter((s) => s.isFilm && s.film).map((s) => [`${s.film}|${s.year}`, [s.film, s.year]])).values()]
const todo = films.filter(([f, y]) => !out[`${f}|${y}`])
const API = 'https://en.wikipedia.org/w/api.php'
const UA = { 'User-Agent': 'pickone-posters/1.0 (non-commercial party game)' }

async function lookup(titles) {
  const res = {}
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50)
    const q = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', redirects: '1',
      prop: 'pageimages|description', piprop: 'thumbnail', pithumbsize: '400', pilicense: 'any',
      titles: batch.join('|'),
    })
    const r = await fetch(`${API}?${q}`, { headers: UA })
    const j = await r.json()
    const alias = new Map()
    for (const n of j.query?.normalized ?? []) alias.set(n.to, n.from)
    for (const n of j.query?.redirects ?? []) alias.set(n.to, alias.get(n.from) ?? n.from)
    for (const p of j.query?.pages ?? []) {
      if (!p.thumbnail) continue
      res[alias.get(p.title) ?? p.title] = { src: p.thumbnail.source, desc: p.description ?? '' }
    }
  }
  return res
}

const isFilmOf = (desc, y) => new RegExp(`\\b${y}\\b`).test(desc) && /film/i.test(desc)

// Pass 1: "Film (1981 film)" is unambiguous. Pass 2: "Film (film)" and "Film",
// accepted only when the page's short description names the same year.
const p1 = await lookup(todo.map(([f, y]) => `${f} (${y} film)`))
const left = []
for (const [f, y] of todo) {
  const hit = p1[`${f} (${y} film)`]
  if (hit) out[`${f}|${y}`] = hit.src
  else left.push([f, y])
}
const p2 = await lookup(left.flatMap(([f]) => [`${f} (film)`, f]))
const missing = []
for (const [f, y] of left) {
  const hit = [p2[`${f} (film)`], p2[f]].find((h) => h && isFilmOf(h.desc, y))
  if (hit) out[`${f}|${y}`] = hit.src
  else missing.push(`${f} (${y})`)
}
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync('data/posters.json', JSON.stringify(sorted, null, 1) + '\n')
console.log(`posters: ${Object.keys(sorted).length}/${films.length} films; missing ${missing.length}`)
if (missing.length) console.log(missing.join('\n'))
