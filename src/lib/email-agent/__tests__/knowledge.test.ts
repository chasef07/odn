import { describe, expect, it } from 'vitest'
import { FAQ_ENTRIES } from '@/lib/faq'
import { answerInstructions, refuseAnswer, refuseQuestion } from '../knowledge'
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
  it('has unique ids, excludes refund FAQ copy, and passes refuseAnswer for every entry', () => {
    const ids = KNOWLEDGE_BASE.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(KNOWLEDGE_BASE.some((entry) => /refund/i.test(entry.answer))).toBe(false)
    for (const entry of FAQ_ENTRIES.filter((faq) => faq.id !== 'acceptance')) {
      expect(KNOWLEDGE_BASE).toContainEqual(entry)
    }
    for (const entry of KNOWLEDGE_BASE) {
      expect(refuseAnswer(entry.answer, null), entry.id).toBeNull()
    }
  })

  it('includes the approved support entries under their canonical ids', () => {
    const byId = Object.fromEntries(KNOWLEDGE_BASE.map((entry) => [entry.id, entry.answer]))
    expect(byId.how_far_back).toBe(
      'Our guidelines do not permit us to authorize a note more than 7 days in the past.'
    )
    expect(byId.consecutive_days).toBe('No. The dates on a note always need to be consecutive.')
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
})

describe("Jason's entries", () => {
  const byId = Object.fromEntries(KNOWLEDGE_BASE.map((entry) => [entry.id, entry.answer]))

  it('turns away a future date and sends the exceptions to our team, never approving them', () => {
    expect(byId.future_date).toBe(
      "We can't issue a note for a future date. Please email us on the day of your absence. If your absence is for a planned procedure, or you are off over the weekend and need the following Monday excused, reply with the details and our team will review it."
    )
  })

  it('names the employer forms we fill out and the ones we do not', () => {
    expect(byId.employer_forms).toBe(
      "We complete the Own Health Condition form, and that's the form we ask you to send us. We generally don't fill out the Leave as an Accommodation form, which is for disabilities. The authorization to obtain and disclose information form should be filled out by you, not by us. A Return to Work (RTW) form isn't needed: all of its information is on the Own Health Condition form. If you only have the RTW form, please send us the Own Health Condition form instead."
    )
  })
})

describe('licensing', () => {
  it('names the state on the order, read from the chart', () => {
    const licensing = KNOWLEDGE_BASE.find((entry) => entry.id === 'licensing')
    expect(licensing?.answer).toBe(
      'Yes. The doctor who signs your note is fully licensed in the state on your order, the state you were in when you made your request. The doctor is physically based in Florida, which is why you may see a Florida address.'
    )
    const chart =
      'Request submitted Dec 1, note for work, patient was in Texas when they made the request.'
    const prompt = answerInstructions(chart, KNOWLEDGE_BASE)
    expect(prompt).toContain(
      "When an entry speaks of the patient's state, name that state from the patient's chart, for example: licensed in Texas."
    )
    expect(prompt).toContain(`Patient's chart: ${chart}`)
  })
})

describe('refuseAnswer', () => {
  it('accepts numbers stated in the knowledge base or chart and refuses unbacked numbers', () => {
    expect(refuseAnswer('Most notes arrive within 30 minutes to 2 hours.', null)).toBeNull()
    expect(refuseAnswer('Your note covers December 9.', 'note covers December 9, 2026')).toBeNull()
    expect(refuseAnswer('It costs 20 dollars.', 'note covers December 9, 2026')).toBe(
      'number 20 is not in the sources'
    )
    expect(refuseAnswer('It takes 45 minutes.', null)).toBe('number 45 is not in the sources')
    expect(refuseAnswer('Notes run fourteen consecutive days.', null)).toBe(
      'number fourteen is not in the sources'
    )
    expect(refuseAnswer('Wait two weeks before submitting again.', null)).toBe(
      'number two is not in the sources'
    )
  })

  it('refuses forbidden phrases and overly long replies', () => {
    const forbidden = [
      'We can offer you a refund.',
      'We will void your old note.',
      'You are locked out for 60 days.',
      'Notes can cover up to 14 days.',
      'The doctor will send an updated note today.',
      'An extension may be possible.',
      'We can make an exception this time.',
      'You should go to urgent care.',
      'We will call your employer to confirm.',
      "The doctor's licence number is on file.",
      'Our office is at 100 Main Street.',
      "You'll receive an updated note.",
      'We will credit your card.',
      'Someone will contact you.',
    ]
    for (const reply of forbidden) {
      expect(refuseAnswer(reply, '14 60 90 100'), reply).toMatch(/^forbidden phrase /)
    }
    expect(refuseAnswer('a'.repeat(1201), null)).toBe('reply too long')
  })
})

describe('refuseQuestion', () => {
  it('accepts one short question using thread numbers and refuses promises', () => {
    expect(refuseQuestion('Is this about the request from 2 days ago?', EMAIL)).toBeNull()
    expect(refuseQuestion('Your request has been approved, anything else?', EMAIL)).toBe(
      'banned promise'
    )
  })
})
