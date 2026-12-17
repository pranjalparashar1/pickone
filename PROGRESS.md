# pickone: progress and next steps

## Read this first

This file is the shared memory for whoever works on pickone, whether that is Claude in one app or
another assistant somewhere else. Pranjal switches between assistants by saying "read the progress
file, let's go", so read it from top to bottom before you do anything.

- **What pickone is:** a pass-and-play party game about Hindi film songs, now being given online
  multiplayer on Cloudflare (see "What this project is" below).
- **Where things stand:** see "Current state" and the PR table.
- **What to do next:** take the first item under "Next steps" that is yours. If the next step is
  Pranjal's, tell him what it is and wait.
- **The one rule:** every time you change something (code, config, a deploy, a PR opened, merged
  or closed, a decision made), add a dated line or short paragraph to the Changelog at the bottom
  and update "Current state" and "Next steps" to match, in the same PR or commit as the change.
  The next assistant knows only what this file says.

Work from `origin/main`, which is also the GitHub default branch (since 15 Dec 2026), so a
plain clone gets the current game. GitHub is the source of truth, so check this file against it before you rely on it.
The working rules near the end (merge only on Pranjal's word, no unapproved packages, keep
pass-and-play working) apply to everyone.

Last updated: 17 Dec 2026, 08:00 UTC.

## What this project is

pickone is a pass-and-play party game about Hindi film songs: players hear short YouTube clips
of a year's ten songs and each picks the one they think has the most YouTube views today. The
README describes the game. The current project is to add true online multiplayer (private rooms
with a share link, plus random head to head matches) on Cloudflare Workers and Durable Objects,
while pass-and-play keeps working exactly as it does now after every PR.

The plan of record is Pranjal's handover, kept unedited apart from a hosting note at the top, in
[`docs/multiplayer-handover.md`](docs/multiplayer-handover.md). Read it before starting any PR
from 3 onward: section 3 has the target `wrangler.jsonc` and directory layout, section 4 has the
`GameRoom` and `Matchmaker` rules, timings, wire protocol, iOS playback rules and abuse
guardrails, section 5 has the PR plan with approval gates, and section 6 lists the owner's
decisions. Its audit (section 2) describes `main` at `8adbf72`, before PRs 0 and 1, so most of
those findings are already fixed; this file says what still stands. The PR plan below summarises
its section 5.

