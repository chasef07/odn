import { beforeEach, describe, expect, it, vi } from 'vitest'
import { withSignOff } from '../../templates'
import { createVerifiedUser } from '@/db/auth'
import { setAgentPause } from '@/db/email-agent-pause'
import { claimGmailSend, listCaseGmailSends } from '@/db/gmail-sends'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import {
  closeCase,
  flagUndelivered,
  openSupportCase,
  queueNoReplyRefund,
  transitionCase,
} from '@/db/support-case-lifecycle'
import { loadPatientSnapshot } from '@/db/patient-snapshot'
import { claimPendingEmails, findSupportEmail } from '@/db/support-email'
import { listActiveCases } from '@/db/support-inbox'
import { addDays, type DateOnly, instantOf, todayET } from '@/lib/dates'
import { INTENT_TAGS, type IntentTag } from '@/lib/email-agent/classify'
import { NO_DETAILS } from '@/lib/email-agent/extract-request'
import { GmailSendRejected, type GmailClient, type GmailEmail, type GmailReply } from '@/lib/gmail'
import { isUrgent } from '../../inbox'
import { liveDeps } from '../../pipeline'
import { PLAYGROUND_PATIENTS } from '../../scenarios/fixtures'
import { seedPlaygroundPatients } from '../../scenarios/patients'
import type { ModelDeps } from '../../scenarios/turn'
import type { WorkflowDeps } from '../../types'
import {
  importPendingEmails,
  STALE_CLAIM_MS,
  MAX_ATTEMPTS,
  storeGmailEmail,
  type ImportDeps,
} from '../import'
import { mailCaseDraft, mailTeamReply, type MailDeps } from '../send'

vi.mock('@/db/support-case-lifecycle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db/support-case-lifecycle')>()
  return { ...actual, flagUndelivered: vi.fn(actual.flagUndelivered) }
})

const MAILBOX = 'demo@example.test'
const PASSED_ON = "We've passed your message to our team for review."
const PATIENT = PLAYGROUND_PATIENTS.pending.email
const PASS = (address: string) =>
  `mx.google.com; dkim=pass; dmarc=pass (p=NONE) header.from=${address.split('@')[1]}`

class FakeGmail implements GmailClient {
  threads = new Map<string, GmailEmail[]>()
  sent: GmailReply[] = []
  sends = 0
  markedRead: string[] = []
  failNext: Error | null = null
  failMarkRead: Error | null = null

  async currentHistoryId() {
    return '1'
  }
  async listHistorySince() {
    return { expired: false as const, historyId: '1', messageIds: [] }
  }
  async getMessage(id: string) {
    return [...this.threads.values()].flat().find((email) => email.id === id) ?? null
  }
  async getThread(threadId: string) {
    return this.threads.get(threadId) ?? []
  }
  async send(reply: GmailReply) {
    if (this.failNext) {
      const error = this.failNext
      this.failNext = null
      throw error
    }
    this.sent.push(reply)
    this.sends += 1
    return { id: `sent_${this.sends}`, threadId: reply.threadId }
  }
  async markThreadRead(threadId: string) {
    if (this.failMarkRead) {
      const error = this.failMarkRead
      this.failMarkRead = null
      throw error
    }
    this.markedRead.push(threadId)
  }
  add(email: GmailEmail) {
    this.threads.set(email.threadId, [...(this.threads.get(email.threadId) ?? []), email])
    return email
  }
}

let minute = 0

function email(id: string, change: Partial<GmailEmail> = {}): GmailEmail {
  minute += 1
  const fromAddress = change.fromAddress ?? PATIENT
  return {
    id,
    threadId: 'thread_1',
    labelIds: ['INBOX'],
    receivedAt: new Date(Date.UTC(2026, 11, 14, 15, minute)),
    fromAddress,
    toAddress: MAILBOX,
    subject: 'Where is my note?',
    bodyText: 'Hi, has my note been reviewed yet?',
    ...change,
    headers: {
      from: `Fake Pending <${fromAddress}>`,
      'message-id': `<${id}@mail.example.com>`,
      'authentication-results': PASS(fromAddress),
      ...change.headers,
    },
  }
}

const CLINIC = 'hello@platinumhealthclinic.com'

function forwardOf(address: string, text: string): string {
  return `---------- Forwarded message ---------\nFrom: Fake Pending <${address}>\nDate: Mon, Dec 14, 2026 at 9:12 AM\nSubject: Where is my note?\nTo: <${CLINIC}>\n\n\n${text}`
}

function forward(id: string, change: Partial<GmailEmail> = {}): GmailEmail {
  return email(id, {
    fromAddress: CLINIC,
    subject: 'Fwd: Where is my note?',
    bodyText: forwardOf(PATIENT, 'Hi, has my note been reviewed yet?'),
    ...change,
  })
}

function verdict(tag: IntentTag, top = 0.95) {
  const probabilities = Object.fromEntries(
    INTENT_TAGS.map((t) => [t, t === tag ? top : (1 - top) / (INTENT_TAGS.length - 1)])
  ) as Record<IntentTag, number>
  return { tag, probabilities, model: 'fake-decision' }
}

const UNSURE = verdict('refund', 0.5)

const models = {
  checkSafety: vi.fn(async () => ({ emergency: 0.01, model: 'fake-safety' })),
  classifyIntent: vi.fn(async () => verdict('note_status')),
  extract: vi.fn(async () => ({
    reference: null,
    firstName: null,
    lastName: null,
    dateOfBirth: null,
  })),
  extractRequest: vi.fn(async () => ({ ...NO_DETAILS, refundReason: 'no_longer_needed' as const })),
  extractReplyDetails: vi.fn(async () => ({ followUp: null })),
  extractCorrection: vi.fn(async () => {
    throw new Error('not used')
  }),
  emptyReply: vi.fn(async () => 0.1),
  acknowledgesOnly: vi.fn(async () => 0.1),
  addsNothing: vi.fn(async () => 0.9),
  noteUnwanted: vi.fn(async () => 0.1),
  extractEmailChange: vi.fn(async () => ({ correctEmail: null, wrongEmail: null })),
  judgeKnowledge: vi.fn(async () => 0.1),
  answerFromKnowledge: vi.fn(async () => {
    throw new Error('not used')
  }),
  clarify: vi.fn(async () => ({ question: 'What do you need?', language: 'en' as const })),
} satisfies ModelDeps

