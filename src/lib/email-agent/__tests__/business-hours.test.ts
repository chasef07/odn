import { describe, expect, it } from 'vitest'
import { parseInstant, type Instant } from '@/lib/dates'
import { isWithinBusinessHours, nextOpening, offlineLine } from '../business-hours'

function at(value: string): Instant {
  const instant = parseInstant(value)
  if (!instant) throw new Error(`bad instant ${value}`)
  return instant
}

describe('business hours', () => {
  it('is open from 9 to 5 Eastern on weekdays', () => {
    expect(isWithinBusinessHours(at('2026-12-07T14:00:00.000Z'))).toBe(true)
    expect(isWithinBusinessHours(at('2026-12-07T13:59:59.000Z'))).toBe(false)
    expect(isWithinBusinessHours(at('2026-12-07T21:59:59.000Z'))).toBe(true)
    expect(isWithinBusinessHours(at('2026-12-07T22:00:00.000Z'))).toBe(false)
    expect(isWithinBusinessHours(at('2026-12-05T15:00:00.000Z'))).toBe(false)
  })

  it('opens next on the same morning, the next weekday, or Monday after a weekend', () => {
    expect(nextOpening(at('2026-12-07T12:00:00.000Z'))).toEqual(at('2026-12-07T14:00:00.000Z'))
    expect(nextOpening(at('2026-12-08T23:00:00.000Z'))).toEqual(at('2026-12-09T14:00:00.000Z'))
    expect(nextOpening(at('2026-12-04T23:00:00.000Z'))).toEqual(at('2026-12-07T14:00:00.000Z'))
  })

  it('uses daylight time in summer', () => {
    expect(nextOpening(at('2026-07-04T12:00:00.000Z'))).toEqual(at('2026-07-06T13:00:00.000Z'))
  })

  it('adds the offline line only out of hours', () => {
    expect(offlineLine(at('2026-12-07T15:00:00.000Z'))).toBe('')
    expect(offlineLine(at('2026-12-07T23:00:00.000Z'))).toBe(
      '\n\nOur team is offline right now and will be back at 9am Eastern on December 8, 2026.'
    )
  })
})
