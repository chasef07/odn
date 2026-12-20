import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseIntake } from '@/lib/intake'
import { cases, now } from './fixtures/intake-cases'

beforeAll(() => {
  vi.useFakeTimers({ now, toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('intake verdicts', () => {
  it('assigns valid, rule_failure, and shape_failure verdicts for every intake fixture', () => {
    for (const [label, draft, expected] of cases) {
      expect(parseIntake(draft).kind, label).toBe(expected)
    }
  })
})