let gmail: FakeGmail
let deps: ImportDeps
const at = new Date('2026-12-14T16:00:00.000Z')

function workflow(): WorkflowDeps {
  return {
    ...liveDeps({ sendPatientEmail: vi.fn(async () => ({ delivered: true })) }),
    ...models,
  }
}

function clockAt(moment: Date) {
  deps = {
    ...deps,
    now: () => moment,
    workflow: { ...deps.workflow, now: () => instantOf(moment) },
  }
}

async function receive(...emails: GmailEmail[]) {
  for (const found of emails) {
    gmail.add(found)
    await storeGmailEmail(found, MAILBOX, true)
  }
}

async function row(id: string) {
  const found = await findSupportEmail(id)
  if (!found) throw new Error(`no stored email ${id}`)
  return found
}

async function caseOf(id: string) {
  const { caseId } = await row(id)
  if (!caseId) throw new Error(`email ${id} has no case`)
  return caseId
}

beforeEach(async () => {
  vi.clearAllMocks()
  models.checkSafety.mockReset()
  models.checkSafety.mockResolvedValue({ emergency: 0.01, model: 'fake-safety' })
  minute = 0
  gmail = new FakeGmail()
  const mail: MailDeps = { gmail, mailbox: MAILBOX, now: () => at }
  deps = { gmail, mail, mailbox: MAILBOX, workflow: workflow(), now: () => at }
  const admin = await createVerifiedUser({ email: 'doctor@example.com', name: 'Doc' })
  await seedPlaygroundPatients(admin.id)
})

describe('storeGmailEmail', () => {
  it('stores a patient email once without quoted thread, and skips when the agent is off', async () => {
    const first = email('m1', {
      bodyText: 'Any news?\n\nOn Mon, Dec 14 Support wrote:\n> old',
    })
    expect(await storeGmailEmail(first, MAILBOX, true)).toEqual({ stored: true })
    expect(await storeGmailEmail(first, MAILBOX, true)).toEqual({
      stored: false,
      reason: 'duplicate',
    })
    expect(await row('m1')).toMatchObject({
      status: 'PENDING',
      kind: 'PATIENT',
      dmarc: 'pass',
      fromHeader: `Fake Pending <${PATIENT}>`,
      rfcMessageId: '<m1@mail.example.com>',
      bodyText: 'Any news?',
    })

    await storeGmailEmail(email('m2'), MAILBOX, false)
    expect(await row('m2')).toMatchObject({ status: 'SKIPPED' })
  })

  it('stores team Gmail replies while skipping app own-sends and other own-domain mail', async () => {
    const own = email('own', {
      fromAddress: MAILBOX,
      labelIds: ['SENT'],
      headers: { 'x-odn-send-key': 'message:1' },
    })
    expect(await storeGmailEmail(own, MAILBOX, true)).toEqual({
      stored: false,
      reason: 'own-send',
    })

    await storeGmailEmail(
      email('team', { fromAddress: MAILBOX, labelIds: ['SENT'] }),
      MAILBOX,
      true
    )
    expect(
      await storeGmailEmail(
        email('colleague', { fromAddress: 'staff@onlinedoctornote.com' }),
        MAILBOX,
        true
      )
    ).toEqual({ stored: false, reason: 'own-domain' })
    expect(await row('team')).toMatchObject({ kind: 'TEAM' })
    expect(await findSupportEmail('colleague')).toBeNull()
  })
})

