# Candidate lists

One file per year, `<year>.json`: an array of well-known Hindi songs released that year
(film songs by the film's release year, non-film songs by their own release year).
Aim for 20–30 per year so the top 10 by YouTube views is meaningful.

Only titles, films, singers and composers go here. **No view counts or video ids are
typed in by hand**; `scripts/pipeline.ts resolve` fetches them from the YouTube Data API.
If a search keeps picking the wrong upload, add `"query"` with a better search, or a
`"videoId"` you found yourself (its views are still fetched from the API).

`1995.json` is a first draft to test the pipeline end to end. It needs a human check
and more songs before the year is complete.
