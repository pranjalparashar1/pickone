/** Lightweight update check: compares the live index.html's module bundle path against the running page
 *  and reloads when a newer deploy is available (never mid-game, and guarded against reload loops). */

const RELOAD_KEY = 'pickone:reloaded-for'
const MIN_INTERVAL_MS = 30_000

const MODULE_SCRIPT_RE =
  /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["']|<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*\btype=["']module["']/i

export function extractModuleScript(html: string): string | null {
  const m = MODULE_SCRIPT_RE.exec(html)
  return m?.[1] ?? m?.[2] ?? null
}

function normalizePath(src: string, base: string): string | null {
  try {
    return new URL(src, base).pathname
  } catch {
    return null
  }
}

export async function isUpdateAvailable(
  currentSrc: string | null,
  indexUrl: string,
  baseHref: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  if (!currentSrc) return null
  const currentPath = normalizePath(currentSrc, baseHref)
  if (!currentPath) return null
  try {
    const res = await fetcher(indexUrl, { cache: 'no-store' })
    if (!res.ok) return null
    const nextSrc = extractModuleScript(await res.text())
    if (!nextSrc) return null
    const nextPath = normalizePath(nextSrc, baseHref)
    if (!nextPath || nextPath === currentPath) return null
    return nextPath
  } catch {
    return null
  }
}

export function startUpdateCheck(canReload: () => boolean): () => void {
  if (!import.meta.env.PROD) return () => {}
  const currentSrc = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src') ?? null
  if (!currentSrc) return () => {}

  const indexUrl = `${import.meta.env.BASE_URL}index.html`
  let lastCheck = 0
  let inFlight = false

  const check = async (force = false) => {
    if (inFlight || !canReload()) return
    const now = Date.now()
    if (!force && now - lastCheck < MIN_INTERVAL_MS) return
    lastCheck = now
    inFlight = true
    try {
      const nextPath = await isUpdateAvailable(currentSrc, indexUrl, location.href)
      if (!nextPath || !canReload()) return
      try {
        if (sessionStorage.getItem(RELOAD_KEY) === nextPath) return
        sessionStorage.setItem(RELOAD_KEY, nextPath)
      } catch {
        /* ignore storage restrictions */
      }
      location.reload()
    } finally {
      inFlight = false
    }
  }

  const onVisibility = () => {
    if (document.visibilityState === 'visible') void check()
  }
  const onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) void check(true)
  }

  void check(true)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pageshow', onPageShow)
  return () => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pageshow', onPageShow)
  }
}
