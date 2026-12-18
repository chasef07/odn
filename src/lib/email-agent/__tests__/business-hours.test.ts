import { describe, expect, it } from 'vitest'
import { parseInstant, type Instant } from '@/lib/dates'
import { isWithinBusinessHours, nextOpening, offlineLine } from '../business-hours'

function at(value: string): Instant {
  const instant = parseInstant(value)
  if (!instant) throw new Error(`bad instant ${value}`)
  return instant
}

describe('business hours', () => {
  it('is open from 8am to midnight Eastern every day', () => {
    expect(isWithinBusinessHours(at('2026-12-07T13:00:00.000Z'))).toBe(true)
    expect(isWithinBusinessHours(at('2026-12-07T12:59:59.000Z'))).toBe(false)
    expect(isWithinBusinessHours(at('2026-12-08T04:59:59.000Z'))).toBe(true)
    expect(isWithinBusinessHours(at('2026-12-08T05:00:00.000Z'))).toBe(false)
    expect(isWithinBusinessHours(at('2026-12-05T15:00:00.000Z'))).toBe(true)
    expect(isWithinBusinessHours(at('2026-12-06T22:00:00.000Z'))).toBe(true)
  })

  it('opens next at 8am the same morning', () => {
    expect(nextOpening(at('2026-12-07T06:00:00.000Z'))).toEqual(at('2026-12-07T13:00:00.000Z'))
    expect(nextOpening(at('2026-12-06T05:30:00.000Z'))).toEqual(at('2026-12-06T13:00:00.000Z'))
  })

  it('uses daylight time in summer', () => {
    expect(nextOpening(at('2026-07-04T05:00:00.000Z'))).toEqual(at('2026-07-04T12:00:00.000Z'))
  })

  it('adds the offline line only between midnight and 8am', () => {
    expect(offlineLine(at('2026-12-07T15:00:00.000Z'))).toBe('')
    expect(offlineLine(at('2026-12-05T23:00:00.000Z'))).toBe('')
    expect(offlineLine(at('2026-12-08T06:00:00.000Z'))).toBe(
      '\n\nOur team is offline right now and will be back at 8am Eastern on December 8, 2026.'
    )
  })
})