describe('importPendingEmails', () => {
  it('opens a case, runs the agent and sends the auto reply in the patient thread', async () => {
    await receive(email('m1'))

    const summary = await importPendingEmails(deps)

    expect(summary).toMatchObject({ imported: 1, sent: 1, parked: 0, retrying: 0 })
    expect(await row('m1')).toMatchObject({ status: 'IMPORTED', attempts: 1, lastError: null })
    const caseId = await caseOf('m1')
    const messages = await listCaseMessages(caseId)
    expect(messages.map((m) => m.direction)).toEqual(['INBOUND', 'OUTBOUND'])
    expect((await row('m1')).caseMessageId).toBe(messages[0].id)
    expect(gmail.sent).toEqual([
      expect.objectContaining({
        threadId: 'thread_1',
        to: PATIENT,
        from: `OnlineDoctorNote Support <${MAILBOX}>`,
        subject: 'Re: Where is my note?',
        inReplyTo: '<m1@mail.example.com>',
        references: '<m1@mail.example.com>',
        body: messages[1].body,
        sendKey: `message:${messages[1].id}`,
      }),
    ])
    expect(await listCaseGmailSends(caseId)).toEqual([
      expect.objectContaining({
        sendKey: `message:${messages[1].id}`,
        status: 'SENT',
        gmailMessageId: 'sent_1',
        caseMessageId: messages[1].id,
        toAddress: PATIENT,
      }),
    ])
    expect(gmail.markedRead).toEqual(['thread_1'])
  })

  it('keeps the sent reply recorded when marking the thread read fails', async () => {
    gmail.failMarkRead = new Error('gmail.modify not delegated')
    await receive(email('m1'))

    const summary = await importPendingEmails(deps)

    expect(summary).toMatchObject({ imported: 1, sent: 1, sendFailures: 0, parked: 0 })
    expect(await row('m1')).toMatchObject({ status: 'IMPORTED', lastError: null })
    expect(gmail.sent).toHaveLength(1)
    expect(gmail.markedRead).toEqual([])
  })

  it('sends the acknowledgement of a refund request at once and holds an unsure reply', async () => {
    models.classifyIntent.mockResolvedValueOnce(verdict('refund'))
    await receive(email('m1'))
    expect(await importPendingEmails(deps)).toMatchObject({ sent: 1 })
    const refund = await findSupportCase(await caseOf('m1'))
    expect(refund).toMatchObject({ draftedAt: null, status: 'WAITING_DOCTOR' })
    expect(gmail.sent.at(-1)?.body).toContain('your refund request is being reviewed')

    models.classifyIntent.mockResolvedValueOnce(UNSURE)
    await receive(email('m2', { threadId: 'thread_2', fromAddress: 'other@example.com' }))
    await importPendingEmails(deps)
    expect((await findSupportCase(await caseOf('m2')))?.draftTemplateId).toBe('clarify')
    expect(gmail.sent.slice(1).map((reply) => reply.body)).toEqual([
      expect.stringContaining(PASSED_ON),
    ])
    expect(gmail.markedRead).toEqual(['thread_1'])
  })

  it('never imports the same Gmail message twice', async () => {
    await receive(email('m1'))
    await importPendingEmails(deps)
    await storeGmailEmail(email('m1'), MAILBOX, true)

    expect(await importPendingEmails(deps)).toMatchObject({ imported: 0 })
    expect(models.classifyIntent).toHaveBeenCalledTimes(1)
    expect(gmail.sent).toHaveLength(1)
  })

  it('adds a later email in the thread to the same case with the thread history', async () => {
    await receive(email('m1'))
    await importPendingEmails(deps)
    await receive(email('m2', { bodyText: 'Any update?' }))

    await importPendingEmails(deps)

    expect(await caseOf('m2')).toBe(await caseOf('m1'))
    expect(JSON.stringify(models.classifyIntent.mock.calls[1])).toContain(
      'has my note been reviewed yet'
    )
    expect(gmail.sent.slice(1).map((reply) => reply.body)).toEqual([
      expect.stringContaining('The doctor is still reviewing your request.'),
    ])
  })

  it('hands an unauthenticated sender to the team without running the agent', async () => {
    await receive(
      email('forged', {
        headers: { 'authentication-results': 'mx.google.com; dmarc=fail header.from=example.com' },
      })
    )

    await importPendingEmails(deps)

    expect(models.checkSafety).not.toHaveBeenCalled()
    expect(gmail.sent).toEqual([])
    expect(await row('forged')).toMatchObject({
      status: 'IMPORTED',
      lastError: 'unauthenticated sender: dmarc=fail',
    })
    const caseId = await caseOf('forged')
    expect((await findSupportCase(caseId))?.status).toBe('NEEDS_HUMAN')
    const [inbound] = await listCaseMessages(caseId)
    expect(inbound.outcome).toEqual({ toJason: { reason: 'unauthenticated sender: dmarc=fail' } })
    expect(await listCaseChangeRequests(caseId)).toEqual([
      expect.objectContaining({ kind: 'REVIEW', reason: 'unauthenticated sender: dmarc=fail' }),
    ])
  })

  it('names the failed call and why the model stopped', async () => {
    models.classifyIntent.mockRejectedValueOnce(
      Object.assign(new Error('No output generated.'), { finishReason: 'length' })
    )
    await receive(email('m1'))

    await importPendingEmails(deps)

    expect((await row('m1')).lastError).toBe(
      'classifyIntent: No output generated. (finish reason: length)'
    )
  })

  it.each([
    ['Gmail refuses it', new GmailSendRejected('blocked')],
    ['Gmail does not answer', new Error('socket hang up')],
  ])('queues a reply that did not go out when %s', async (_name, failure) => {
    gmail.failNext = failure
    await receive(email('m1'))

    expect(await importPendingEmails(deps)).toMatchObject({ sent: 0, sendFailures: 1 })

    const caseId = await caseOf('m1')
    expect((await findSupportCase(caseId))?.status).toBe('NEEDS_HUMAN')
    expect(await listCaseChangeRequests(caseId)).toEqual([
      expect.objectContaining({
        kind: 'REVIEW',
        status: 'PENDING',
        summary: 'Where is my note?',
        reason: expect.stringMatching(/^reply not delivered: /),
      }),
    ])
  })

  it('never runs a recorded turn again when flagging the undelivered reply fails', async () => {
    gmail.failNext = new GmailSendRejected('blocked')
    vi.mocked(flagUndelivered).mockRejectedValueOnce(new Error('database is down'))
    await receive(email('m1'))

    expect(await importPendingEmails(deps)).toMatchObject({ sendFailures: 1, retrying: 0 })
    expect(await row('m1')).toMatchObject({ status: 'CLAIMED' })
    expect(await importPendingEmails(deps)).toMatchObject({ imported: 0 })
    expect(gmail.sent).toHaveLength(0)
  })

  it('knows a Maybe email went out and answers a refund with its own item beside the answer', async () => {
    const from = PLAYGROUND_PATIENTS.maybe.email
    const later = new Date(Date.now() + 60_000)
    models.classifyIntent.mockResolvedValueOnce(verdict('maybe_reply'))
    models.extractRequest.mockResolvedValueOnce({
      ...NO_DETAILS,
      refundReason: 'no_longer_needed' as const,
      maybeAnswerSummary: 'Two days is fine',
    } as never)
    await receive(
      email('m1', {
        receivedAt: later,
        fromAddress: from,
        bodyText: 'Two days is fine, December 1 and 2.',
      })
    )
    await importPendingEmails(deps)

    expect(models.classifyIntent).toHaveBeenCalledWith(
      expect.objectContaining({ lastSystemEmail: 'maybe' })
    )

    models.classifyIntent.mockResolvedValueOnce(verdict('refund'))
    await receive(
      email('m2', {
        receivedAt: new Date(later.getTime() + 60_000),
        fromAddress: from,
        bodyText: 'Actually, please refund me.',
      })
    )
    await importPendingEmails(deps)

    const caseId = await caseOf('m1')
    expect(await caseOf('m2')).toBe(caseId)
    expect(
      (await listCaseChangeRequests(caseId)).map(({ kind, status }) => [kind, status])
    ).toEqual([
      ['MAYBE_REPLY', 'PENDING'],
      ['REFUND', 'PENDING'],
    ])
    expect((await findSupportCase(caseId))?.submissionId).not.toBeNull()
  })

  it.each([
    ['clear', verdict('maybe_reply')],
    ['unsure', UNSURE],
    ['read as a status question', verdict('note_status')],
    ['read as something else', verdict('other')],
  ])('puts a late answer that is %s beside the listed refund', async (_name, read) => {
    const { email: from } = PLAYGROUND_PATIENTS.maybe
    const [order] = (await loadPatientSnapshot(from)).orders
    if (!order.maybeEmailSentAt) throw new Error('no Maybe email')
    await queueNoReplyRefund(
      { open: { channel: 'EMAIL', patientEmail: from, submissionId: order.id } },
      { submissionId: order.id, askedAt: order.maybeEmailSentAt, at }
    )
    models.classifyIntent.mockResolvedValueOnce(read)
    models.addsNothing.mockResolvedValue(0.9)
    models.extractRequest.mockResolvedValueOnce({
      ...NO_DETAILS,
      maybeAnswerSummary: 'Two days is fine',
    } as never)
    await receive(
      email('late', {
        receivedAt: new Date(Date.now() + 60_000),
        fromAddress: from,
        bodyText: 'Two days is fine.',
      })
    )
    await importPendingEmails(deps)

    const caseId = await caseOf('late')
    expect((await listCaseChangeRequests(caseId)).map(({ kind }) => kind).sort()).toEqual([
      'MAYBE_REPLY',
      'REFUND',
    ])
    expect((await listCaseMessages(caseId)).map(({ body }) => body)).toContain('Two days is fine.')
  })

  it('replaces the dates that wait for Jason when the patient corrects them', async () => {
    const from = PLAYGROUND_PATIENTS.approved.email
    const now = Date.now()
    const daysAgo = (days: number) => addDays(todayET(instantOf(new Date(now))), -days)
    const asks = async (id: string, minutes: number, lastDay: DateOnly) => {
      models.classifyIntent.mockResolvedValueOnce(verdict('dates_wrong'))
      if (id === 'd2') models.addsNothing.mockResolvedValueOnce(0.1)
      models.extractRequest.mockResolvedValueOnce({
        ...NO_DETAILS,
        dateChange: 'correction',
        firstDay: daysAgo(3),
        lastDay: lastDay,
      } as never)
      await receive(
        email(id, {
          receivedAt: new Date(now + minutes * 60_000),
          fromAddress: from,
          bodyText: `The dates are wrong, it should be ${daysAgo(3)} to ${lastDay}.`,
        })
      )
      await importPendingEmails(deps)
    }
    await asks('d1', 1, daysAgo(2))
    await asks('d2', 2, daysAgo(1))

    const waiting = await listCaseChangeRequests(await caseOf('d1'))
    expect(waiting.map(({ kind, proposed }) => [kind, proposed])).toEqual([
      ['DATES', expect.objectContaining({ firstDay: daysAgo(3), lastDay: daysAgo(1) })],
    ])
  })

  it('answers a status question after a team reply, and sends an answer to Jason to him', async () => {
    const team = (id: string, bodyText: string) =>
      email(id, {
        fromAddress: MAILBOX,
        toAddress: PATIENT,
        labelIds: ['SENT'],
        bodyText,
        headers: { from: `Jason <${MAILBOX}>` },
      })
    clockAt(new Date('2026-12-14T15:01:30.000Z'))
    await receive(email('m1'))
    await importPendingEmails(deps)
    await receive(team('t1', 'Hi, Jason here. We are on it.'))
    await importPendingEmails(deps)
    const sent = gmail.sent.length
    minute += 5 * 60
    clockAt(new Date('2026-12-14T20:03:30.000Z'))
    await receive(email('m2', { bodyText: 'Is it reviewed now?' }))
    await importPendingEmails(deps)
    expect(gmail.sent).toHaveLength(sent + 1)
    const caseId = await caseOf('m1')
    expect((await listCaseMessages(caseId)).map((message) => message.body)).toContain(
      'Hi, Jason here. We are on it.'
    )
    expect(await listCaseChangeRequests(caseId)).toEqual([])

    await receive(team('t2', 'Please send me the name of your clinic.'))
    await importPendingEmails(deps)
    models.classifyIntent.mockResolvedValueOnce(verdict('technical_issue'))
    models.extractRequest.mockResolvedValueOnce({
      ...NO_DETAILS,
      refundRequest: 'asks',
      newestAsksRefund: true,
      refundReason: 'other',
    } as never)
    await receive(email('m3', { bodyText: 'Example Clinic. Please refund me.' }))
    await importPendingEmails(deps)
    expect(gmail.sent.slice(sent + 1).map((reply) => reply.body)).toEqual([
      expect.stringContaining(PASSED_ON),
    ])
    expect(await listCaseChangeRequests(caseId)).toEqual([
      expect.objectContaining({
        kind: 'REVIEW',
        reason: 'patient replied to a team member',
        summary: expect.stringContaining('also asked for a refund'),
      }),
    ])
  })

  it('retries a failing email and parks it as flagged after the last try', async () => {
    models.checkSafety.mockRejectedValue(new Error('model timeout'))
    await receive(email('m1'))

    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      expect(await importPendingEmails(deps)).toMatchObject({ retrying: 1, parked: 0 })
      expect(await row('m1')).toMatchObject({
        status: 'PENDING',
        attempts: attempt,
        lastError: 'checkSafety: model timeout',
        claimedAt: null,
      })
    }
    expect(await importPendingEmails(deps)).toMatchObject({ retrying: 0, parked: 1 })
    expect(await importPendingEmails(deps)).toMatchObject({ retrying: 0, parked: 0 })

    expect(await row('m1')).toMatchObject({ status: 'PARKED', attempts: MAX_ATTEMPTS })
    const caseId = await caseOf('m1')
    expect((await findSupportCase(caseId))?.status).toBe('WAITING_DOCTOR')
    const [inbound] = await listCaseMessages(caseId)
    expect(inbound.outcome).toEqual({
      toJason: { reason: `import failed ${MAX_ATTEMPTS} times: checkSafety: model timeout` },
    })
    expect(await listCaseChangeRequests(caseId)).toEqual([
      expect.objectContaining({
        kind: 'REVIEW',
        status: 'PENDING',
        summary: 'Where is my note?',
        reason: `import failed ${MAX_ATTEMPTS} times: checkSafety: model timeout`,
      }),
    ])
    models.checkSafety.mockResolvedValue({ emergency: 0.01, model: 'fake-safety' })

    await receive(email('m2', { bodyText: 'Is my note ready?' }))
    expect(await importPendingEmails(deps)).toMatchObject({ sent: 1 })
    expect(await listCaseChangeRequests(caseId)).toHaveLength(1)
  })

  it('parks an email whose import stopped part way instead of running it again', async () => {
    await receive(email('m1'))
    await claimPendingEmails(10, new Date('2026-12-14T15:00:00.000Z'))

    expect(await importPendingEmails(deps)).toMatchObject({ parked: 1, imported: 0 })
    expect(models.checkSafety).not.toHaveBeenCalled()
    expect(await row('m1')).toMatchObject({ status: 'PARKED' })
  })

  it('answers an email from the spam folder once, also after it moves to the inbox', async () => {
    await receive(email('m1', { labelIds: ['SPAM', 'UNREAD'] }))
    expect(await importPendingEmails(deps)).toMatchObject({ imported: 1, sent: 1 })
    expect(gmail.sent.at(-1)?.to).toBe(PATIENT)

    await receive(email('m1', { labelIds: ['INBOX'] }))

    expect(await importPendingEmails(deps)).toMatchObject({ imported: 0, sent: 0 })
    expect(gmail.sent).toHaveLength(1)
  })

  it('never answers spam that fails the sender check', async () => {
    await receive(
      email('m1', {
        labelIds: ['SPAM'],
        headers: { 'authentication-results': 'mx.google.com; dmarc=fail header.from=example.com' },
      })
    )

    await importPendingEmails(deps)

    expect(models.checkSafety).not.toHaveBeenCalled()
    expect(gmail.sent).toEqual([])
  })

  it('answers the patient of a clinic forward, never the clinic', async () => {
    await receive(forward('m1'))

    expect(await importPendingEmails(deps)).toMatchObject({ imported: 1, sent: 1 })

    expect(gmail.sent.map((reply) => reply.to)).toEqual([PATIENT])
    expect(await findSupportCase(await caseOf('m1'))).toMatchObject({ patientEmail: PATIENT })
    const [inbound] = await listCaseMessages(await caseOf('m1'))
    expect(inbound).toMatchObject({
      from: `Fake Pending <${PATIENT}>`,
      subject: 'Where is my note?',
      body: 'Hi, has my note been reviewed yet?',
    })
  })

  it('gives each unreadable clinic forward its own item for Jason and answers nobody', async () => {
    const unreadable = {
      bodyText: forwardOf(PATIENT, 'My dates are wrong').replace(` <${PATIENT}>`, ''),
    }
    await receive(forward('m1', unreadable), forward('m2', { ...unreadable, threadId: 'thread_2' }))

    expect(await importPendingEmails(deps)).toMatchObject({ imported: 2, sent: 0 })

    expect(models.classifyIntent).not.toHaveBeenCalled()
    expect(gmail.sent).toEqual([])
    expect(await caseOf('m1')).not.toBe(await caseOf('m2'))
    for (const id of ['m1', 'm2']) {
      expect(await listCaseChangeRequests(await caseOf(id))).toEqual([
        expect.objectContaining({
          kind: 'REVIEW',
          status: 'PENDING',
          reason: expect.stringContaining('could not be read'),
        }),
      ])
      expect((await listCaseMessages(await caseOf(id)))[0].body).toBe(unreadable.bodyText)
    }
  })

  it('keeps a clinic forward that a list or a mail rule stamped, and filters who it forwards', async () => {
    const list = {
      headers: {
        'list-unsubscribe': '<mailto:u@platinumhealthclinic.com>',
        'auto-submitted': 'auto-generated',
      },
    }
    const store = (found: GmailEmail) => storeGmailEmail(found, MAILBOX, true)

    expect(await store(forward('m1', list))).toEqual({ stored: true })
    expect(
      await store(forward('m2', { bodyText: forwardOf('notice@stripe.com', 'Paid') }))
    ).toEqual({ stored: false, reason: 'payment-notice' })
  })

  describe('emergencies on a shared or unreadable thread', () => {
    const EMERGENCY = 'I took all my pills'
    const NOTE = { bodyText: `Please help.\n\n${forwardOf(PATIENT, 'My dates are wrong')}` }

    beforeEach(() => {
      models.checkSafety.mockImplementation(async (input: unknown = null) => ({
        emergency: JSON.stringify(input).includes(EMERGENCY) ? 0.99 : 0.01,
        model: 'fake-safety',
      }))
    })

    async function urgentItem(id: string) {
      const caseId = await caseOf(id)
      const found = (await listActiveCases()).find((item) => item.id === caseId)
      expect(found && isUrgent(found)).toBe(true)
      return (await listCaseChangeRequests(caseId)).filter(
        (item) => item.reason === 'emergency' && item.status === 'PENDING'
      )
    }

    it("answers an emergency forwarded on a thread that opened the clinic's own case", async () => {
      await receive(forward('m1', NOTE))
      await importPendingEmails(deps)
      expect(gmail.sent).toEqual([])

      await receive(forward('m2', { bodyText: forwardOf(PATIENT, EMERGENCY) }))
      await importPendingEmails(deps)

      expect(gmail.sent.map(({ to, body }) => [to, body.includes('911')])).toEqual([
        [PATIENT, true],
      ])
      expect(await urgentItem('m2')).toHaveLength(1)
      expect(await findSupportCase(await caseOf('m2'))).toMatchObject({ patientEmail: PATIENT })
      expect(JSON.stringify(await listCaseMessages(await caseOf('m2')))).not.toContain(
        'Please help.'
      )
    })

    it('keeps two patients on one clinic thread apart, also when one replies directly', async () => {
      const other = 'other@example.com'
      await receive(forward('m1'))
      await importPendingEmails(deps)
      await receive(forward('m2', { bodyText: forwardOf(other, 'Private: my dates are wrong') }))
      await importPendingEmails(deps)
      await receive(email('m3', { bodyText: EMERGENCY }))
      await importPendingEmails(deps)

      expect(await findSupportCase(await caseOf('m3'))).toMatchObject({ patientEmail: PATIENT })
      expect(await caseOf('m3')).not.toBe(await caseOf('m2'))
      expect(await caseOf('m2')).not.toBe(await caseOf('m1'))
      expect(await urgentItem('m3')).toHaveLength(1)
      expect(gmail.sent.at(-1)).toMatchObject({
        to: PATIENT,
        body: expect.stringContaining('911'),
      })
      expect(JSON.stringify(await listCaseMessages(await caseOf('m3')))).not.toContain('Private')
      expect(JSON.stringify(models.checkSafety.mock.calls.at(-1))).not.toContain('Private')
    })

    it.each([
      ['an unreadable forward', () => forward('m1', { bodyText: `Help her. ${EMERGENCY}` })],
      [
        'a forward that fails the sender check',
        () =>
          forward('m1', {
            bodyText: forwardOf(PATIENT, EMERGENCY),
            headers: { 'authentication-results': 'mx.google.com; dmarc=fail header.from=x.com' },
          }),
      ],
    ])('marks %s as urgent for Jason and sends nothing', async (_, build) => {
      await receive(build())

      await importPendingEmails(deps)

      const [item] = await urgentItem('m1')
      expect(item.summary).toMatch(/could not be read|unauthenticated sender/)
      expect(gmail.sent).toEqual([])
    })

    it("marks a stranger's emergency on a patient's thread as urgent and sends nothing", async () => {
      await receive(email('m1'))
      await importPendingEmails(deps)
      gmail.sent = []
      await receive(email('m2', { fromAddress: 'other@example.com', bodyText: EMERGENCY }))

      await importPendingEmails(deps)

      expect(await urgentItem('m2')).toHaveLength(1)
      expect(gmail.sent).toEqual([])
    })

    it("answers a patient's own emergency after someone else wrote on their thread", async () => {
      await receive(email('m1'))
      await importPendingEmails(deps)
      await receive(email('m2', { fromAddress: 'other@example.com', bodyText: 'I am his wife' }))
      await importPendingEmails(deps)
      gmail.sent = []
      await receive(email('m3', { bodyText: EMERGENCY }))

      await importPendingEmails(deps)

      expect(await caseOf('m3')).toBe(await caseOf('m1'))
      expect(gmail.sent.map(({ to, body }) => [to, body.includes('911')])).toEqual([
        [PATIENT, true],
      ])
    })

    it("adds a forward to the patient's own open case from another thread", async () => {
      const open = await openSupportCase({
        channel: 'EMAIL',
        patientEmail: PATIENT,
        submissionId: null,
        at,
      })
      await receive(forward('m1', NOTE))
      await importPendingEmails(deps)
      await receive(forward('m2'))

      await importPendingEmails(deps)

      expect(await caseOf('m2')).toBe(open.id)
    })

    it("keeps a later forward with the case Jason holds, not the patient's closed one", async () => {
      await receive(forward('m1'))
      await importPendingEmails(deps)
      expect(await findSupportCase(await caseOf('m1'))).toMatchObject({ status: 'CLOSED' })
      await receive(forward('m2', { bodyText: forwardOf('other@example.com', 'Hello') }))
      await importPendingEmails(deps)
      const held = await openSupportCase({
        channel: 'EMAIL',
        patientEmail: PATIENT,
        submissionId: null,
        at,
      })
      await transitionCase('takeOver', held.id, { at })
      gmail.sent = []
      await receive(forward('m3'))

      await importPendingEmails(deps)

      expect(await caseOf('m3')).toBe(held.id)
      expect(gmail.sent).toEqual([])
    })

    it('keeps answering a patient whose forward on a shared thread was parked', async () => {
      await receive(forward('m1', { bodyText: forwardOf('other@example.com', 'Hello') }))
      await importPendingEmails(deps)
      gmail.sent = []
      await receive(forward('m2'))

      await failEveryTry()

      expect(await row('m2')).toMatchObject({ status: 'PARKED' })
      expect(await findSupportCase(await caseOf('m2'))).toMatchObject({ status: 'WAITING_DOCTOR' })
      expect(gmail.sent.map(({ to }) => to)).toEqual([PATIENT])
    })

    it("takes a patient's answer to the open case it was asked on, not to a newer one", async () => {
      await receive(email('m1'))
      await importPendingEmails(deps)
      const asked = await caseOf('m1')
      expect(await transitionCase('reopenClosed', asked, { at })).toMatchObject({ ok: true })
      await receive(email('m2', { fromAddress: 'other@example.com' }))
      await importPendingEmails(deps)
      const later = new Date(at.getTime() + 60_000)
      await openSupportCase({
        channel: 'EMAIL',
        patientEmail: PATIENT,
        submissionId: null,
        at: later,
      })
      await receive(email('m3', { bodyText: 'December 3 to 5' }))

      await importPendingEmails(deps)

      expect(await caseOf('m3')).toBe(asked)
    })

    it('gives a parked email on a new thread its own case and tells the patient', async () => {
      const held = await openSupportCase({
        channel: 'EMAIL',
        patientEmail: PATIENT,
        submissionId: null,
        at,
      })
      await transitionCase('takeOver', held.id, { at })
      await receive(email('m1'))

      await failEveryTry()

      expect(await caseOf('m1')).not.toBe(held.id)
      expect(gmail.sent.map(({ to }) => to)).toEqual([PATIENT])
    })

    it("marks a stranger's emergency as urgent when Gmail could not show the thread", async () => {
      await receive(email('m1'))
      await importPendingEmails(deps)
      gmail.sent = []
      await receive(email('m2', { fromAddress: 'other@example.com', bodyText: EMERGENCY }))
      vi.spyOn(gmail, 'getThread').mockRejectedValue(new Error('gmail down'))

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) await importPendingEmails(deps)

      expect((await urgentItem('m2'))[0].summary).toContain('gmail down')
      expect(gmail.sent).toEqual([])
    })

    async function failEveryTry() {
      models.checkSafety.mockRejectedValue(new Error('model timeout'))
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) await importPendingEmails(deps)
    }

    it.each([
      ['an unreadable forward', () => forward('m1', NOTE), 'could not be read'],
      [
        'a forward that fails the sender check',
        () => forward('m1', { headers: { 'authentication-results': 'mx.google.com; dmarc=fail' } }),
        'unauthenticated sender',
      ],
    ])('keeps the reason when the check keeps failing on %s', async (_, build, reason) => {
      await receive(build())

      await failEveryTry()

      expect(await listCaseChangeRequests(await caseOf('m1'))).toEqual([
        expect.objectContaining({
          reason: expect.stringContaining(reason),
          summary: expect.stringContaining('The emergency check failed'),
        }),
      ])
      expect(await findSupportCase(await caseOf('m1'))).toMatchObject({ status: 'NEEDS_HUMAN' })
      expect(gmail.sent).toEqual([])
    })

    it.each(['checkSafety', 'getThread'] as const)(
      "never answers a stranger on a patient's thread after %s failed",
      async (failing) => {
        await receive(email('m1'))
        await importPendingEmails(deps)
        gmail.sent = []
        const stranger = { fromAddress: 'other@example.com' }
        await receive(email('m2', stranger))
        const getThread = vi.spyOn(gmail, 'getThread')
        if (failing === 'getThread') getThread.mockRejectedValue(new Error('gmail down'))
        else models.checkSafety.mockRejectedValue(new Error('model timeout'))
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) await importPendingEmails(deps)
        getThread.mockRestore()
        models.checkSafety.mockResolvedValue({ emergency: 0.01, model: 'fake-safety' })
        await receive(email('m3', stranger))

        await importPendingEmails(deps)

        expect(await findSupportCase(await caseOf('m2'))).toMatchObject({ status: 'NEEDS_HUMAN' })
        expect(gmail.sent).toEqual([])
      }
    )

    it('checks a clinic email for an emergency when its import had stopped part way', async () => {
      await receive(forward('m1', { bodyText: `Help her. ${EMERGENCY}` }))
      await claimPendingEmails(1, new Date(at.getTime() - STALE_CLAIM_MS - 1))

      await importPendingEmails(deps)

      expect(await row('m1')).toMatchObject({ status: 'PARKED' })
      expect((await urgentItem('m1'))[0].summary).toContain('could not be read')
      expect(gmail.sent).toEqual([])
    })
  })

  it('does not trust a forward that only claims to come from the clinic', async () => {
    await receive(
      forward('m1', {
        headers: {
          'authentication-results':
            'mx.google.com; dmarc=fail header.from=platinumhealthclinic.com',
        },
      })
    )

    await importPendingEmails(deps)

    expect(models.classifyIntent).not.toHaveBeenCalled()
    expect(gmail.sent).toEqual([])
    expect(await findSupportCase(await caseOf('m1'))).toMatchObject({ patientEmail: CLINIC })
  })

  it("keeps another patient's forward out of a new case on the same thread", async () => {
    gmail.add(
      forward('old', { bodyText: forwardOf('other@example.com', 'I have a private illness') })
    )
    gmail.add(email('ours', { fromAddress: MAILBOX, bodyText: 'About your private illness' }))
    gmail.add(email('direct', { fromAddress: 'other@example.com', bodyText: 'It is private' }))
    await receive(forward('m1'))

    await importPendingEmails(deps)

    const messages = await listCaseMessages(await caseOf('m1'))
    expect(messages.map((message) => message.direction)).toEqual(['INBOUND', 'OUTBOUND'])
    expect(JSON.stringify(messages)).not.toContain('private')
  })

  it('leaves a recent claim to the poll that holds it', async () => {
    await receive(email('m1'))
    await claimPendingEmails(10, new Date(at.getTime() - 60_000))

    expect(await importPendingEmails(deps)).toMatchObject({ parked: 0, imported: 0 })
    expect(await row('m1')).toMatchObject({ status: 'CLAIMED' })
  })

  it('records a team reply sent from Gmail on the case and drops its draft', async () => {
    models.classifyIntent.mockResolvedValueOnce(UNSURE)
    await receive(email('m1'))
    await importPendingEmails(deps)
    const caseId = await caseOf('m1')
    expect((await findSupportCase(caseId))?.draftedAt).not.toBeNull()
    await receive(
      email('team', {
        fromAddress: MAILBOX,
        toAddress: `Fake Pending <${PATIENT.toUpperCase()}>`,
        labelIds: ['SENT'],
        bodyText: 'Hi, Jason here. Your note is on the way.',
        headers: { from: `Jason <${MAILBOX}>` },
      })
    )

    await importPendingEmails(deps)

    const written = (await listCaseMessages(caseId)).find((m) => m.writtenBy === MAILBOX)
    expect(written).toMatchObject({
      direction: 'OUTBOUND',
      from: `Jason <${MAILBOX}>`,
      writtenBy: MAILBOX,
      body: 'Hi, Jason here. Your note is on the way.',
    })
    expect(await row('team')).toMatchObject({
      status: 'IMPORTED',
      caseId,
      caseMessageId: written?.id,
    })
    expect((await findSupportCase(caseId))?.draftedAt).toBeNull()
  })

  it("skips a team email in the patient's thread that is not addressed to the patient", async () => {
    models.classifyIntent.mockResolvedValueOnce(UNSURE)
    await receive(email('m1'))
    await importPendingEmails(deps)
    const caseId = await caseOf('m1')
    const before = await findSupportCase(caseId)
    await receive(
      email('forward', {
        fromAddress: MAILBOX,
        toAddress: 'Kyle <kyle@example.com>',
        labelIds: ['SENT'],
        subject: 'Fwd: Where is my note?',
        bodyText: 'Can you please see this thread?',
        headers: { from: `Jason <${MAILBOX}>` },
      })
    )

    expect(await importPendingEmails(deps)).toMatchObject({ skipped: 1 })
    expect(await row('forward')).toMatchObject({
      status: 'SKIPPED',
      lastError: 'team email not addressed to the patient',
    })
    expect((await listCaseMessages(caseId)).map((m) => m.body)).not.toContain(
      'Can you please see this thread?'
    )
    expect(await findSupportCase(caseId)).toEqual(before)
  })

  it('skips a team email on a thread with no case', async () => {
    await receive(email('team', { fromAddress: MAILBOX, labelIds: ['SENT'], threadId: 'other' }))

    expect(await importPendingEmails(deps)).toMatchObject({ skipped: 1 })
    expect(await row('team')).toMatchObject({
      status: 'SKIPPED',
      lastError: 'team email on a thread with no case',
    })
  })

  it('opens a new case with the earlier thread messages as history', async () => {
    gmail.add(
      email('old', {
        fromAddress: MAILBOX,
        labelIds: ['SENT'],
        bodyText: 'Jason: we are looking into it.',
        headers: { from: `Jason <${MAILBOX}>` },
      })
    )
    await receive(email('m1', { bodyText: 'Thanks, any news?' }))

    await importPendingEmails(deps)

    const messages = await listCaseMessages(await caseOf('m1'))
    expect(messages.map((m) => [m.direction, m.body])).toEqual([
      ['OUTBOUND', 'Jason: we are looking into it.'],
      ['INBOUND', 'Thanks, any news?'],
      ['OUTBOUND', expect.stringContaining('in the queue for physician review')],
    ])
    expect(messages[1].outcome).not.toMatchObject({
      toJason: { reason: 'patient replied to a team member' },
    })
    expect(models.classifyIntent).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({ from: 'us', text: 'Jason: we are looking into it.' }),
        ]),
      })
    )
  })

  it('does not send an agent reply while the agent is paused', async () => {
    await setAgentPause(true, { by: 'doctor@example.com', at })
    await receive(email('m1'))

    await importPendingEmails(deps)

    expect(gmail.sent).toEqual([])
    expect((await findSupportCase(await caseOf('m1')))?.draftedAt).not.toBeNull()
  })
})

