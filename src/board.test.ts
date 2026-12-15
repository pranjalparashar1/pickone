import { expect, it } from 'vitest'
import { shareLabels } from './components/Board'
it('share labels never show two different counts as the same number', () => {
  const t = 256_847_155 + 255_919_587 + 1_000_000_000
  const [a, b] = shareLabels([256_847_155 / t, 255_919_587 / t, 1e9 / t])
  expect(a).not.toBe(b)
  expect(shareLabels([0.34, 0.042, 0.008])).toEqual(['34%', '4.2%', '0.8%'])
})
