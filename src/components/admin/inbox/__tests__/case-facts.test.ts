import { describe, expect, it } from 'vitest'
import type { DateOnly } from '@/lib/dates'
import { carryEdits, requestedChart, savedChart } from '../chart-edits'
import { orderEmails } from '../order-emails'
import { latestPatientDates } from '../patient-dates'
import { message, ORDER, outcomeWith, request } from './fixtures'

const day = (value: string) => value as DateOnly
const SAVED = savedChart(ORDER)
const ON_ORDER = { firstDay: day('2026-12-01'), lastDay: day('2026-12-02') }
const hour = (value: number) => new Date(`2026-12-03T0${value}:00:00.000Z`)

describe('requestedChart', () => {
  it('lays what each note request asks for over the saved chart', () => {
    const chart = requestedChart(
      SAVED,
      [
        request('dates', { proposed: { lastDay: '2026-12-05' } }),
        request('diagnosis', { kind: 'DIAGNOSIS', proposed: { diagnosis: ' Influenza ' } }),
        request('refund', { kind: 'REFUND', proposed: { firstDay: '2026-11-01' } }),
      ],
      null
    )

    expect(chart).toEqual({ ...SAVED, lastDayOff: '2026-12-05', diagnosis: 'Influenza' })
  })

  it('takes the latest dates the patient gave only for an answer to a Maybe', () => {
    const answered = { firstDay: day('2026-12-01'), lastDay: day('2026-12-03') }

    expect(
      requestedChart(SAVED, [request('a', { kind: 'MAYBE_REPLY' })], answered).lastDayOff
    ).toBe('2026-12-03')
    expect(requestedChart(SAVED, [request('a')], answered)).toEqual(SAVED)
  })
})

describe('carryEdits', () => {
  it('keeps typed fields and takes every other field from the new chart', () => {
    const typed = { ...SAVED, diagnosis: 'Typed' }
    const after = { ...SAVED, diagnosis: 'Changed elsewhere', symptoms: ['Cough'] }

    expect(carryEdits(typed, SAVED, after)).toEqual({ ...after, diagnosis: 'Typed' })
  })
})

describe('latestPatientDates', () => {
  const said = (id: string, at: Date, extracted: Record<string, string>) =>
    message(id, { sentAt: at, outcome: outcomeWith(extracted) })

  it('reads the newest message that names a date and fills the other day from the order', () => {
    const found = latestPatientDates(
      [
        said('m1', hour(1), { firstDay: '2026-11-01', lastDay: '2026-11-02' }),
        said('m2', hour(2), { lastDay: '2026-12-06' }),
        message('m3', { sentAt: hour(3) }),
      ],
      ON_ORDER,
      null
    )

    expect(found).toEqual({ firstDay: '2026-12-01', lastDay: '2026-12-06' })
  })

  it('ignores dates from before the Maybe email, and dates that run backwards', () => {
    const early = said('m1', hour(1), { firstDay: '2026-12-01', lastDay: '2026-12-09' })
    const backwards = said('m2', hour(3), { firstDay: '2026-12-09', lastDay: '2026-12-01' })

    expect(latestPatientDates([early], ON_ORDER, hour(2))).toBeNull()
    expect(latestPatientDates([backwards], ON_ORDER, hour(2))).toBeNull()
  })
})

describe('orderEmails', () => {
  it('lists each email the order sent, in plain words', () => {
    expect(orderEmails([ORDER])).toEqual([])
    const sent = orderEmails([
      {
        ...ORDER,
        maybeEmailSentAt: hour(1),
        maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
        maybeApprovedDays: 1,
        approvalEmailSentAt: hour(2),
        denialEmailSentAt: hour(3),
        denialReason: 'Other',
        denialNote: 'Outside our states',
        followUpEmailSentAt: hour(4),
      },
    ])

    expect(sent.map((email) => email.text)).toEqual([
      'Maybe email sent: offered up to 1 day',
      'Note email sent (most recent)',
      'Denial email sent: Other: Outside our states',
      'Follow-up email sent',
    ])
  })
})
