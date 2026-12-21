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

describe('pickOrder', () => {
  it('picks nothing when no rung applies', () => {
    expect(pickOrder([OLD, OLDER], EMAIL, 'extension')).toBeNull()
  })

  it('picks the only MAYBE order for an answer to the doctor, however old it is', () => {
    const maybe = order('bbbbbbb1', { status: 'MAYBE', createdAt: hoursBefore(100) })
    expect(pickOrder([OLD, maybe, OLDER], EMAIL, 'maybe_reply')).toBe(maybe)
  })

  it('picks the only denied order for a denial follow-up', () => {
    const denied = order('bbbbbbb2', { status: 'DENIED', createdAt: hoursBefore(200) })
    expect(pickOrder([OLD, denied], EMAIL, 'denied_followup')).toBe(denied)
  })

  it.each(['PENDING_REVIEW', 'MAYBE'] as const)(
    'picks the only order under review (%s) for a status question',
    (status) => {
      const reviewing = order('bbbbbbb3', { status, createdAt: hoursBefore(100) })
      expect(pickOrder([OLD, reviewing], EMAIL, 'note_status')).toBe(reviewing)
    }
  )

  it('does not answer a status question from the state of an order bought with another', () => {
    const reviewing = order('bbbbbbb6', { status: 'PENDING_REVIEW', createdAt: hoursBefore(100) })
    const twin = order('bbbbbbb7', { createdAt: hoursBefore(100.5) })
    expect(pickOrder([reviewing, twin], EMAIL, 'note_status')).toBeNull()
    const maybe = { ...reviewing, status: 'MAYBE' as const }
    expect(pickOrder([maybe, twin], EMAIL, 'maybe_reply')).toBe(maybe)
  })

  it('does not use the implied state for another kind of request', () => {
    const maybe = order('bbbbbbb1', { status: 'MAYBE', createdAt: hoursBefore(100) })
    expect(pickOrder([OLD, maybe], EMAIL, 'refund')).toBeNull()
  })

  it('picks nothing by state when two orders are in it', () => {
    const one = order('bbbbbbb4', { status: 'MAYBE', createdAt: hoursBefore(100) })
    const two = order('bbbbbbb5', { status: 'MAYBE', createdAt: hoursBefore(120) })
    expect(pickOrder([one, two], EMAIL, 'maybe_reply')).toBeNull()
  })

  it('picks the newest order bought within 72 hours', () => {
    const recent = order('ccccccc1', { createdAt: hoursBefore(71) })
    expect(pickOrder([OLD, recent], EMAIL, 'refund')).toBe(recent)
  })

  it('does not pick the newest order once it is older than 72 hours', () => {
    const stale = order('ccccccc2', { createdAt: hoursBefore(73) })
    expect(pickOrder([OLD, stale], EMAIL, 'refund')).toBeNull()
  })

  it('counts the 72 hours from the first email of the thread', () => {
    const started = hoursBefore(24 * 15).toISOString()
    const bought = order('ccccccc3', { createdAt: hoursBefore(1, started) })
    const chase = {
      ...EMAIL,
      history: [
        { from: 'patient' as const, text: 'Subject: Form\n\nPlease fill it', sentAt: started },
      ],
    }
    expect(pickOrder([OLD, bought], chase, 'form')).toBe(bought)
  })

  it('picks the order bought just before the thread began over one bought since', () => {
    const started = hoursBefore(24 * 15).toISOString()
    const bought = order('ccccccc5', { createdAt: hoursBefore(1, started) })
    const since = order('ccccccc6', { createdAt: hoursBefore(2) })
    const chase = {
      ...EMAIL,
      history: [
        { from: 'patient' as const, text: 'Subject: Form\n\nPlease fill it', sentAt: started },
      ],
    }
    expect(pickOrder([since, bought, OLD], chase, 'form')).toBe(bought)
  })

  it('does not count from the thread start for an order bought after it', () => {
    const started = hoursBefore(24 * 15).toISOString()
    const later = order('ccccccc4', { createdAt: hoursBefore(24 * 5) })
    const chase = {
      ...EMAIL,
      history: [
        { from: 'patient' as const, text: 'Subject: Form\n\nPlease fill it', sentAt: started },
      ],
    }
    expect(pickOrder([OLD, later], chase, 'form')).toBeNull()
  })

  it('does not pick the newest of two orders bought within an hour of each other', () => {
    const one = order('ccccccc5', { createdAt: hoursBefore(39) })
    const sibling = order('ccccccc6', { createdAt: hoursBefore(39.5) })
    expect(pickOrder([one, sibling, OLD], EMAIL, 'form')).toBeNull()
  })

  it('picks the order whose days the patient names', () => {
    const email = { ...EMAIL, bodyText: 'The note for November 20 needs one more day.' }
    expect(pickOrder([OLD, OLDER], email, 'extension')).toBe(OLD)
  })

  it('picks the order when the patient asks for the day right after its last day', () => {
    const email = { ...EMAIL, bodyText: 'Still sick, can it also cover 11/22?' }
    expect(pickOrder([OLD, OLDER], email, 'extension')).toBe(OLD)
  })

  it('picks the order by the date it was submitted, as our list writes it', () => {
    const bought = order('ddddddd1', { createdAt: new Date('2026-12-13T18:00:00.000Z') })
    const email = { ...EMAIL, bodyText: 'The one submitted December 13, 2026' }
    expect(pickOrder([bought, OLD, OLDER], email, 'note_status')).toBe(bought)
  })

  it('picks the only order bought the day before for "paid for yesterday"', () => {
    const bought = order('ddddddd2', { createdAt: new Date('2026-12-19T18:00:00.000Z') })
    const stale = order('ddddddd3', { createdAt: hoursBefore(24 * 4) })
    const email = { ...EMAIL, bodyText: 'I did not get the note I paid for yesterday.' }
    expect(pickOrder([stale, bought, OLD], { ...email, receivedAt: NOW }, 'note_status')).toBe(
      bought
    )
  })

  it('reads dates in an earlier patient message of the thread', () => {
    const email = {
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
    expect(pickOrder([OLD, OLDER], email, 'dates_wrong')).toBe(OLDER)
  })

  it('picks nothing when the dates named fit two orders', () => {
    const email = { ...EMAIL, bodyText: 'About November 20 and October 20.' }
    expect(pickOrder([OLD, OLDER], email, 'dates_wrong')).toBeNull()
  })

  it('picks the only order under the first name the patient writes', () => {
    const mine = { ...OLD, patientFirstName: 'Robin' }
    const theirs = { ...OLDER, patientFirstName: 'Casey' }
    const email = { ...EMAIL, bodyText: 'My employer wants a change.\n\nThanks, Casey' }
    expect(pickOrder([mine, theirs], email, 'employer_declined')).toBe(theirs)
  })

  it('does not match a name inside another word, or a name on every order', () => {
    const mine = { ...OLD, patientFirstName: 'Robin' }
    const theirs = { ...OLDER, patientFirstName: 'Cas' }
    expect(pickOrder([mine, theirs], { ...EMAIL, bodyText: 'In case it helps' }, 'form')).toBeNull()
    const same = [mine, { ...OLDER, patientFirstName: 'Robin' }]
    expect(pickOrder(same, { ...EMAIL, bodyText: 'Thanks, Robin' }, 'form')).toBeNull()
  })

  it('does not read an everyday word as a first name', () => {
    for (const [name, bodyText] of [
      ['Will', 'I will need the dates changed. Will that work?'],
      ['May', 'May I get the dates changed in May?'],
      ['casey', 'It is the casey mentioned before.'],
    ]) {
      const named = { ...OLDER, patientFirstName: name }
      expect(pickOrder([OLD, named], { ...EMAIL, bodyText }, 'dates_wrong'), name).toBeNull()
    }
    const stored = { ...OLDER, patientFirstName: 'casey' }
    const email = { ...EMAIL, bodyText: 'This is for Casey.' }
    expect(pickOrder([OLD, stored], email, 'dates_wrong')).toBe(stored)
  })

  it('picks nothing when two rungs point at different orders', () => {
    const maybe = order('eeeeeee1', { status: 'MAYBE', createdAt: hoursBefore(100) })
    const recent = order('eeeeeee2', { createdAt: hoursBefore(2) })
    expect(pickOrder([recent, maybe], EMAIL, 'maybe_reply')).toBeNull()
  })

  it('picks the order when every rung that applies agrees', () => {
    const maybe = order('eeeeeee3', {
      status: 'MAYBE',
      createdAt: hoursBefore(0.5),
      firstDayOff: new Date('2026-12-21T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-23T00:00:00.000Z'),
    })
    const email = { ...EMAIL, bodyText: 'December 21' }
    expect(pickOrder([maybe, OLD], email, 'maybe_reply')).toBe(maybe)
  })
})

describe('referencedOrders', () => {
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
    const listed = order('bbbbbbb1')
    expect(referencedOrders([OLD, OLDER, listed], email)).toEqual([OLD, OLDER])
  })

  it('ignores references the patient only quotes back from our message', () => {
    const list = '#AAAAAAA1, submitted November 20, 2026\n#AAAAAAA2, submitted October 20, 2026'
    const email = {
      ...EMAIL,
      bodyText: `The first one, #AAAAAAA1 please\n\n${list}\n> ${list}`,
      history: [{ from: 'us' as const, text: `Which request?\n\n${list}`, sentAt: NOW }],
    }
    expect(referencedOrders([OLD, OLDER], email)).toEqual([OLD])
  })

  it('counts the lines the patient pastes from our list as their answer', () => {
    const list = '#AAAAAAA1, submitted November 20, 2026\n#AAAAAAA2, submitted October 20, 2026'
    const history = [{ from: 'us' as const, text: `Which request?\n\n${list}`, sentAt: NOW }]
    const one = { ...EMAIL, bodyText: '#AAAAAAA2, submitted October 20, 2026', history }
    expect(referencedOrders([OLD, OLDER], one)).toEqual([OLDER])
    const both = { ...EMAIL, bodyText: `Both:\n${list}\nthanks`, history }
    expect(referencedOrders([OLD, OLDER], both)).toEqual([])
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

  it('finds both orders named in one message', () => {
    const email = {
      ...EMAIL,
      bodyText: 'For #AAAAAAA1 and aaaaaaa2',
      history: [
        { from: 'us' as const, text: '#BBBBBBB1, submitted December 1, 2026', sentAt: NOW },
      ],
    }
    const listed = order('bbbbbbb1')
    expect(referencedOrders([OLD, OLDER, listed], email)).toEqual([OLD, OLDER])
  })
})

describe('guessOrder', () => {
  it('is sure of an only order unless it is more than 30 days old', () => {
    const fresh = order('ddddddd1', { createdAt: hoursBefore(24 * 29) })
    const stale = order('ddddddd2', { createdAt: hoursBefore(24 * 31) })
    expect(guessOrder([fresh], EMAIL, null)).toEqual({ order: fresh, sure: true })
    expect(guessOrder([stale], EMAIL, null)).toEqual({ order: stale, sure: false })
  })
})
