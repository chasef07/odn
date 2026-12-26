import { describe, expect, it } from 'vitest'
import {
  guessOrder,
  pickOrder,
  referencedOrders,
  type MatchableOrder,
} from '../workflows/match-order'
import type { InboundEmail } from '../types'

const NOW = '2026-12-20T15:00:00.000Z'

const EMAIL: InboundEmail = {
  gmailMessageId: 'msg_1',
  threadId: 'thread_1',
  from: 'Sam Sample <sam.sample@example.com>',
  subject: 'My note',
  bodyText: 'Hello, I have a question about my note.',
  receivedAt: NOW,
  lastSystemEmail: null,
}

function hoursBefore(hours: number, from = NOW): Date {
  return new Date(new Date(from).getTime() - hours * 60 * 60 * 1000)
}

function order(id: string, overrides: Partial<MatchableOrder> = {}): MatchableOrder {
  return {
    id: `${id}-0000-4000-8000-000000000001`,
    status: 'APPROVED',
    createdAt: hoursBefore(24 * 30),
    firstDayOff: new Date('2026-11-20T00:00:00.000Z'),
    lastDayOff: new Date('2026-11-21T00:00:00.000Z'),
    ...overrides,
  }
}

const OLD = order('aaaaaaa1')
const OLDER = order('aaaaaaa2', {
  createdAt: hoursBefore(24 * 60),
  firstDayOff: new Date('2026-10-20T00:00:00.000Z'),
  lastDayOff: new Date('2026-10-21T00:00:00.000Z'),
})

const STARTED = hoursBefore(24 * 15).toISOString()
const CHASE = {
  ...EMAIL,
  history: [{ from: 'patient' as const, text: 'Subject: Form\n\nPlease fill it', sentAt: STARTED }],
}

