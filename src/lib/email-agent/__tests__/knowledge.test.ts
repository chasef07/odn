import { describe, expect, it } from 'vitest'
import { FAQ_ENTRIES } from '@/lib/faq'
import { refuseAnswer, refuseQuestion } from '../knowledge'
import { KNOWLEDGE_BASE } from '../knowledge-base'
import type { InboundEmail } from '../types'

const EMAIL: InboundEmail = {
  gmailMessageId: 'msg_1',
  threadId: 'thread_1',
  from: 'pat@example.com',
  subject: 'Hello',
  bodyText: 'About my request from 2 days ago.',
  receivedAt: '2026-12-07T15:00:00.000Z',
  lastSystemEmail: null,
}

describe('KNOWLEDGE_BASE', () => {
  it('holds the approved email entries word for word', () => {
    const answers = KNOWLEDGE_BASE.map((entry) => entry.answer)
    expect(answers).toContain(
      'OnlineDoctorNote is a telehealth service. Everything is done virtually: you submit your request online and a licensed doctor reviews it. There is no office to visit.'
    )
    expect(answers).toContain(
      'Your doctor is fully licensed in the state you were in when you made your request. The doctor is physically based in Florida, which is why you may see a Florida address.'
    )
    expect(answers).toContain(
      'If your note does not list any restrictions, there are none, and you can return to normal activities.'
    )
  })

  it('leaves out the site FAQ entry that promises a refund, and keeps the rest', () => {
    expect(KNOWLEDGE_BASE.some((entry) => /refund/i.test(entry.answer))).toBe(false)
    for (const entry of FAQ_ENTRIES.filter((faq) => faq.id !== 'acceptance')) {
      expect(KNOWLEDGE_BASE).toContainEqual(entry)
    }
  })

  it('holds the twelve approved support entries word for word under short ids', () => {
    const byId = Object.fromEntries(KNOWLEDGE_BASE.map((entry) => [entry.id, entry.answer]))
    expect(byId.how_far_back).toBe(
      'Our guidelines do not permit us to authorize a note more than 7 days in the past.'
    )
    expect(byId.consecutive_days).toBe('The dates on a note need to be consecutive.')
    expect(byId.real_company).toBe('We are a real telehealth company with real doctors.')
    expect(Object.keys(byId)).toEqual(
      expect.arrayContaining([
        'issue_date',
        'return_date',
        'verification',
        'send_to_employer',
        'local_clinic',
        'note_format',
        'what_notes_cover',
        'under_18',
        'new_request',
      ])
    )
  })

  it.each(KNOWLEDGE_BASE.map((entry) => [entry.id, entry.answer]))(
    'lets a reply quote the %s entry as written',
    (_id, answer) => {
      expect(refuseAnswer(answer, null)).toBeNull()
    }
  )

  it('gives every entry a unique id', () => {
    const ids = KNOWLEDGE_BASE.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('refuseAnswer', () => {
  it('accepts numbers the knowledge base or the chart states', () => {
    expect(refuseAnswer('Most notes arrive within 30 minutes to 2 hours.', null)).toBeNull()
    expect(refuseAnswer('Your note covers December 9.', 'note covers December 9, 2026')).toBeNull()
  })

  it('refuses a number that only appears inside a longer source number', () => {
    expect(refuseAnswer('It costs 20 dollars.', 'note covers December 9, 2026')).toBe(
      'number 20 is not in the sources'
    )
  })

  it.each([
    ['fourteen', 'Notes run fourteen consecutive days.'],
    ['weeks', 'Wait two weeks before submitting again.'],
  ])('refuses the spelled-out number %s when no source states it', (word, reply) => {
    expect(refuseAnswer(reply, null)).toBe(
      `number ${word === 'weeks' ? 'two' : word} is not in the sources`
    )
  })

  it('refuses a number neither states', () => {
    expect(refuseAnswer('It takes 45 minutes.', null)).toBe('number 45 is not in the sources')
  })

  it.each([
    'We can offer you a refund.',
    'We will void your old note.',
    'You are locked out for 60 days.',
    'There is a 90-day wait before a new request.',
    'Notes can cover up to 14 days.',
    'Notes can cover up to fourteen days.',
    'The doctor will send an updated note today.',
    'An extension may be possible.',
    'We can make an exception this time.',
    'You should go to urgent care.',
    'We will call your employer to confirm.',
    'We can verify the note with your employer.',
    "The doctor's licence number is on file.",
    'Our office is at 100 Main Street.',
    "You'll receive an updated note.",
    "We'll email you a corrected note.",
    'We will credit your card.',
    'We can reimburse the fee.',
    'Our doctor will call your employer.',
    'Someone will contact you.',
  ])('refuses the forbidden reply %j', (reply) => {
    expect(refuseAnswer(reply, '14 60 90 100')).toMatch(/^forbidden phrase /)
  })

  it('refuses a reply over the length limit', () => {
    expect(refuseAnswer('a'.repeat(1201), null)).toBe('reply too long')
  })
})

describe('refuseQuestion', () => {
  it('accepts one short question using numbers from the thread', () => {
    expect(refuseQuestion('Is this about the request from 2 days ago?', EMAIL)).toBeNull()
  })

  it('refuses a promise', () => {
    expect(refuseQuestion('Your request has been approved, anything else?', EMAIL)).toBe(
      'banned promise'
    )
  })
})
