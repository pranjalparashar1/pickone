import { describe, expect, it } from 'vitest'
import { extractModuleScript, isUpdateAvailable } from './update'

describe('update check', () => {
  it('extracts the built module script src regardless of attribute order', () => {
    expect(extractModuleScript('<script type="module" crossorigin src="/assets/index-ABC123.js"></script>')).toBe(
      '/assets/index-ABC123.js',
    )
    expect(extractModuleScript('<script crossorigin src="/pickone/assets/index-XYZ.js" type="module"></script>')).toBe(
      '/pickone/assets/index-XYZ.js',
    )
    expect(extractModuleScript('<html><body>no module</body></html>')).toBeNull()
  })

  it('detects when a newer bundle hash is served by index.html', async () => {
    const fakeFetch = (async () =>
      ({
        ok: true,
        text: async () => '<script type="module" crossorigin src="/assets/index-NEW456.js"></script>',
      }) as Response) as typeof fetch

    expect(
      await isUpdateAvailable('/assets/index-OLD123.js', '/index.html', 'https://pickonesong.pages.dev/', fakeFetch),
    ).toBe('/assets/index-NEW456.js')
    expect(
      await isUpdateAvailable('/assets/index-NEW456.js', '/index.html', 'https://pickonesong.pages.dev/', fakeFetch),
    ).toBeNull()
  })

  it('returns null on network or non-200 errors', async () => {
    const failFetch = (async () => ({ ok: false }) as Response) as typeof fetch
    expect(
      await isUpdateAvailable('/assets/index-OLD123.js', '/index.html', 'https://pickonesong.pages.dev/', failFetch),
    ).toBeNull()
  })
})
