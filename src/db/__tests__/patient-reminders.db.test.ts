import { describe, expect, it } from 'vitest'
import {
  answeredSince,
  claimReminder,
  findCaseQuestions,
  findMaybeQuestions,
  findMaybesRemindedBefore,
  listReminders,
  remindersSince,
  type AskedPatient,
} from '../patient-reminders'
import { db } from '../pool'
import { sql } from '../sql'
import { addCaseMessage } from '../support-cases'
import { insert } from '../table'
import { smsMessages, supportCases, supportEmailMessages } from '../tables'
import type { Submission, SupportCase, SupportCaseMessage, SupportEmailMessage } from '../types'
import { seedSubmission } from './seed'

const EMAIL = 'john@example.com'
const ASKED = new Date('2026-12-05T10:00:00.000Z')
const minutes = (n: number) => new Date(ASKED.getTime() + n * 60_000)
const AROUND = { from: minutes(-60), to: minutes(60) }

function seedMaybe(overrides: Partial<Submission> = {}, refund: 'none' | 'refunded' = 'none') {
  return seedSubmission(
    { status: overrides.status ?? 'MAYBE', refund },
    { maybeReason: 'FEVER', maybeEmailSentAt: ASKED, ...overrides }
  )
}

async function seedCase(id: string, overrides: Partial<SupportCase> = {}) {
  await db.affected(
    sql`${insert(supportCases, {
      id,
      channel: 'EMAIL',
      status: 'WAITING_PATIENT',
      patientEmail: EMAIL,
      submissionId: null,
      createdAt: minutes(-600),
      updatedAt: ASKED,
      ...overrides,
    })}`
  )
  return id
}

function seedMessage(caseId: string, overrides: Partial<SupportCaseMessage> = {}) {
  return addCaseMessage({
    caseId,
    direction: 'OUTBOUND',
    from: 'Support',
    subject: 'Your note',
    body: 'Which day?',
    sentAt: ASKED,
    outcome: null,
    writtenBy: null,
    templateId: null,
    ...overrides,
  })
}

async function seedAsked(id: string, overrides: Partial<SupportCase> = {}, sentAt = ASKED) {
  await seedCase(id, overrides)
  await seedMessage(id, { sentAt })
  return id
}

async function seedEmail(overrides: Partial<SupportEmailMessage>) {
  await db.affected(
    sql`${insert(supportEmailMessages, {
      gmailMessageId: 'gmail_1',
      gmailThreadId: 'thread_other',
      kind: 'PATIENT',
      fromAddress: 'someone@example.com',
      toAddress: 'hello@example.test',
      subject: 'Re',
      bodyText: 'Yes',
      status: 'PENDING',
      receivedAt: minutes(1),
      ...overrides,
    })}`
  )
}

async function seedText(from: string, direction: string, receivedAt: Date) {
  await db.affected(
    sql`${insert(smsMessages, { type: 'INBOUND', direction, from, to: '+15550000000', body: 'Yes', receivedAt, updatedAt: receivedAt })}`
  )
}

describe('remindersSince', () => {
  it('keeps the first start time', async () => {
    expect(await remindersSince(ASKED)).toEqual(ASKED)
    expect(await remindersSince(minutes(5))).toEqual(ASKED)
  })
})

describe('findMaybeQuestions', () => {
  it('returns unanswered Maybe questions with a listed reason, oldest first', async () => {
    await seedMaybe({ id: 'later', maybeEmailSentAt: minutes(60) })
    await seedMaybe({ id: 'first', maybeEmailSentAt: minutes(-60) })
    await seedMaybe({ id: 'approved', status: 'APPROVED' })
    await seedMaybe({ id: 'refunded' }, 'refunded')
    await seedMaybe({ id: 'other_reason', maybeReason: 'OTHER_REVIEW' })
    await seedMaybe({ id: 'too_old', maybeEmailSentAt: minutes(-61) })
    await seedMaybe({ id: 'too_new', maybeEmailSentAt: minutes(61) })

    const found = await findMaybeQuestions(['FEVER', 'RTW'], AROUND)

    expect(found.map(({ id }) => id)).toEqual(['first', 'later'])
    const again = await findMaybeQuestions(['FEVER'], { ...AROUND, id: 'later' })
    expect(again.map(({ id }) => id)).toEqual(['later'])
  })
})

