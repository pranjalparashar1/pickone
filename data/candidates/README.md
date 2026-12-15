# Candidate lists

One file per year, `<year>.json`, with two lists (see `1996.json`):

- `films`: the year's top-grossing films plus films with hit soundtracks. Give each film's lead
  `cast` so films with the same name from other years are ruled out, and `aliases` for other
  spellings uploads use. The resolver finds the film's songs among the label uploads by itself.
- `songs`: non-film songs (indipop, singles) released that year, and any film songs worth naming
  on their own. Film songs belong to the film's release year.

Only titles, films, singers and composers go here. **No view counts are typed in by hand**;
`scripts/pipeline.ts resolve` fetches them from the YouTube Data API. If a search keeps picking
the wrong upload, add `"query"` with a better search, or a `"videoId"` you found yourself (its
views are still fetched from the API and it is still compared with other matches).

A plain array of songs (the old format) still works.