describe('pickOrder', () => {
  const maybe = order('bbbbbbb1', { status: 'MAYBE', createdAt: hoursBefore(100) })
  const denied = order('bbbbbbb2', { status: 'DENIED', createdAt: hoursBefore(200) })
  const reviewing = order('bbbbbbb3', { status: 'PENDING_REVIEW', createdAt: hoursBefore(100) })
  const twin = order('bbbbbbb7', { createdAt: hoursBefore(100.5) })
  const maybeTwo = order('bbbbbbb5', { status: 'MAYBE', createdAt: hoursBefore(120) })

  it.each([
    ['maybe_reply', [OLD, maybe, OLDER], maybe],
    ['denied_followup', [OLD, denied], denied],
    ['note_status', [OLD, reviewing], reviewing],
    ['note_status', [OLD, maybe], maybe],
    ['refund', [OLD, maybe], null],
    ['maybe_reply', [maybe, maybeTwo], null],
    ['note_status', [reviewing, twin], null],
    ['extension', [OLD, OLDER], null],
  ] as const)('by state, %s: only one order in the state is picked', (tag, orders, expected) => {
    expect(pickOrder([...orders], EMAIL, tag)).toBe(expected)
  })

  const recent = order('ccccccc1', { createdAt: hoursBefore(71) })
  const stale = order('ccccccc2', { createdAt: hoursBefore(73) })
  const beforeThread = order('ccccccc5', { createdAt: hoursBefore(1, STARTED) })
  const sinceThread = order('ccccccc6', { createdAt: hoursBefore(2) })
  const afterThread = order('ccccccc4', { createdAt: hoursBefore(24 * 5) })
  const sibling = order('ccccccc8', { createdAt: hoursBefore(39.5) })
  const sameDay = order('ccccccc9', { createdAt: hoursBefore(39) })

  it.each([
    ['newest within 72 hours', [OLD, recent], EMAIL, recent],
    ['newest older than 72 hours', [OLD, stale], EMAIL, null],
    ['two bought within an hour', [sameDay, sibling, OLD], EMAIL, null],
    [
      'bought just before the thread began, not one since',
      [sinceThread, beforeThread, OLD],
      CHASE,
      beforeThread,
    ],
    ['bought after the thread began', [OLD, afterThread], CHASE, null],
  ] as const)('by purchase time: %s', (_name, orders, email, expected) => {
    expect(pickOrder([...orders], email, 'form')).toBe(expected)
  })

  const submitted = order('ddddddd1', { createdAt: new Date('2026-12-13T18:00:00.000Z') })
  const yesterday = order('ddddddd2', { createdAt: new Date('2026-12-19T18:00:00.000Z') })
  const earlier = {
    ...EMAIL,
    bodyText: 'Any news?',
    history: [
      {
        from: 'patient' as const,
        text: 'Subject: Dates\n\nPlease change Oct 20 to Oct 19',
        sentAt: hoursBefore(2).toISOString(),
      },
    ],
  }

  it.each([
    [
      'the days named',
      [OLD, OLDER],
      'The note for November 20 needs one more day.',
      'extension',
      OLD,
    ],
    [
      'the day after the last day',
      [OLD, OLDER],
      'Still sick, can it also cover 11/22?',
      'extension',
      OLD,
    ],
    [
      'the submitted date',
      [submitted, OLD, OLDER],
      'The one submitted December 13, 2026',
      'note_status',
      submitted,
    ],
    [
      '"paid for yesterday"',
      [OLD, yesterday],
      'I did not get the note I paid for yesterday.',
      'note_status',
      yesterday,
    ],
    [
      'dates that fit two orders',
      [OLD, OLDER],
      'About November 20 and October 20.',
      'dates_wrong',
      null,
    ],
  ] as const)('by dates: %s', (_name, orders, bodyText, tag, expected) => {
    expect(pickOrder([...orders], { ...EMAIL, bodyText }, tag)).toBe(expected)
  })

  it('reads dates in an earlier patient message of the thread', () => {
    expect(pickOrder([OLD, OLDER], earlier, 'dates_wrong')).toBe(OLDER)
  })

  const robin = { ...OLD, patientFirstName: 'Robin' }

  it.each([
    [
      'the only order under the name written',
      [robin, { ...OLDER, patientFirstName: 'Casey' }],
      'Thanks, Casey',
      1,
    ],
    [
      'a name inside another word',
      [robin, { ...OLDER, patientFirstName: 'Cas' }],
      'In case it helps',
      null,
    ],
    [
      'a name on every order',
      [robin, { ...OLDER, patientFirstName: 'Robin' }],
      'Thanks, Robin',
      null,
    ],
    [
      'an everyday word as a name',
      [OLD, { ...OLDER, patientFirstName: 'May' }],
      'May I get the dates changed in May?',
      null,
    ],
  ] as const)('by first name: %s', (_name, orders, bodyText, index) => {
    const picked = pickOrder([...orders], { ...EMAIL, bodyText }, 'form')
    expect(picked).toBe(index === null ? null : orders[index])
  })

  it('trusts the one order in the state the email answers over the newest one', () => {
    const newMaybe = order('eeeeeee1', { status: 'MAYBE', createdAt: hoursBefore(100) })
    const fresh = order('eeeeeee2', { createdAt: hoursBefore(2) })
    expect(pickOrder([fresh, newMaybe], EMAIL, 'maybe_reply')).toBe(newMaybe)
    const both = order('eeeeeee3', {
      status: 'MAYBE',
      createdAt: hoursBefore(0.5),
      firstDayOff: new Date('2026-12-21T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-23T00:00:00.000Z'),
    })
    const email = { ...EMAIL, bodyText: 'December 21' }
    expect(pickOrder([both, OLD], email, 'maybe_reply')).toBe(both)
  })

  it('trusts the days the patient names over the newest order', () => {
    const fresh = order('eeeeeee2', { createdAt: hoursBefore(2) })
    const dated = order('eeeeeee4', {
      createdAt: hoursBefore(200),
      firstDayOff: new Date('2026-10-05T00:00:00.000Z'),
      lastDayOff: new Date('2026-10-06T00:00:00.000Z'),
    })
    const email = { ...EMAIL, bodyText: 'My October 5 note' }
    expect(pickOrder([fresh, dated], email, 'note_status')).toBe(dated)
    expect(pickOrder([fresh, dated], email, 'dates_wrong')).toBeNull()
  })

  it('does not take the day after a note as naming that note over a newer order', () => {
    const past = order('eeeeeee7', {
      createdAt: hoursBefore(24 * 15),
      firstDayOff: new Date('2026-12-05T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-07T00:00:00.000Z'),
    })
    const waiting = order('eeeeeee8', { status: 'PENDING_REVIEW', createdAt: hoursBefore(20) })
    const email = { ...EMAIL, bodyText: 'Where is my note? My boss needs it by December 8.' }
    expect(pickOrder([waiting, past], email, 'note_status')).not.toBe(past)
  })

  it('does not fall back to an old order when a newer one was denied', () => {
    const march = order('eeeeeee9', { createdAt: hoursBefore(24 * 270) })
    const denied = order('eeeeeeea', { status: 'DENIED', createdAt: hoursBefore(24 * 5) })
    expect(pickOrder([denied, march], EMAIL, 'note_status')).not.toBe(march)
  })

  it('uses the only order that was not denied, except for a refund', () => {
    const live = order('eeeeeee5', { createdAt: hoursBefore(300) })
    const denied = order('eeeeeee6', { status: 'DENIED', createdAt: hoursBefore(299.5) })
    expect(pickOrder([denied, live], EMAIL, 'dates_wrong')).toBe(live)
    expect(pickOrder([denied, live], EMAIL, 'refund')).toBeNull()
  })
})