describe('findCaseQuestions', () => {
  const find = async (id?: string) =>
    (await findCaseQuestions({ ...AROUND, id })).map((found) => found.id)

  it('returns email cases waiting on the patient, oldest question first', async () => {
    await seedAsked('later', {}, minutes(60))
    await seedAsked('first', {}, minutes(-60))
    await seedAsked('doctor', { status: 'WAITING_DOCTOR' })
    await seedAsked('playground', { channel: 'PLAYGROUND' })
    await seedAsked('unsent', { draftSubject: 'S', draftBody: 'B', draftedAt: ASKED })
    await seedAsked('too_old', {}, minutes(-61))
    await seedAsked('too_new', {}, minutes(61))

    expect(await find()).toEqual(['first', 'later'])
    expect(await find('later')).toEqual(['later'])
  })

  it('counts from our last message on the case, reminders aside', async () => {
    await seedCase('case')
    await seedMessage('case', { sentAt: minutes(-30) })
    await seedMessage('case', { sentAt: ASKED })
    await seedMessage('case', { sentAt: minutes(10), templateId: 'patient_reminder' })
    await seedMessage('case', { sentAt: minutes(20), direction: 'INBOUND' })
    await seedAsked('other', {}, minutes(30))

    const [found] = await findCaseQuestions({ ...AROUND, id: 'case' })

    expect(found.askedAt).toEqual(ASKED)
  })

  it('stops when the doctor acted on the patient’s order after the question', async () => {
    await seedSubmission(
      { status: 'APPROVED', refund: 'none' },
      { id: 'own', email: 'x@example.com', reviewedAt: minutes(1) }
    )
    await seedSubmission(
      { status: 'APPROVED', refund: 'none' },
      { id: 'mail', email: 'Mail@example.com', reviewedAt: minutes(1) }
    )
    await seedSubmission(
      { status: 'APPROVED', refund: 'none' },
      { id: 'before', email: 'before@example.com', reviewedAt: ASKED }
    )
    await seedAsked('linked', { submissionId: 'own' })
    await seedAsked('by_email', { patientEmail: 'mail@Example.com' })
    await seedAsked('acted_before', { submissionId: 'before', patientEmail: 'before@example.com' })

    expect(await find()).toEqual(['acted_before'])
  })

  it('never returns a patient on a Suicide Maybe', async () => {
    await seedMaybe({ email: 'a@example.com', maybeReason: 'SUICIDE' })
    await seedMaybe({ email: 'b@example.com', maybeReason: 'UNDER_18' })
    await seedMaybe({ email: 'c@example.com', maybeReason: 'SUICIDE', status: 'APPROVED' })
    for (const name of ['a', 'b', 'c']) {
      await seedAsked(name, { patientEmail: `${name}@example.com` })
    }

    expect((await find()).sort()).toEqual(['b', 'c'])
  })
})