describe('mailCaseDraft', () => {
  async function caseWithDraft() {
    models.classifyIntent.mockResolvedValueOnce(UNSURE)
    await receive(email('m1'))
    await importPendingEmails(deps)
    const caseId = await caseOf('m1')
    const found = await findSupportCase(caseId)
    if (!found?.draftedAt) throw new Error('the agent wrote no draft')
    gmail.sent = []
    return { caseId, draftedAt: found.draftedAt, draftSubject: found.draftSubject }
  }

  async function listDraftSends(caseId: string) {
    return (await listCaseGmailSends(caseId)).filter((send) => send.sendKey.startsWith('draft:'))
  }

  function input(draftedAt: Date) {
    return {
      at: new Date('2026-12-14T16:05:00.000Z'),
      draftedAt,
      from: 'OnlineDoctorNote Support',
      body: 'Edited reply',
      sentBy: 'doctor@example.com',
      tag: null,
      step: null,
    }
  }

  it('sends the draft from Gmail in the thread and records it once', async () => {
    const { caseId, draftedAt, draftSubject } = await caseWithDraft()

    expect(await mailCaseDraft(caseId, input(draftedAt), () => deps.mail)).toEqual({ ok: true })
    expect(await mailCaseDraft(caseId, input(draftedAt), () => deps.mail)).toEqual({
      ok: false,
      error: 'Not sent: the draft changed. Reload the case',
    })

    const sendKey = `draft:${caseId}:${draftedAt.toISOString()}`
    expect(gmail.sent).toEqual([
      expect.objectContaining({
        threadId: 'thread_1',
        to: PATIENT,
        body: 'Edited reply',
        subject: draftSubject,
        inReplyTo: '<m1@mail.example.com>',
        sendKey,
      }),
    ])
    const messages = await listCaseMessages(caseId)
    expect(messages.at(-1)).toMatchObject({ body: 'Edited reply', writtenBy: 'doctor@example.com' })
    expect(await listDraftSends(caseId)).toEqual([
      expect.objectContaining({ sendKey, status: 'SENT', caseMessageId: messages.at(-1)?.id }),
    ])
  })

  it('refuses a draft whose send already started', async () => {
    const { caseId, draftedAt } = await caseWithDraft()
    await claimGmailSend({
      sendKey: `draft:${caseId}:${draftedAt.toISOString()}`,
      caseId,
      gmailThreadId: 'thread_1',
      toAddress: PATIENT,
      createdAt: at,
    })

    expect(await mailCaseDraft(caseId, input(draftedAt), () => deps.mail)).toEqual({
      ok: false,
      error:
        'Not sent: an earlier send of this reply did not finish. Check Sent in Gmail before writing again',
    })
    expect(gmail.sent).toEqual([])
  })

  it('keeps the draft when Gmail refuses the send, and can send it again', async () => {
    const { caseId, draftedAt } = await caseWithDraft()
    gmail.failNext = new GmailSendRejected('HTTP 400')

    expect(await mailCaseDraft(caseId, input(draftedAt), () => deps.mail)).toEqual({
      ok: false,
      error: 'Not sent: Gmail refused it (HTTP 400)',
    })
    expect((await findSupportCase(caseId))?.draftedAt).toEqual(draftedAt)
    expect(await mailCaseDraft(caseId, input(draftedAt), () => deps.mail)).toEqual({ ok: true })
    expect(gmail.sent).toHaveLength(1)
  })

  it('keeps the send open when Gmail does not answer, so it is never sent twice', async () => {
    const { caseId, draftedAt } = await caseWithDraft()
    gmail.failNext = new Error('timeout')

    expect(await mailCaseDraft(caseId, input(draftedAt), () => deps.mail)).toEqual({
      ok: false,
      error: 'Gmail did not confirm the send (timeout). Check Sent in Gmail before writing again',
    })
    expect(await mailCaseDraft(caseId, input(draftedAt), () => deps.mail)).toMatchObject({
      ok: false,
    })
    expect(gmail.sent).toEqual([])
    expect(await listDraftSends(caseId)).toEqual([
      expect.objectContaining({ status: 'SENDING', error: 'timeout' }),
    ])
  })

  it('refuses to send a Gmail case when Gmail sending is off', async () => {
    const { caseId, draftedAt } = await caseWithDraft()

    expect(await mailCaseDraft(caseId, input(draftedAt), () => null)).toEqual({
      ok: false,
      error: 'Not sent: this case came from Gmail and Gmail sending is off (GMAIL_AGENT_ENABLED)',
    })
  })

  it('refuses a closed case', async () => {
    const { caseId, draftedAt } = await caseWithDraft()
    const closed = await closeCase(caseId, { at, by: 'doctor@example.com' })
    expect(closed.ok).toBe(true)

    expect(await mailCaseDraft(caseId, input(draftedAt), () => deps.mail)).toEqual({
      ok: false,
      error: 'Not sent: the case is closed',
    })
    expect(gmail.sent).toEqual([])
  })
})

