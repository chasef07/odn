import { describe, expect, it } from 'vitest'
import {
  addDays,
  formatClockDuration,
  formatElapsed,
  formatTimeET,
  formatTimeWithSecondsET,
  formatSeconds,
  atHourET,
  currentYearET,
  ageOn,
  businessDayStart,
  dateOnlyFromUtcDate,
  formatDateOnly,
  formatDateOnlyRange,
  formatInstantET,
  formatInstantETStamp,
  hourET,
  isAfterHoursET,
  inclusiveDayCount,
  instantOf,
  mentionsDay,
  nextHourET,
  parseDateOnly,
  parseInstant,
  todayET,
  todayInViewerZone,
  todayUTC,
  utcDateFromDateOnly,
  weekdayET,
  type DateOnly,
} from '../dates'
import { PROCESS_TIME_ZONES, useProcessTimeZone } from './process-time-zone'

function day(value: string): DateOnly {
  const parsed = parseDateOnly(value)
  if (!parsed) throw new Error(`bad fixture ${value}`)
  return parsed
}

function at(iso: string) {
  return instantOf(new Date(iso))
}

describe('parseDateOnly', () => {
  it('accepts real calendar days including leap days and years below 100', () => {
    expect(parseDateOnly('2026-10-17')).toBe('2026-10-17')
    expect(parseDateOnly('2024-02-29')).toBe('2024-02-29')
    expect(parseDateOnly('2000-02-29')).toBe('2000-02-29')
    expect(parseDateOnly('0050-02-28')).toBe('0050-02-28')
    expect(parseDateOnly('0004-02-29')).toBe('0004-02-29')
    expect(parseDateOnly('0001-01-01')).toBe('0001-01-01')
  })

  it('rejects impossible days and non-yyyy-MM-dd strings', () => {
    for (const bad of [
      '0003-02-29',
      '0000-01-01',
      '2023-02-29',
      '2100-02-29',
      '2026-02-30',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '',
      '10/17/2026',
      '2026-10-17T00:00:00Z',
      '2026-1-7',
      ' 2026-10-17',
    ]) {
      expect(parseDateOnly(bad)).toBeNull()
    }
  })
})

describe('date arithmetic and ET formatting', () => {
  it('round-trips a database date column without shifting the day', () => {
    const column = new Date('2026-11-01T00:00:00.000Z')
    expect(dateOnlyFromUtcDate(column)).toBe('2026-11-01')
    expect(utcDateFromDateOnly(day('2026-11-01')).toISOString()).toBe('2026-11-01T00:00:00.000Z')
  })

  it('adds days and counts days inclusively across DST changes and leap days', () => {
    expect(addDays(day('2026-03-07'), 2)).toBe('2026-03-09')
    expect(addDays(day('2026-10-31'), 2)).toBe('2026-11-02')
    expect(addDays(day('2024-02-28'), 1)).toBe('2024-02-29')
    expect(addDays(day('2023-02-28'), 1)).toBe('2023-03-01')
    expect(addDays(day('2026-01-01'), -1)).toBe('2025-12-31')
    expect(inclusiveDayCount(day('2026-11-01'), day('2026-11-08'))).toBe(8)
    expect(inclusiveDayCount(day('2026-03-01'), day('2026-03-09'))).toBe(9)
    expect(inclusiveDayCount(day('2024-02-27'), day('2024-03-01'))).toBe(4)
    expect(inclusiveDayCount(day('2023-02-27'), day('2023-03-01'))).toBe(3)
    expect(inclusiveDayCount(day('2026-10-17'), day('2026-10-17'))).toBe(1)
  })

  it('reads today in ET and UTC from the same instant across midnight', () => {
    const lateEveningET = at('2026-10-17T03:30:00Z')
    expect(todayET(lateEveningET)).toBe('2026-10-16')
    expect(todayUTC(lateEveningET)).toBe('2026-10-17')
    expect(todayET(at('2026-10-17T04:00:00Z'))).toBe('2026-10-17')
    expect(todayET(at('2026-01-17T04:59:00Z'))).toBe('2026-01-16')
    expect(todayET(at('2026-01-17T05:00:00Z'))).toBe('2026-01-17')
  })

  it('formats calendar days, ranges, and ET instants', () => {
    expect(formatDateOnly(day('2026-11-01'))).toBe('November 1, 2026')
    expect(formatDateOnly(day('2026-11-01'), 'long', 'es')).toBe('1 de noviembre de 2026')
    expect(formatDateOnly(day('2024-02-29'), 'medium')).toBe('Feb 29, 2024')
    expect(formatDateOnly(day('2026-01-01'), 'numeric')).toBe('01/01/2026')
    expect(formatDateOnly(day('2026-01-01'), 'short')).toBe('01/01/26')
    expect(formatDateOnlyRange(day('2026-10-09'), day('2026-10-09'))).toBe('Oct 9, 2026')
    expect(formatDateOnlyRange(day('2026-10-09'), day('2026-10-12'))).toBe('Oct 9-12, 2026')
    expect(formatDateOnlyRange(day('2026-10-30'), day('2026-11-02'))).toBe('Oct 30 - Nov 2, 2026')
    expect(formatInstantET(at('2026-10-17T01:30:00Z'))).toBe('Oct 16, 2026, 9:30 PM EDT')
    expect(formatInstantET(at('2026-12-01T17:05:00Z'), { includeYear: false })).toBe(
      'Dec 1, 12:05 PM EST'
    )
    expect(formatInstantETStamp(at('2026-09-30T11:50:00Z'))).toBe('09/30/2026 | 7:50 AM ET')
    expect(formatInstantETStamp(at('2026-12-01T04:05:00Z'))).toBe('11/30/2026 | 11:05 PM ET')
  })

  it('starts the business day at 6am ET, including on DST change days', () => {
    expect(businessDayStart(at('2026-10-17T09:59:00Z')).toISOString()).toBe(
      '2026-10-16T10:00:00.000Z'
    )
    expect(businessDayStart(at('2026-10-17T10:00:00Z')).toISOString()).toBe(
      '2026-10-17T10:00:00.000Z'
    )
    expect(businessDayStart(at('2026-03-08T10:30:00Z')).toISOString()).toBe(
      '2026-03-08T10:00:00.000Z'
    )
    expect(businessDayStart(at('2026-11-01T10:30:00Z')).toISOString()).toBe(
      '2026-10-31T10:00:00.000Z'
    )
    expect(businessDayStart(at('2026-11-01T11:00:00Z')).toISOString()).toBe(
      '2026-11-01T11:00:00.000Z'
    )
  })
})