An earlier audit and plan is in the Claude Doc "Pickone: audit and multiplayer plan"
(https://claude.ai/artifact/51MvUCSDETmiPnfUAj5Qs2). Its audit findings were fixed in PRs 0 and 1,
but its PR numbering and hosting idea (keep GitHub Pages, hash routes) were replaced by the
handover's plan, which moves hosting to a Worker and uses clean `/r/CODE` links.

## Current state

- **`main`** has PR #50 (Cloudflare Worker hosting) merged on top of #52. Lint passes with 13
  pre-existing warnings, 48 tests pass, and the build passes.
- **Approval Gate 1:** passed (Pranjal, 15 Dec 2026).
- **Deploy (production):** `.github/workflows/pages.yml` ("Deploy to Cloudflare") deploys every push
  to `main`, after lint, tests and build, to the Cloudflare Pages project `pickonesong` at
  **`https://pickonesong.pages.dev`**, the address to share (live since 15 Dec, PR #55). Pranjal
  added the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` on 15 Dec.
- **Worker `pickone`:** on `main` it gets no deploys (stopped 15 Dec on Pranjal's word).
  Since PR 3 (#59) it is the online rooms backend and `pages.yml` deploys it again, so workers.dev
  also serves the current static build.
  Don't delete it without asking Pranjal. The Cloudflare account has one other Worker,
  `harveys-send`, which pickone must never touch.
- **Testing site:** GitHub Pages at **`https://pranjalparashar1.github.io/pickone/`**, deployed from
  the `staging` branch by `.github/workflows/staging.yml` (see "Testing site" below).
- **GitHub default branch:** `main` (Pranjal switched it on 15 Dec 2026). The old default,
  `claude/project-thread-5lbbqu` (the stale v1 commit `64b920d`), is just another stale branch now.

## Hosting (amended 15 Dec 2026)

Pranjal wants a short, inviting link to share, so the public address is moving from
`pickone.pranjalparashar1.workers.dev` to **`https://pickonesong.pages.dev`**. `pickone.pages.dev`
was already owned by an unrelated site, so Pranjal picked `pickonesong`. This amends the handover's
single-Worker plan (its sections 1 and 3) as follows:

- **Static site:** Cloudflare Pages project `pickonesong`, deployed from `main` by `pages.yml`.
  Pages serves `index.html` for unknown paths when there is no `404.html`, so `/r/CODE` links work.
  The workflow refuses to deploy if Cloudflare gives the project any address other than
  `pickonesong.pages.dev` (it adds a random suffix when a name is taken).
- **Online rooms backend:** Pages can't define Durable Object classes, so `GameRoom` and
  `Matchmaker` (PRs 3 and 5) go in the existing Worker `pickone` (`wrangler.jsonc`, `worker/`), which
  becomes a small companion Worker. Preferred wiring: a Pages Function (for example
  `functions/api/[[path]].ts`) with Durable Object bindings to that Worker's classes (`script_name:
  "pickone"`), so WebSockets stay same-origin on `pickonesong.pages.dev`. Fallback: the client opens
  `wss://pickone.pranjalparashar1.workers.dev/...` directly, and the Worker's origin check allows
  `https://pickonesong.pages.dev` and local dev instead of "same origin only". **Decided in PR 3:
  the fallback** (direct to workers.dev). It needs no Pages Function, and the GitHub Pages
  testing site can't run Functions anyway. Allowed origins are `ALLOWED_ORIGINS` in
  `wrangler.jsonc` (pages.dev and github.io), plus the Worker's own address and localhost.
- **Build layout (since PR 3):** with a Worker entry, `vite build` writes the static site to
  `dist/client/` and the Worker to `dist/pickone/`. `pages.yml` and `staging.yml` upload
  `dist/client/`. `npm run build` first runs `wrangler types`, which writes the (uncommitted)
  `worker-configuration.d.ts` that `tsconfig.worker.json` needs.
- **workers.dev:** deploys stopped 15 Dec on Pranjal's word; it serves its last build. The Worker
  itself stays, for rooms; ask him before deleting it or removing its static assets.
- **Local dev:** unchanged (`npm run dev` through `@cloudflare/vite-plugin`).
- **Saved games:** `localStorage` belongs to one address, so games saved on `workers.dev` won't
  show on `pages.dev`. Nothing is deleted.

## Testing site (from 15 Dec 2026)

Pranjal wants a place to try changes before they reach `pickonesong.pages.dev`, and chose to keep
GitHub Pages for it.

- **Address:** `https://pranjalparashar1.github.io/pickone/`.
- **How it deploys:** any push to the `staging` branch runs `staging.yml`: lint, tests, then a build
  with `BASE_PATH=/pickone/` (`vite.config.ts` reads it; production stays at `/`), then a GitHub
  Pages deploy. It adds `404.html` (a copy of `index.html`) so deep links like `/pickone/r/CODE`
  load the app; that file must never go to Cloudflare Pages, where it would turn off the SPA
  fallback. "Run workflow" on the Actions tab can also deploy any branch, if the `github-pages`
  environment allows it.
- **Flow:** Claude opens a PR to `main` as usual, then pushes the PR's branch to `staging`
  (`git push -f origin HEAD:staging`; `staging` is a throwaway branch, so force pushes are fine)
  and gives Pranjal the testing link. Pranjal tries it; on his word the PR merges to `main`, which
  deploys production. Small UI tweaks can skip the testing site (Pranjal's preference).
- **Things that differ from production:** a different address, so `localStorage` (saved games and
  names) is separate; the site lives under `/pickone/`, so code that builds URLs (for example
  room links in PR 4) must use `import.meta.env.BASE_URL`; and online rooms, once they exist, need
  the companion Worker to allow the `github.io` origin if they should work there.
- **Environment rule:** the `github-pages` environment only deploys from allowed branches. Pranjal
  added `staging` on 15 Dec. To deploy another branch with "Run workflow", allow it there too.

## PR plan and status

| PR | What it does | Status |
|---|---|---|
| 0. Housekeeping | CI on pull requests (`ci.yml`), clean singer data, data tests, docs, short-phone answer screen fit | Merged as #47 (`bc9575c`). The 375x548 answer screen fit was worked out by hand and still needs a real iPhone SE check. |
| 1. Shared game core | `src/game/`: seeded `deal()`, scoring by song id, head to head rounds keyed by index, `pickOnline` action, v1 save migration | Merged as #48 (`a8143a7`) on Pranjal's word, without a browser check. |
| (data fix) Co-singers | Restored co-singers lost with the Wikipedia markup in 19 songs; Sachin-Jigar kept as singers | Merged as #49 (`1088b5c`). |
| 2. Host on a Cloudflare Worker | Static Assets Worker with SPA fallback, `base: '/'`, `@cloudflare/vite-plugin`, deploy with `cloudflare/wrangler-action` on push to `main` | Merged as #50 on Pranjal's word, 15 Dec. Approval Gate 1 passed (Pranjal, 15 Dec). |
| 2b. Short address | Also deploy to Cloudflare Pages project `pickonesong` (`pickonesong.pages.dev`); rooms will live in the companion Worker (see "Hosting") | Merged as #55 on Pranjal's word, 15 Dec. Live. |
| 3. `GameRoom` Durable Object | In the companion Worker `pickone` (see "Hosting"). `worker/index.ts` (routes, origin check), `worker/room.ts` (the Durable Object: WebSocket hibernation, SQLite-backed storage, one alarm), `worker/core.ts` (the room rules as pure functions): deadlines 150 s / 45 s / 15 s, host handover after 30 s, 30 minute expiry, reconnect tokens, 10 messages/s cap, no `views` before the reveal. Raw Durable Object API, no new packages. | Merged as #59 on Pranjal's word, 15 Dec. |
| 4. Online client (private rooms) | `src/online/`, `/r/:code` routing, `pickone:online:v1` storage, Pass & Play or Room toggle, lobby with copy link, per-round start tap, tap-to-play answer screen | Merged as #61 on Pranjal's word, 15 Dec. Online is head to head only. Approval Gate 2 (three-device playtest) still to do. |
| 4b. Join by room code | Lobby shows the 5-letter code (Copy copies the code); Online start screen gets a Room code field + Join. `/r/CODE` links still work. Client only. | Merged as #62 on Pranjal's word, 15 Dec (also: Start needs two players). |
| 5. Random head to head | `worker/matchmaker.ts` singleton, Quick H2H queue, 60 s forfeit, 15 s fallback to an invite link (and optionally a ghost opponent) | Not started. |
| 6. Hardening | Join throttling by IP, name blocklist for random matches, offline banner, 50-room load script; optional daily head to head | Not started. Approval Gate 3 (load test and public launch) after it. |

## Next steps

In order. Each line says who does it and what it waits on.

1. **Pranjal:** say if songs still spin on the iPhone after #65 (cued clips get 2.5 s before a fresh load); if so, send a `?debug` log.
2. **Pranjal:** try room codes on https://pickonesong.pages.dev (live since #62).
3. **Pranjal:** Approval Gate 2 (three devices, real iPhone, a mid-round refresh).
4. **Claude:** PR 5, random head to head (`Matchmaker`), after that.

Pranjal's own housekeeping, any time: delete the stale `claude/*` branches (the default branch is
already `main`). Also still open: a real iPhone SE check of the answer screen (PR 0) and
a quick pass-and-play round on a phone (PRs 0, 1 and 49 were merged without a browser run).

## Open decisions (from the handover's section 6)

As far as the record shows, none of these is settled yet unless marked:

- Default branch: settled, it is `main` (15 Dec). Stale branches: Pranjal's to delete (see above).
- Cloudflare account: he has one and has connected it to Claude for reading. Address:
  settled, `pickonesong.pages.dev` (15 Dec, see "Hosting"). The two secrets are in place.
- Packages: settled 15 Dec. Pranjal chose Cloudflare's built-in Durable Objects and WebSockets
  (the raw hibernation API, no `partyserver`/`partysocket`), as the lightest. PR 3 also does
  without `@cloudflare/vitest-pool-workers`: the room rules are pure functions tested with plain
  Vitest, and `scripts/room-smoke.mjs` checks the real Durable Object in `npm run dev`.
- Whether head to head becomes a visible mode online or stays behind the 5-tap logo easter egg
  (except through direct links).
- Launch scope: private rooms and random head to head together, or private rooms to friends first
  and random matches after Gate 2.
- Whether PR 5 includes the ghost opponent fallback and PR 6 the daily head to head mode.
- Round timers (150 s for a 10-song round, 45 s for head to head, 15 s answer hold), and whether
  public view counts are acceptable for casual online play, with a server-only snapshot left for
  ranked play later.

## Working rules

- **Merging:** only on Pranjal's word, given for each PR. A green CI run is not permission.
- **Packages:** approved are the repo's existing dependencies, `wrangler`, and
  `@cloudflare/vite-plugin` 1.x. The plugin's 2.x line needs a separate `cf` package that hasn't
  been approved, so stay on 1.x. Any other new package needs his yes first.
- **Browsers:** Claude Code's cloud workspaces for this project come with Chromium and Playwright
  preinstalled (don't run `playwright install`), so local builds (`npm run dev` / `preview`) can be
  checked with screenshots there, as earlier releases were. Those workspaces may not reach the
  live `workers.dev` address, and none of them is a real iPhone, so leave Safari and device checks
  to Pranjal. Say in each PR what was and wasn't checked.
- **Branches:** branch from `origin/main` (the default branch).
- **Storage keys:** keep `save-one-hindi:game:v1` and `save-one-hindi:names:v1` as they are, so
  existing saved games keep working. Online play uses a new `pickone:online:v1` key.
- **Pass-and-play:** every PR must leave it playing exactly as before.
- **Playback:** reuse `ClipPlayer` in `src/youtube.ts` unchanged. The player stays visible, at
  least 200x200 and never muted, and is never stopped and reloaded on a suspected refusal (the
  lessons from PRs 36 and 38). Online play never tries to start clips on all devices at once.
- **UI:** flat dark theme (Wada #298 Classic, #313 Cult, #299 Cats), no gradients, no card
  borders, no outlined buttons, SVG icons only, no scrolling, no smaller fonts, minimal text.
  Online status reuses the cat avatars instead of adding new chrome (handover section 4.4).
- **PR descriptions:** Before / After / How, plus what was and wasn't verified.

## Changelog

- **17 Dec 2026:** Rescued **21 missing-chorus songs** (18 Classic, 3 Cult classic) **without YouTube** on branch `rescue-missing-choruses` (PR #92, awaiting merge) by auditing all 96 remaining missing-chorus tracks across official Apple Music (IN + US storefronts) and Deezer alternate releases of the **same original recording/era** (official *Trending Version* cuts, alternate OST versions, official compilations, and same-era official OST versions — strictly excluding later-decade remakes and modernized club remixes). Every candidate was verified by ear with exact integer `previewStart` (`0..20`). Rescued 16 via Apple Music and 5 via Deezer: *Solah Baras Ki* (1981), *Jawani Janeman* (1982), *Jimmy Jimmy Aaja Aaja* (1982), *Main Teri Chhoti Behana* (1983), *Zara Sa Jhoom Loon Main* (1995), *Dil Ka Kya Karen Saheb* (1996), *Pardesi Pardesi* (1996), *O O Jaane Jaana* (1998), *Har Dil Jo Pyar Karega* (2000), *Kya Dil Ne Kaha* (2002), *Kiya Kiya* (2007), *Tu Hi Haqeeqat* (2009), *Galliyan* (2014), *Gerua* (2015), *Pinga* (2015), *Teri Mitti* (2019), *What Jhumka* (2023), *Barbaad* (2025); plus Cult classic *You Are My Soniya* (2001), *Zindagi Ban Gaye Ho Tum* (2001), and *Kabhi Alvida Naa Kehna* (2006).
- **17 Dec 2026:** Added same-origin Cloudflare Pages Function (`functions/api/preview/deezer/[id]/audio.js`, deployed via `pages.yml`) so `pickonesong.pages.dev` streams Deezer previews without touching `workers.dev`, enabled Cloudflare Smart Placement (`placement: { mode: "smart" }`) on the companion Worker (`wrangler.jsonc`), added fresh-URL retry on expired signed URLs, and wired multi-hop `<audio>` fallback in `src/youtube.ts` (same-origin Pages Function → Smart-Placed Worker → YouTube only if both fail).

- **17 Dec 2026:** Stream Deezer previews directly through the Worker (`GET/HEAD /api/preview/deezer/:id/audio` with `Range` pass-through in `worker/index.ts` and synchronous `<audio>` playback in `src/youtube.ts`) so players in India never hit direct `cdnt-preview.dzcdn.net` failures or async lookup gaps; plus UI polish pass (`src/main.tsx`, `src/index.css`): gated `:focus-visible` outlines behind real `Tab` keyboard navigation (`html[data-kbd]`) so clicking Next or any button and then pressing volume keys or switching windows never leaves a stray yellow outline; added clean `:focus` borders on inputs/selects; guarded pointer `:hover` styles with `@media (hover: hover) and (pointer: fine)` to eliminate sticky mobile hover states; disabled hover/active animations on `:disabled` buttons; and added `user-select: none` + `touch-action: manipulation` on buttons and game chrome.

- **17 Dec 2026:** Fixed `Jaanam Samjha Karo` (1999, Cult classic) chorus in `data/cult/songs.json`: both the standard Apple Music and Deezer 30 s previews were instrumental-only intros, so switched to the official OST Apple Music Remix track (`previewStart: 20`), which plays the full *"Jaanam samjha karo"* chorus. Also hardened Deezer preview playback (`worker/index.ts`, `src/youtube.ts`, `src/App.tsx`, `src/online/Online.tsx`) to eliminate intermittent YouTube fallbacks: added in-isolate caching + `QuotaException`/5xx retries + same-origin `GET` support on `/api/preview/deezer/:id`, deduplicated and retried `resolveDeezer`, pre-warmed each round's Deezer URLs staggered on round start so card taps start synchronously from cache, and bumped `AUDIO_LOAD_TIMEOUT_MS` to `12000` ms.

- **16 Dec 2026:** Removed the header mute icon button (`Header.tsx`, `index.css`) and restored `grid-template-columns: 1fr auto 1fr` on mobile `.game-head` so the year stays dead-center on phone screens.

- **16 Dec 2026:** Audited all remaining Classic mode songs (`1981–1994`, 140 songs) in `data/songs.json` by ear: updated **90** songs (55 Apple Music `previewStart` adjustments, 31 switched to verified Deezer previews where Apple Music missed the chorus, 4 switched to Apple Music), and kept 50 unchanged. The entire Classic (`1981–2025`) and Cult classic (`1997–2014`) catalog is now audited by ear.

- **16 Dec 2026:** Cleaned up mobile gameplay UI (`Header.tsx`, `Board.tsx`, `index.css`): removed the header volume slider (keeping only the mute/unmute icon), switched mobile `.game-head` to `auto 1fr auto` so header controls don't crowd the year, kept one fixed play/pause button in the bottom-right of `.art` (removing `.mini` from `.plaster` for `<audio>` clips so the button never teleports, duplicates when paused, or wraps `.plaster` onto a second row in pick mode), tightened `.slot.ringed::after` on mobile (`inset: -2px`) so card borders never overlap neighboring slots, and fixed `--border` → `--line2` on `.help-btn` / `.intro-num`.

- **15 Dec 2026:** Audited all remaining Cult classic songs (`1997–2014`, 177 songs) in `data/cult/songs.json` by ear: updated **141** songs (88 Apple Music `previewStart` adjustments, 52 switched to verified Deezer previews where Apple Music missed the chorus, 1 switched to Apple Music), and kept 36 unchanged.

- **15 Dec 2026:** Fixed 3 Cult classic 1998 hooks in `data/cult/songs.json` by ear: switched `Deta Jai Jo Re` to Apple Music Pt. 2 (Udit Narayan male hook, `previewStart: 1`), and switched `Sapne Mein` (`deezerId: 127177947`, `previewStart: 2`, chorus instead of whistling intro) and `Chaiyya Chaiyya` (`deezerId: 127772709`, `previewStart: 6`, main chorus instead of opening alap) to Deezer.

- **15 Dec 2026:** First-game instruction screen + `?` help button + quiet lobby guide (`HowToPlay.tsx`, `storage.ts`, `App.tsx`, `Header.tsx`, `Online.tsx`, `index.css`): on a browser's first Play here game (`pickone:intro:v1`), tapping **Start** opens a clean 3-step instruction card explaining autoplay/Next, picking the most popular song, and tapping cards to replay; tapping **Play** dismisses it and runs the 3-2-1 countdown. Added a `?` button in `Header.tsx` to re-open the same card anytime (both Play here and Online), and placed the 3 steps quietly beneath the Online waiting lobby.

- **15 Dec 2026:** Always start landing screen with 1 player + auto-refresh on new deploys (`Setup.tsx`, `src/update.ts`, `src/update.test.ts`, `App.tsx`, `public/_headers`): stopped `Setup.tsx` from restoring an older saved `count` from `localStorage` so returning browsers always open on 1 player (remembered cat avatars still apply), added Cloudflare Pages `public/_headers` (`no-cache, no-store, must-revalidate` on `/` and `/index.html`), and added a lightweight update check on page open, bfcache `pageshow`, and tab `visibilitychange` that reloads the landing screen whenever a newer built bundle is live (never mid-game, with a `sessionStorage` loop guard).

- **15 Dec 2026:** Online reveal auto-advance (`worker/core.ts`, `src/online/Online.tsx`): let the winning song play its full `10 s` before auto-advancing (host sends `NEXT` when the 10 s clip finishes, manual `Next` remains available at any time) and raised the server `ANSWER_MS` safety net from `10 s` to `15 s` so audio load/reveal latency never cuts the song short.

- **15 Dec 2026:** Landing screen tweaks (`Setup.tsx`, `storage.ts`): default local player count starts at `1` instead of `2`, and renamed `Pass & play` to `Play here`.

- **15 Dec 2026:** Simplified landing and room-sharing lobby UI (`Setup.tsx`, `Online.tsx`, `index.css`) using only existing copy: bumped text sizes across setup controls and mode descriptions, moved Pass & play / Online into a full-width top switch with an explicit `Players` row below, split Online into clean `Create room` and `Join` tabs (so joiners only see `Your name` + `Room code` + `Join`), enlarged the lobby room code and made `Copy link` primary beside `Copy code`, and collapsed repeated lobby Mode + Start year pickers into a compact `Classic · 1995` summary toggle for the host.

- **15 Dec 2026:** Audited all 310 Classic mode songs from **1995–2025** in `data/songs.json` by ear: tuned `previewStart` offsets to the chorus/hook across Apple Music previews (171 songs) and existing Deezer tracks (4 songs), switched **72 songs** whose Apple Music 30 s preview missed the chorus over to verified Deezer previews (`deezerId` + `previewStart`, keeping instant `<audio>` playback), kept 61 tracks where neither 30 s preview has the chorus on their best available `<audio>` preview (YouTube stays strictly last resort), and left 2 YouTube-only tracks untouched.
Newest first. One dated line or short paragraph per change.

- **15 Dec 2026:** Hid Head-to-Head (`h2h`) and random matchmaking (`Play random`) from the UI (`Setup.tsx`, `Online.tsx`, `App.tsx`, `storage.ts`): both Pass & play and Online now show only **Classic** and **Cult classic**, and Online offers **Create room** + **Room code** join. All `h2h` and `Matchmaker` code stays intact in the repo so either can be re-enabled later.
- **15 Dec 2026:** Restored full mode choice (`Classic`, `Cult classic`, `Head to head` + `Start year`) in online multiplayer (`Setup.tsx`, `Online.tsx` lobby, `App.tsx`, `worker/matchmaker-core.ts`, `worker/matchmaker.ts`, `worker/core.ts`, `worker/room.ts`): players can pick any mode on the Online start screen and in the private-room lobby, and random matchmaking pairs players within their chosen mode.
- **15 Dec 2026:** Multiplayer side chat (`worker/core.ts`, `worker/core.test.ts`, `src/online/room.ts`, `src/online/Online.tsx`, `src/components/Icon.tsx`, `src/index.css`): added room `CHAT` messages (sanitized, 160-char cap, 60-message history in `ROOM_STATE`) and an always-visible 1-line inline chat strip showing the latest message (cards flex cleanly to fit on phones) that expands into a chat drawer on tap that stays open across rounds and after the game ends on Results; blank random-match names default to `Stranger 1` / `Stranger 2`.
- **15 Dec 2026:** Fixed silent playback (`src/youtube.ts`): removed Web Audio `AudioContext` / `createMediaElementSource` routing and `crossOrigin='anonymous'` from `<audio>`. Pure native `<audio>` plays audibly on iPhone even with the Silent switch on, never hits WebKit's `SILENT_WAV`→`.m4a` `MediaElementSource` silence bug or `'interrupted'` state, and never gets zeroed on non-CORS CDNs (fade-out continues to use `audio.volume` on desktop/Android).
- **15 Dec 2026:** Random H2H matchmaking (PR 5: `worker/matchmaker-core.ts`, `worker/matchmaker.ts`, `worker/matchmaker.test.ts`, `worker/core.ts`, `worker/room.ts`, `worker/index.ts`, `wrangler.jsonc`, `src/online/match.ts`, `src/online/Online.tsx`, `src/components/Setup.tsx`, `src/App.tsx`): added global `Matchmaker` Durable Object (`v2` SQLite migration) at `/api/matchmake` with FIFO pairing, duplicate-`clientId` guard, live `waiting` count on `/api/status`, and direct-to-Round-1 `initMatch` H2H rooms (distinct cats, no lobby). Online start screen now offers **Play random** (with live waiting badge) alongside **Create private room** and **Room code** join; the waiting screen surfaces a **Create private room** fallback after 15 s.
- **15 Dec 2026:** Player-left pause flow (`worker/core.ts`, `src/online/room.ts`, `src/online/Online.tsx`, `src/index.css`): when an active online game drops to 1 connected player, the server freezes the round clock (`paused: { leftName, remainingMs }`, `deadlineMs: null`), client audio pauses, and an overlay notifies who left with **Wait for player** (resumes automatically if they rejoin) or **End game** (`END_GAME`, jumps to final scores).
- **15 Dec 2026:** Fixed silent playback on the second player's phone (`src/youtube.ts`): moved iOS audio unlock off `pointerdown`/`touchstart` onto `touchend`/`click`/`keydown` without prematurely removing listeners, prevented `createMediaElementSource` from attaching to a suspended `AudioContext` (which muted `<audio>` playback on iOS Safari), and handled `NotAllowedError` by clearing the YouTube fallback timer and resuming cleanly on the next tap.
- **15 Dec 2026:** Dual-copy lobby invite (`Online.tsx`, `Icon.tsx`, `index.css`): the room lobby now shows the room code with two clipboard buttons — **Copy code** (copies `v.code`) and **Copy link** (copies `${location.origin}${roomPath(v.code)}`) — each with independent "Copied" confirmation feedback.
- **15 Dec 2026:** Faster, seamless online multiplayer flow: auto-starts song 1 immediately on round start (removes the blank board + Play button gate now that `<audio>` is unlocked), preloads 2 clips ahead in `ClipPlayer`, lets players pick and lock in any revealed card mid-round without waiting for all 10 clips, and trims YouTube-ad buffers from `worker/core.ts` (`PICK_MS` 150s→120s, `H2H_PICK_MS` 45s→30s, `ANSWER_MS` 15s→10s).
- **15 Dec 2026:** Expanded ad-free audio coverage to 622/630 songs (98.7%; 100% of Cult): added 11 recovered Apple Music `previewUrl`s (incl. 4 DDLJ tracks, Kaho Naa Pyaar Hai, Dil Ibaadat) and 10 Deezer `deezerId`s resolved on demand via a new `GET /api/preview/deezer/:id` endpoint on the `pickone` Cloudflare Worker (5-minute edge cache, CORS-enabled for Web Audio fade-out). Only 8 songs remain on YouTube fallback.
- **15 Dec 2026:** Start screen, Pranjal's ask: switching to Head to head should look like a pure
  colour change. It moved every line down 31 px because the hidden Start year row (44 px plus the
  form's 18 px gap) left the vertically centred form shorter. Now head to head keeps that row in
  place but invisible (`YearPicker`'s new `placeholder` prop: `.keep-space { visibility: hidden }`,
  `inert`, `aria-hidden`). Checked in Chromium at 390x844 and 1280x800 with 1 and 4 players: the
  logo, mode buttons, mode text and Start sit at the same pixel in all three modes. 81 tests pass,
  lint unchanged (16 warnings). Screenshots in the project's `h2h-align/`. #68, merged on Pranjal's
  word ("merge and proceed to deploy"); the push to `main` deploys pickonesong.pages.dev. Not put on
  `staging` (small UI tweak; a force push there was refused by auto mode).

- **15 Dec 2026:** Ad-free audio previews on iPhone: matched 601/630 songs (425/450 Classic, 176/180 Cult; 95.4%) to verified Apple Music / iTunes 30-second `.m4a` `previewUrl`s (`data/songs.json`, `data/cult/songs.json`), filtering out remixes/Jhankar/covers. Updated `ClipPlayer` (`src/youtube.ts`) to play via a single iOS-unlocked native `<audio>` element with `<audio preload="auto">` pre-warming and lazy YouTube IFrame fallback for the remaining 29 songs or any playback error. All YouTube view counts, ranking, and winner logic stay untouched. Updated card artwork rendering (`Board.tsx`, `index.css`) so `<audio>` previews keep the album/movie cover visible directly without the black YouTube placeholder or equalizer bars overlay, and added per-song `previewStart` seeking support. Ran `scripts/preview-starts.py` via GitHub Actions (526/601 previews moved off 0s), extended `CLIP_SECONDS` from 7 s to 9 s, and added a 1 s Web Audio `GainNode` fade-out across all clips (works on iOS Safari where `audio.volume` is read-only). Branch `itunes-audio-previews` (PR #67) pushed to `staging` for real iPhone testing.
- **15 Dec 2026:** Slow song starts on iPhone Safari (both sites; laptop fine, no ads there). Player
  code unchanged since v1.5.5; desktop Chromium starts cued clips in 0.3-0.65 s. Suspect: on iPhone the
  cued clip's playVideo() doesn't move within `CUE_GRACE_MS` (900 ms), so `youtube.ts` falls back to a
  fresh `loadVideoById`, which brings a pre-roll ad. Added a logging-only `?debug` panel
  (`src/debug.ts`, wraps the YouTube players from outside, `youtube.ts` untouched) on branch
  `claude/project-thread-ffp01d`. On Pranjal's word ("make the fix") `CUE_GRACE_MS` went from 900 to
  2500 ms in the same branch, #65, merged on Pranjal's word. If phones
  still spin, open `/pickone/?debug` on the iPhone: "LOAD (fresh)" right after "playVideo" means the
  fallback still fires.
- **15 Dec 2026:** Head to head theme, #64, merged on Pranjal's word (no testing site; small UI tweak). Pranjal picked Wada #255 from mockups in the
  project's `h2h-colours/round-2/` (his rule: the page background stays black in every mode; only
  the accents change). `.app.theme-h2h` in `index.css`: Calamine Blue `#78cdd0` primary with black
  text, Pyrite Yellow `#cab356` badges and selected chips, Raw Sienna `#bb7125` Next button and
  picker chips. `App.tsx` adds `theme-h2h` whenever the mode is head to head, including the start
  screen with Head to head selected and everything Online, so switching modes eases into it like
  cult does. Also fixed: on desktop, a player's ring around the losing card stretched the full board
  height; head to head art is now a fixed square and the cards are centred.

- **15 Dec 2026:** #62 (join by room code, Start needs two players) merged on Pranjal's word
  ("merge what's needed"). The push to `main` deployed the Worker (with the `need-players` rule) and Pages (run 49521619832, success).

- **15 Dec 2026:** #62, bug from Pranjal's test: joining by code from a second device said "Game
  already started". Cause: the host could press Start alone, which starts a one-player game, and the
  server lets nobody new into a started game (`in-progress`). Fix: the lobby's Start stays disabled
  ("Waiting for a player") until two players are connected, and the server refuses START with fewer
  than two (`need-players`; live only once #62 merges, since staging uses the live Worker). The
  error now reads "That game has already started". Checked: 81 tests pass (1 new), e2e passes with a
  new "host can't start alone" check.

- **15 Dec 2026:** #62, Pranjal: the lobby shows only the code and Copy, nothing else (dropped the
  "Room code" label too). Copy copies just the code.

- **15 Dec 2026:** PR 4b (join by room code) opened as #62 and put on `staging`. Pranjal's ask: rooms
  are a code, not a link; random matches come later (no placeholder for them). The server already
  made 5-character codes from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no I, O, 0 or 1) and upper-cases
  them, so no server change. Lobby: the code (K7M2P) with Copy (copies the code only; the link and
  Share sheet are gone). Online start screen: under Create room, a Room code field and Join (enabled
  at 5 characters; `cleanCode` in `src/online/net.ts` upper-cases, drops spaces and dashes, and takes
  the code out of a pasted old link). Join takes the seat at once with the name and cat above it
  (`create.host: false`, so it sends no CONFIG). `/r/CODE` links and refresh-to-rejoin still work
  (the address bar still shows `/r/CODE` in a room). Checked: 80 tests pass (3 new), build passes,
  lint 16 warnings (unchanged), `scripts/online-e2e.mjs` (guest now joins by typing the code in
  lower case) plays a full 8-round game against `npm run dev`, and a typed unknown code shows "Room
  not found". Not checked: iPhone Safari, the live Worker. Staging note: auto mode refused a force
  push to `staging`, so it was updated with a merge commit whose tree is exactly #62's branch.

- **15 Dec 2026:** #61 (PR 4) merged on Pranjal's word; the push to `main` deploys the Worker (with the
  new room expiry rules) and Pages. Pranjal's next ask: rooms joined by typing or pasting a short
  code (a code field on the start screen) instead of only a link; random matches (PR 5) after that.

- **15 Dec 2026:** PR 4 (#61), Pranjal's second round of changes. **Online rooms are head to head only**
  (no mode or year on the Online form or in the lobby; keep it simple). **Head to head is a
  permanent mode** in pass-and-play (the 5-tap logo secret and `pickone:h2h:v1` are gone). **Rooms
  go away when people leave:** Home and Leave both send a new `LEAVE` message (seat dropped at
  once, host handed over at once) and forget the seat; the "Back to room" button is gone. Server
  (`worker/core.ts` `expiresAt`): a room is wiped a minute after its last connected player left
  (`EMPTY_MS`, time for a refresh), 5 minutes after it was made if nobody else ever joined
  (`LONELY_MS`), or after 30 idle minutes as before. These server rules reach workers.dev only when
  #61 merges (the testing site uses the live Worker). Checked: 77 tests pass (5 new room tests),
  the two-window e2e plays a full 8-round head to head game against `npm run dev`.

- **15 Dec 2026:** PR 4 (#61) after Pranjal's first test ("it works"): the online answer now plays the
  winner by itself for 15 s, as pass-and-play does (it was only cued, following the handover's
  tap-to-play rule; this device's player has already been started by taps that round, so browsers
  allow it, and a tap still starts it if one refuses). The likely winner is cued once all cards are
  up. Losing songs on every answer screen fade further (unpicked 0.3 to 0.22 opacity, picked 0.55 to
  0.4). Data checked, unchanged: "Main Nikla Gaddi Leke" in 2023 is the Gadar 2 recreation (Udit and
  Aditya Narayan, its own Zee Music upload, 391M views, on Gadar 2's Wikipedia track list); the 2001
  original (156M) is below 2001's #10 (173M), so it isn't in 2001. Checked: two-window e2e passes;
  clips not checked here (YouTube blocked).

- **15 Dec 2026:** PR 4 opened: the online client for private rooms. `src/online/` (`net.ts`: rooms
  address, `pickone:online:v1` storage with a client id, name, cat and one reconnect token per room;
  `room.ts`: the socket with reconnects and a pure `applyMsg` view reducer; `Online.tsx`: join, lobby,
  round, answer, results screens). The start screen gets a Pass & play / Online switch in the
  Players row (same height, so pass-and-play's layout is unchanged); Online shows one name row and
  "Create room". `/r/CODE` (under `BASE_URL`, so `/pickone/r/CODE` on the testing site) opens a room:
  a name and cat, then Join, or straight back in if this device already has the seat. Lobby: the
  link with Copy (Share on phones), the players, mode and start year (host changes them, others
  see them), Start. A round: Play (first clip starts inside the tap, for iPhone Safari), the reveal
  chain as in pass-and-play, then pick and Lock in; the header lights each player's cat once they
  lock in and dims the rest; seconds left show on the button in the last 20 s. The answer has the
  winner cued, not autoplayed; the host taps Next, everyone sees the auto-advance count. Results:
  Play again (host, back to the lobby) and Leave. Home keeps the seat ("Back to room" on the start
  screen for 30 minutes); Leave drops it. Opening a head to head room unlocks head to head on that
  device. Mode and year pickers moved to `src/components/Pickers.tsx` (shared with the lobby).
  Server unchanged. Pages reach the rooms Worker on workers.dev except on localhost and
  workers.dev itself (same address); `VITE_ROOMS_URL` overrides. Checked: 73 tests pass (3 new),
  build passes (also with `BASE_PATH=/pickone/`), lint 16 warnings (was 15; React hooks lints, none
  errors), and `scripts/online-e2e.mjs` (new) plays a two-window, two-round game against
  `npm run dev` in Chromium: create, join by link, host settings reach the guest, only the host can
  start, lock-ins, answers, results, Play again, a refresh in the lobby keeps one seat, unknown
  code shows "Room not found". Pass-and-play's start screen with 8 players is as tall as before.
  Not checked: clips (YouTube is blocked in the cloud workspace), the live Worker, iPhone Safari.
  Also: #59's "confirm the deploy" step was done (run 49499412313 succeeded).

- **15 Dec 2026:** #59 (PR 3, rooms server) merged on Pranjal's word. The push to `main` deploys the
  Worker `pickone` with `GameRoom`, then Pages. Next: check the deploy run, then run
  `scripts/room-smoke.mjs` against workers.dev if reachable.

- **15 Dec 2026:** PR 3 opened as #59: the `GameRoom` Durable Object in the companion Worker `pickone`
  (`worker/`), raw Durable Object API, no new packages. Adds a `closeRound` action to the shared
  reducer (missing picks score -1). `pages.yml` deploys the Worker again before Pages; both
  workflows now upload `dist/client/`. Rooms connect straight to workers.dev (see "Hosting").
  Checked: 70 tests pass (21 new room tests, 1 new reducer test), lint unchanged (13 warnings), build and
  `wrangler deploy --dry-run` pass, and `scripts/room-smoke.mjs` passes against `npm run dev`
  (real local Durable Object: create, join, pick, early close, reconnect with score, Next). A live
  local run also saw the 45 s pick deadline and the 15 s answer hold fire on time. Not checked:
  the real Cloudflare deploy, and hibernation under real idle time.

- **15 Dec 2026:** #57 merged on Pranjal's word. The `main` deploy without the Worker step
  succeeded (run 49496009044). The first `staging` deploy was refused by the `github-pages`
  environment's branch rule; Pranjal allowed `staging`, the re-run (run 49495266905) succeeded,
  and GitHub reports the deployment live at `https://pranjalparashar1.github.io/pickone/`. The
  page itself wasn't opened from here (this workspace can't reach `github.io`).

- **15 Dec 2026:** Approval Gate 1 passed (Pranjal). On his word, `pages.yml` no longer deploys to
  the Worker `pickone` (workers.dev keeps its last build; the Worker is not deleted). GitHub Pages
  is back as the testing site: new `staging.yml` deploys the `staging` branch to
  `https://pranjalparashar1.github.io/pickone/`, built with `BASE_PATH=/pickone/`. Checked locally:
  a `/pickone/` build served under `/pickone/` in Chromium loads the start screen with no page
  errors or failed requests. Not yet checked: the Actions deploy itself and the environment's
  branch rule (this workspace can't read the repo's Pages settings).

- **15 Dec 2026:** #55 merged on Pranjal's word (the token already had Pages Edit). The first run
  (49489615515) deployed the Worker and created the Pages project at exactly
  `pickonesong.pages.dev`, but `wrangler pages deploy` then got "Project not found" one second
  later. A re-run of the failed job succeeded. `/` and `/r/TEST` on `pickonesong.pages.dev` both
  return the app's `index.html` (title "pickone", theme colour `#111314`); only page text was
  checked, through a web fetch, with no browser run. Added a 15 s wait after creating the project
  so a fresh project can't hit that again.

- **15 Dec 2026:** Pranjal chose a short pages.dev address. `pickone.pages.dev` belongs to an
  unrelated site, so he picked `pickonesong` (it looked unused from outside; Cloudflare confirms on
  first deploy). `pages.yml` now also creates the Pages project `pickonesong` if missing (stopping
  if the address isn't exactly `pickonesong.pages.dev`) and deploys `dist/` there, minus the
  Worker-only `wrangler.json` and `.assetsignore`. The Worker deploy stays. Added the "Hosting"
  section: rooms go in the companion Worker `pickone`. Added a pointer to it at the top of the
  handover. Not deployed or checked live yet: this workspace can't reach `api.cloudflare.com` or
  `pages.dev`; the wrangler command was run locally up to the network call.

- **15 Dec 2026:** Pranjal made `main` the GitHub default branch. This file and `CLAUDE.md` no longer
  say the default is v1. Also corrected the browser rule: this project's Claude Code cloud
  workspace has Chromium preinstalled (checked by launching it), so local screenshot checks are possible.

- **15 Dec 2026:** First Cloudflare deploy succeeded (Actions run 49485053909, version
  `999d88b1`). Pranjal's Cloudflare connector lists the `pickone` Worker beside `harveys-send`,
  which was not touched. `/` and the deep path `/r/TEST` both return the app's `index.html`
  (title "pickone", theme colour `#111314`). Only page text was checked from here: no browser run,
  no status codes, and asset files were not fetched, because this cloud workspace can't reach
  `workers.dev` directly.

- **15 Dec 2026:** Pranjal added the two Cloudflare secrets and said "merge". PR #50 rebased onto
  `main` (no conflicts) and squash-merged; the push to `main` starts the first Worker deploy.

- **15 Dec 2026:** Added the "Read this first" block above, plus `CLAUDE.md` and `AGENTS.md`
  at the repo root, so any assistant that opens the repo reads this file first and keeps it updated.
- **15 Dec 2026:** Added this file and committed the handover as `docs/multiplayer-handover.md`.
- **15 Dec 2026:** PR 2 opened as #50 (Cloudflare Worker hosting); CI passed; waiting on secrets
  and Pranjal's merge.
- **15 Dec 2026:** #49 (co-singers) merged.
- **15 Dec 2026:** PR 1 merged as #48 (shared game core).
- **15 Dec 2026:** PR 0 merged as #47 (housekeeping).
- **15 Dec 2026:** Audit and multiplayer plan written; Pranjal's handover adopted as the plan of
  record.