describe('mailTeamReply', () => {
  const reply = {
    at,
    from: 'Jason (OnlineDoctorNote)',
    subject: 'Re: Where is my note?',
    body: 'Sending it now.',
    writtenBy: 'doctor@example.com',
  }

  const signed = withSignOff(reply.body)

  it('sends a team reply from Gmail with the sign-off, closes the case and sends nothing more', async () => {
    models.classifyIntent.mockResolvedValueOnce(UNSURE)
    await receive(email('m1'))
    await importPendingEmails(deps)
    const caseId = await caseOf('m1')

    expect(await mailTeamReply(caseId, reply, () => deps.mail)).toEqual({ ok: true })
    expect(await findSupportCase(caseId)).toMatchObject({ status: 'CLOSED' })
    expect(await mailTeamReply(caseId, reply, () => deps.mail)).toEqual({
      ok: false,
      error: 'Not sent: the case is closed',
    })
    expect(gmail.sent.filter((sent) => sent.body === signed)).toHaveLength(1)
    expect(gmail.sent.at(-1)).toMatchObject({
      from: `Jason (OnlineDoctorNote) <${MAILBOX}>`,
      body: signed,
    })
    expect((await listCaseMessages(caseId)).at(-1)).toMatchObject({ body: signed })
  })

  it('records the reply without Gmail on a case that did not come from Gmail', async () => {
    const opened = await openSupportCase({
      channel: 'PLAYGROUND',
      patientEmail: PATIENT,
      submissionId: null,
      at,
    })

    const result = await mailTeamReply(opened.id, reply, () => {
      throw new Error('Gmail must not be used')
    })

    expect(result).toEqual({ ok: true })
    expect(gmail.sent).toEqual([])
    expect((await listCaseMessages(opened.id)).map((m) => m.body)).toEqual([signed])
  })
})