describe.each(PROCESS_TIME_ZONES)('todayInViewerZone in %s', (zone) => {
  useProcessTimeZone(zone)

  it('reads the viewer day in the runtime zone', () => {
    const instant = at('2026-10-17T03:30:00Z')
    const expected = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(instant)
    expect(todayInViewerZone(instant)).toBe(expected)
  })
})

describe('ageOn', () => {
  it('ages up on the birthday, not the day before', () => {
    expect(ageOn(day('2008-10-17'), day('2026-10-16'))).toBe(17)
    expect(ageOn(day('2008-10-17'), day('2026-10-17'))).toBe(18)
    expect(ageOn(day('2008-12-31'), day('2027-01-01'))).toBe(18)
  })

  it('ages a leap-day birthday up on March 1 in a common year', () => {
    expect(ageOn(day('2008-02-29'), day('2026-02-28'))).toBe(17)
    expect(ageOn(day('2008-02-29'), day('2026-03-01'))).toBe(18)
    expect(ageOn(day('2008-02-29'), day('2028-02-29'))).toBe(20)
  })
})

describe('parseInstant', () => {
  it('reads an ISO instant and refuses text that is not one', () => {
    expect(parseInstant('2026-10-17T01:30:00.000Z')?.toISOString()).toBe('2026-10-17T01:30:00.000Z')
    expect(parseInstant('not a date')).toBeNull()
    expect(parseInstant('')).toBeNull()
  })
})

describe('currentYearET', () => {
  it('turns the year at midnight ET, not UTC', () => {
    expect(currentYearET(at('2027-01-01T04:59:00Z'))).toBe(2026)
    expect(currentYearET(at('2027-01-01T05:00:00Z'))).toBe(2027)
  })
})

describe('instantOf', () => {
  it('refuses an invalid Date', () => {
    expect(() => instantOf(new Date('not a date'))).toThrow(RangeError)
  })
})

describe('hourET', () => {
  it('reads the hour on the business clock, including on DST change days', () => {
    expect(hourET(at('2026-11-19T04:59:59Z'))).toBe(23)
    expect(hourET(at('2026-11-19T05:00:00Z'))).toBe(0)
    expect(hourET(at('2026-11-19T11:59:59Z'))).toBe(6)
    expect(hourET(at('2026-11-19T12:00:00Z'))).toBe(7)
    expect(hourET(at('2026-07-01T10:59:59Z'))).toBe(6)
    expect(hourET(at('2026-07-01T11:00:00Z'))).toBe(7)
    expect(hourET(at('2026-11-01T05:30:00Z'))).toBe(1)
    expect(hourET(at('2026-11-01T06:30:00Z'))).toBe(1)
  })
})

describe('isAfterHoursET', () => {
  it('is true from midnight until 7am on the business clock, in winter and summer', () => {
    expect(isAfterHoursET(at('2026-11-19T04:59:59Z'))).toBe(false)
    expect(isAfterHoursET(at('2026-11-19T05:00:00Z'))).toBe(true)
    expect(isAfterHoursET(at('2026-11-19T11:59:59Z'))).toBe(true)
    expect(isAfterHoursET(at('2026-11-19T12:00:00Z'))).toBe(false)
    expect(isAfterHoursET(at('2026-07-01T03:59:59Z'))).toBe(false)
    expect(isAfterHoursET(at('2026-07-01T04:00:00Z'))).toBe(true)
    expect(isAfterHoursET(at('2026-07-01T10:59:59Z'))).toBe(true)
    expect(isAfterHoursET(at('2026-07-01T11:00:00Z'))).toBe(false)
  })
})