describe('answeredSince', () => {
  const asked: AskedPatient = {
    askedAt: ASKED,
    email: EMAIL,
    phone: '+15551234567',
    submissionId: 'order',
    caseId: 'case',
    gmailThreadId: 'thread_case',
    threadReference: '<maybe-order@example.test>',
  }

  it('is false with no reply', async () => {
    expect(await answeredSince(asked)).toBe(false)
  })

  it.each<[string, Partial<SupportEmailMessage>]>([
    ['the patient’s address', { fromAddress: 'John@Example.com' }],
    ['the same Gmail thread', { gmailThreadId: 'thread_case' }],
    [
      'a reply to our email from another address',
      { referencesHeader: '<maybe-order@example.test> <b>' },
    ],
  ])('counts an email from %s only after the question', async (_, email) => {
    await seedEmail({ ...email, gmailMessageId: 'before', receivedAt: ASKED })
    await seedEmail({ ...email, gmailMessageId: 'team', kind: 'TEAM' })
    await seedEmail({ gmailMessageId: 'stranger', referencesHeader: '<other@example.test>' })
    expect(await answeredSince(asked)).toBe(false)

    await seedEmail({ ...email, gmailMessageId: 'after' })
    expect(await answeredSince(asked)).toBe(true)
  })

  it.each<[string, string, Partial<SupportCase>]>([
    ['this case', 'case', {}],
    ['a case on the same order', 'linked', { submissionId: 'order' }],
  ])('counts a patient message on %s only after the question', async (_, id, overrides) => {
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, { id: 'order' })
    await seedCase(id, overrides)
    await seedCase('unrelated')
    await seedMessage(id, { direction: 'INBOUND', sentAt: ASKED })
    await seedMessage(id, { sentAt: minutes(1) })
    await seedMessage('unrelated', { direction: 'INBOUND', sentAt: minutes(1) })
    expect(await answeredSince(asked)).toBe(false)

    await seedMessage(id, { direction: 'INBOUND', sentAt: minutes(1) })
    expect(await answeredSince(asked)).toBe(true)
  })

  it('counts a text from the patient’s phone only after the question', async () => {
    await seedText('+15551234567', 'inbound', ASKED)
    await seedText('+15551234567', 'outbound', minutes(1))
    await seedText('+15559999999', 'inbound', minutes(1))
    expect(await answeredSince(asked)).toBe(false)

    await seedText('+15551234567', 'inbound', minutes(1))
    expect(await answeredSince(asked)).toBe(true)
  })

  it('counts a case on the order that was closed after the question', async () => {
    await seedSubmission({ status: 'MAYBE', refund: 'none' }, { id: 'order' })
    await seedCase('before', { submissionId: 'order', status: 'CLOSED', closedAt: ASKED })
    await seedCase('unrelated', { status: 'CLOSED', closedAt: minutes(1) })
    expect(await answeredSince(asked)).toBe(false)

    await seedCase('handled', { submissionId: 'order', status: 'CLOSED', closedAt: minutes(1) })
    expect(await answeredSince(asked)).toBe(true)
  })
})

describe('findMaybesRemindedBefore', () => {
  it('finds a Maybe whose given reminder for this question is old enough', async () => {
    const remind = (questionId: string, step = 3, claimedAt = ASKED, askedAt = ASKED) =>
      claimReminder({ questionId, askedAt, step }, claimedAt)
    for (const id of ['due', 'recent', 'second-only', 'asked-again', 'never']) {
      await seedMaybe({ id })
    }
    await seedMaybe({ id: 'approved', status: 'APPROVED' })
    await seedMaybe({ id: 'suicide', maybeReason: 'SUICIDE' })
    for (const id of ['due', 'approved', 'suicide']) await remind(id)
    await remind('recent', 3, minutes(1))
    await remind('second-only', 2)
    await remind('asked-again', 3, ASKED, minutes(-5))
    await remind('asked-again', 3, ASKED, minutes(5))

    const found = await findMaybesRemindedBefore(['FEVER'], { step: 3, before: ASKED })
    expect(found.map(({ id }) => id)).toEqual(['due'])
  })
})

describe('claimReminder', () => {
  const key = { questionId: 'order', askedAt: ASKED, step: 2 }

  it('gives one claim per question and step', async () => {
    expect(await claimReminder(key, minutes(1))).toBe(true)
    expect(await claimReminder(key, minutes(2))).toBe(false)
    expect(await claimReminder({ ...key, step: 3 }, minutes(3))).toBe(true)
    expect(await claimReminder({ ...key, askedAt: minutes(1) }, minutes(4))).toBe(true)
    expect(await claimReminder({ ...key, askedAt: minutes(-1) }, minutes(4))).toBe(true)
    expect(await claimReminder({ ...key, questionId: 'other' }, minutes(5))).toBe(true)

    expect((await listReminders('order', ASKED)).sort((a, b) => a.step - b.step)).toEqual([
      { step: 2, claimedAt: minutes(1) },
      { step: 3, claimedAt: minutes(3) },
    ])
  })
})