describe('referencedOrders', () => {
  const list = '#AAAAAAA1, submitted November 20, 2026\n#AAAAAAA2, submitted October 20, 2026'
  const asked = [{ from: 'us' as const, text: `Which request?\n\n${list}`, sentAt: NOW }]

  it('finds every order whose reference the patient wrote, in the subject or the thread', () => {
    const email = {
      ...EMAIL,
      subject: 'Re: form #AAAAAAA1',
      bodyText: 'Hello',
      history: [
        { from: 'patient' as const, text: 'and also aaaaaaa2', sentAt: NOW },
        { from: 'us' as const, text: '#BBBBBBB1, submitted December 1, 2026', sentAt: NOW },
      ],
    }
    expect(referencedOrders([OLD, OLDER, order('bbbbbbb1')], email)).toEqual([OLD, OLDER])
  })

  it('ignores references quoted back from our list unless the patient pasted a line as the answer', () => {
    const quoted = {
      ...EMAIL,
      bodyText: `The first one, #AAAAAAA1 please\n\n${list}\n> ${list}`,
      history: asked,
    }
    expect(referencedOrders([OLD, OLDER], quoted)).toEqual([OLD])
    const pasted = { ...EMAIL, bodyText: '#AAAAAAA2, submitted October 20, 2026', history: asked }
    expect(referencedOrders([OLD, OLDER], pasted)).toEqual([OLDER])
  })

  it('goes by the newest message when it names an order itself', () => {
    const email = {
      ...EMAIL,
      subject: 'Re: status',
      bodyText: 'And what about #AAAAAAA2?',
      history: [{ from: 'patient' as const, text: 'Status of #AAAAAAA1?', sentAt: NOW }],
    }
    expect(referencedOrders([OLD, OLDER], email)).toEqual([OLDER])
  })
})

describe('guessOrder', () => {
  it('is sure of an only order unless it is more than 30 days old', () => {
    const fresh = order('ddddddd1', { createdAt: hoursBefore(24 * 29) })
    const old = order('ddddddd2', { createdAt: hoursBefore(24 * 31) })
    expect(guessOrder([fresh], EMAIL, null)).toEqual({ order: fresh, sure: true })
    expect(guessOrder([old], EMAIL, null)).toEqual({ order: old, sure: false })
  })
})