describe('nextHourET', () => {
  it('is the first time after the instant that the business clock reads that hour', () => {
    expect(nextHourET(at('2026-11-19T05:00:00Z'), 7).toISOString()).toBe('2026-11-19T12:00:00.000Z')
    expect(nextHourET(at('2026-11-19T11:59:59Z'), 7).toISOString()).toBe('2026-11-19T12:00:00.000Z')
    expect(nextHourET(at('2026-11-19T12:00:00Z'), 7).toISOString()).toBe('2026-11-20T12:00:00.000Z')
    expect(nextHourET(at('2026-11-20T03:00:00Z'), 7).toISOString()).toBe('2026-11-20T12:00:00.000Z')
  })

  it('follows the clock across DST changes', () => {
    expect(nextHourET(at('2026-03-08T05:30:00Z'), 7).toISOString()).toBe('2026-03-08T11:00:00.000Z')
    expect(nextHourET(at('2026-10-31T23:00:00Z'), 7).toISOString()).toBe('2026-11-01T12:00:00.000Z')
  })
})

describe('weekdayET', () => {
  it('reads the ISO weekday on the business clock', () => {
    expect(weekdayET(at('2026-12-07T04:59:59Z'))).toBe(7)
    expect(weekdayET(at('2026-12-07T05:00:00Z'))).toBe(1)
    expect(weekdayET(at('2026-12-12T15:00:00Z'))).toBe(6)
  })
})

describe('atHourET', () => {
  it('is that hour on the business clock of that day, in standard and daylight time', () => {
    expect(atHourET(day('2026-12-07'), 9).toISOString()).toBe('2026-12-07T14:00:00.000Z')
    expect(atHourET(day('2026-07-06'), 9).toISOString()).toBe('2026-07-06T13:00:00.000Z')
  })
})

describe('formatElapsed', () => {
  it('shows minutes, then hours and minutes, then days and hours, never negative', () => {
    const start = at('2026-12-07T14:00:00Z')
    expect(formatElapsed(start, at('2026-12-07T14:09:59Z'))).toBe('9m')
    expect(formatElapsed(start, at('2026-12-07T16:05:00Z'))).toBe('2h 5m')
    expect(formatElapsed(start, at('2026-12-09T17:00:00Z'))).toBe('2d 3h')
    expect(formatElapsed(start, at('2026-12-07T13:00:00Z'))).toBe('0m')
  })

  it('formats a count of seconds the same way', () => {
    expect(formatSeconds(3 * 3600 + 120)).toBe('3h 2m')
  })
})

describe('formatClockDuration', () => {
  it.each([
    ['2026-12-07T14:00:00.900Z', '0:00'],
    ['2026-12-07T14:04:07Z', '4:07'],
    ['2026-12-07T15:02:09Z', '1:02:09'],
    ['2026-12-07T13:59:00Z', '0:00'],
  ])('counts from 14:00 to %s as %s', (end, expected) => {
    expect(formatClockDuration(new Date('2026-12-07T14:00:00Z'), new Date(end))).toBe(expected)
  })
})

describe('ET clock times', () => {
  it('follows daylight saving time', () => {
    expect(formatTimeET(instantOf(new Date('2026-12-07T14:05:09Z')))).toBe('9:05 AM EST')
    expect(formatTimeET(instantOf(new Date('2026-07-07T14:05:09Z')))).toBe('10:05 AM EDT')
    expect(formatTimeWithSecondsET(instantOf(new Date('2026-12-07T14:05:09Z')))).toBe('9:05:09 AM')
  })
})

describe('mentionsDay', () => {
  const dec19 = day('2026-12-19')

  it.each([
    'the one from December 19, 2026',
    'submitted Dec 19',
    'Dec. 19th please',
    'on 19 December',
    'the 19th of December',
    'paid 12/19',
    'note for 12/19/2026',
    'starting 2026-12-19',
  ])('finds the day in "%s"', (text) => {
    expect(mentionsDay(text, dec19)).toBe(true)
  })

  it.each([
    'December 1',
    'December 190',
    'on 12/1',
    '112/19',
    '12/190',
    'the 19th',
    'November 19',
    '9 December',
    '2026-12-190',
  ])('does not find it in "%s"', (text) => {
    expect(mentionsDay(text, dec19)).toBe(false)
  })

  it('reads a single-digit month and day with or without a leading zero', () => {
    expect(mentionsDay('on 1/5', day('2027-01-05'))).toBe(true)
    expect(mentionsDay('on 01/05/2027', day('2027-01-05'))).toBe(true)
    expect(mentionsDay('January 05', day('2027-01-05'))).toBe(true)
    expect(mentionsDay('on 11/5', day('2027-01-05'))).toBe(false)
  })
})
