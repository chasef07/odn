import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listCaseIssues } from '@/components/admin/inbox/notes'
import { createVerifiedUser } from '@/db/auth'
import { setAgentPause } from '@/db/email-agent-pause'
import {
  closeCase,
  decideChangeRequest,
  recordCaseTurn,
  recordPassedOn,
  recordTeamReply,
  sendDraft,
  transitionCase,
} from '@/db/support-case-lifecycle'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import { claimPendingEmails, findSupportEmail, linkClaimedEmail } from '@/db/support-email'
import { instantOf } from '@/lib/dates'
import { INTENT_TAGS, type IntentTag } from '@/lib/email-agent/classify'
import { NO_DETAILS } from '@/lib/email-agent/extract-request'
import { GmailSendRejected, type GmailClient, type GmailEmail, type GmailReply } from '@/lib/gmail'
import { liveDeps } from '../../pipeline'
import { PLAYGROUND_PATIENTS } from '../../scenarios/fixtures'
import { seedPlaygroundPatients } from '../../scenarios/patients'
import type { ModelDeps } from '../../scenarios/turn'
import { acknowledgeHandOff } from '../acknowledge'
import { importPendingEmails, MAX_ATTEMPTS, storeGmailEmail, type ImportDeps } from '../import'

vi.mock('@/db/support-case-lifecycle', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db/support-case-lifecycle')>()
  return { ...actual, recordPassedOn: vi.fn(actual.recordPassedOn) }
})

const MAILBOX = 'demo@example.test'
const PATIENT = PLAYGROUND_PATIENTS.pending.email
const PASSED_ON = "We've passed your message to our team for review."

function verdict(tag: IntentTag, top = 0.95) {
  const probabilities = Object.fromEntries(
    INTENT_TAGS.map((t) => [t, t === tag ? top : (1 - top) / (INTENT_TAGS.length - 1)])
  ) as Record<IntentTag, number>
  return { tag, probabilities, model: 'fake-decision' }
}

const UNSURE = verdict('refund', 0.5)

const models = {
  checkSafety: vi.fn<ModelDeps['checkSafety']>(),
  classifyIntent: vi.fn<ModelDeps['classifyIntent']>(),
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
  addsNothing: vi.fn(async () => 0.1),
  noteUnwanted: vi.fn(async () => 0.1),
  extractEmailChange: vi.fn(async () => ({ correctEmail: null, wrongEmail: null })),
  judgeKnowledge: vi.fn(async () => 0.1),
  answerFromKnowledge: vi.fn(async () => ({
    answerable: false,
    entryIds: [],
    reply: '',
    language: 'en' as const,
  })),
  clarify: vi.fn(async () => ({ question: 'What do you need?', language: 'en' as const })),
} satisfies ModelDeps

let sent: GmailReply[]
let markedRead: string[]
let sendError: Error | null
let deps: ImportDeps
let minute: number

const clock = () => new Date(Date.UTC(2026, 11, 14, 15, minute, 30))

const gmail: GmailClient = {
  currentHistoryId: async () => '1',
  listHistorySince: async () => ({ expired: false, historyId: '1', messageIds: [] }),
  getMessage: async () => null,
  getThread: async () => [],
  send: async (reply) => {
    if (sendError) throw sendError
    sent.push(reply)
    return { id: `sent_${sent.length}`, threadId: reply.threadId }
  },
  markThreadRead: async (threadId) => {
    markedRead.push(threadId)
  },
}

async function store(id: string, bodyText: string, change: Partial<GmailEmail> = {}) {
  minute += 1
  const fromAddress = change.fromAddress ?? PATIENT
  await storeGmailEmail(
    {
      id,
      threadId: 'thread_1',
      labelIds: ['INBOX'],
      receivedAt: new Date(Date.UTC(2026, 11, 14, 15, minute)),
      fromAddress,
      toAddress: MAILBOX,
      subject: 'My note',
      bodyText,
      ...change,
      headers: {
        from: `Fake Pending <${fromAddress}>`,
        'message-id': `<${id}@mail.example.com>`,
        'authentication-results': `mx.google.com; dmarc=pass header.from=${fromAddress.split('@')[1]}`,
        ...change.headers,
      },
    },
    MAILBOX,
    true
  )
}

async function receive(id: string, bodyText: string, change: Partial<GmailEmail> = {}) {
  await store(id, bodyText, change)
  return importPendingEmails(deps)
}

function jasonWrites(id: string, bodyText: string) {
  return receive(id, bodyText, {
    fromAddress: MAILBOX,
    toAddress: PATIENT,
    labelIds: ['SENT'],
    headers: { from: `Jason <${MAILBOX}>` },
  })
}

async function caseOf(id: string) {
  const caseId = (await findSupportEmail(id))?.caseId
  if (!caseId) throw new Error(`email ${id} has no case`)
  return caseId
}

const waiting = async (id: string) =>
  (await listCaseChangeRequests(await caseOf(id))).filter(({ status }) => status === 'PENDING')

beforeEach(async () => {
  minute = 0
  sent = []
  markedRead = []
  sendError = null
  models.checkSafety.mockReset().mockResolvedValue({ emergency: 0.01, model: 'fake-safety' })
  models.classifyIntent.mockReset().mockResolvedValue(UNSURE)
  models.acknowledgesOnly.mockReset().mockResolvedValue(0.1)
  deps = {
    gmail,
    mail: { gmail, mailbox: MAILBOX, now: clock },
    mailbox: MAILBOX,
    workflow: {
      ...liveDeps({ sendPatientEmail: vi.fn(async () => ({ delivered: true })) }),
      ...models,
      now: () => instantOf(clock()),
    },
    now: clock,
  }
  const admin = await createVerifiedUser({ email: 'doctor@example.com', name: 'Doc' })
  await seedPlaygroundPatients(admin.id)
})

describe('a patient whose email goes to Jason', () => {
  it('hears it once until Jason replies, while the question stays a draft in his queue', async () => {
    expect(await receive('m1', 'It is about my order')).toMatchObject({ sent: 1, sendFailures: 0 })

    expect(sent.map((reply) => [reply.to, reply.threadId])).toEqual([[PATIENT, 'thread_1']])
    expect(sent[0].body).toContain(PASSED_ON)
    const caseId = await caseOf('m1')
    const held = await findSupportCase(caseId)
    expect(held).toMatchObject({ draftTemplateId: 'clarify' })
    expect(held?.status).not.toBe('CLOSED')
    expect(held?.draftBody).toContain('What do you need?')
    expect(await waiting('m1')).toHaveLength(1)
    expect(markedRead).toEqual([])
    expect((await listCaseMessages(caseId)).at(-1)).toMatchObject({
      direction: 'OUTBOUND',
      templateId: 'passed_to_team',
      body: sent[0].body,
    })

    await receive('m2', 'The one from Monday')
    expect(sent).toHaveLength(1)

    await jasonWrites('t1', 'We are on it.')
    await receive('m3', 'Something else about my order')
    expect(sent).toHaveLength(2)
    expect(sent[1].body).toContain(PASSED_ON)
  })

  it('hears it again after Jason decides without writing', async () => {
    await receive('m1', 'It is about my order')
    const [request] = await waiting('m1')
    minute += 1
    await decideChangeRequest('approve', request.id, { at: clock(), decidedBy: 'doctor' })

    await receive('m2', 'Something else about my order')

    expect(sent).toHaveLength(2)
  })

  it('hears it after answering Jason, and the next message still counts as an answer to him', async () => {
    await receive('m1', 'It is about my order')
    await jasonWrites('t1', 'Please send me the name of your clinic.')
    await receive('m2', 'Example Clinic')
    expect(sent).toHaveLength(2)

    models.classifyIntent.mockResolvedValue(verdict('note_status'))
    await receive('m3', 'In Example City')

    expect(sent).toHaveLength(2)
    expect((await listCaseMessages(await caseOf('m1'))).at(-1)?.outcome).toMatchObject({
      reply: { templateId: 'awaiting_review' },
    })
    expect(await waiting('m1')).toEqual([
      expect.objectContaining({ reason: 'patient replied to a team member' }),
    ])
  })

  it('leaves no trace of the line in what the agent reads about their earlier case', async () => {
    await receive('m1', 'It is about my order')
    await jasonWrites('t1', 'We are on it.')
    await receive('m2', 'Something else about my order')
    await closeCase(await caseOf('m1'), { at: clock(), by: 'doctor' })
    await receive('m3', 'A new question', { threadId: 'thread_2' })

    const read = JSON.stringify(models.classifyIntent.mock.lastCall)
    expect(read).toContain('Our last reply: written by a person on our team')
  })

  it('gets the line in place of a held reply that says the same', async () => {
    await jasonHasAsked()
    models.classifyIntent.mockResolvedValue(verdict('accommodations'))
    await receive('m2', 'I have no work restrictions', {
      fromAddress: PLAYGROUND_PATIENTS.approved.email,
      toAddress: MAILBOX,
    })

    expect(sent.at(-1)?.body).toContain(PASSED_ON)
    expect(await findSupportCase(await caseOf('m2'))).toMatchObject({ draftedAt: null })
    expect(await waiting('m2')).toHaveLength(1)
  })

  it.each(['Can I have one more day?', 'Help', '???'])(
    'hears it when the AI fails on "%s", but only after the last try',
    async (text) => {
      models.checkSafety.mockRejectedValue(new Error('model timeout'))
      await store('m1', text)
      for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
        await importPendingEmails(deps)
        expect(sent).toEqual([])
      }

      expect(await importPendingEmails(deps)).toMatchObject({ parked: 1, sent: 1 })

      expect(sent.map((reply) => reply.body)).toEqual([expect.stringContaining(PASSED_ON)])
      expect(await waiting('m1')).toHaveLength(1)
    }
  )

  it('hears nothing more when an import stopped after a reply may have gone out', async () => {
    await receive('m1', 'It is about my order')
    await jasonWrites('t1', 'We are on it.')
    await store('m2', 'Any news?')
    const [row] = await claimPendingEmails(1, new Date('2026-12-14T14:00:00.000Z'))
    const caseId = await caseOf('m1')
    const [message] = await listCaseMessages(caseId)
    await linkClaimedEmail(row.id, { caseId, caseMessageId: message.id })
    await importPendingEmails(deps)
    expect(sent).toHaveLength(1)

    await store('m3', 'Any news today?')
    await claimPendingEmails(1, new Date('2026-12-14T14:00:00.000Z'))
    await importPendingEmails(deps)
    expect(sent).toHaveLength(2)
  })

  it('hears it when their answer to Jason reads like a thank-you but says more', async () => {
    await receive('m1', 'It is about my order')
    await jasonWrites('t1', 'Please send me the name of your clinic.')
    models.acknowledgesOnly.mockResolvedValue(0.95)
    await receive('m2', 'Ok it is Example Clinic')
    expect(await waiting('m2')).toHaveLength(1)
    expect(sent).toHaveLength(2)
  })

  it('hears it when the earlier reply that said so never went out', async () => {
    const maybe = PLAYGROUND_PATIENTS.maybe.email
    sendError = new GmailSendRejected('refused')
    models.classifyIntent.mockResolvedValue(verdict('maybe_reply'))
    await receive('m1', 'My symptoms started on Monday', { fromAddress: maybe })
    const caseId = await caseOf('m1')
    expect((await listCaseMessages(caseId)).at(-1)?.templateId).toBe('queued_maybe_reply')
    await transitionCase('handBack', caseId, { at: clock() })

    sendError = null
    models.checkSafety.mockRejectedValue(new Error('model timeout'))
    await store('m2', 'Did you get my answer?', { fromAddress: maybe })
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) await importPendingEmails(deps)
    expect(sent.map((reply) => reply.body)).toEqual([expect.stringContaining(PASSED_ON)])
  })

  it('never gets a second copy when Gmail does not confirm the first', async () => {
    sendError = new Error('timeout')
    await receive('m1', 'It is about my order')
    expect(await listCaseMessages(await caseOf('m1'))).toHaveLength(1)

    sendError = null
    await receive('m2', 'The one from Monday')
    expect(sent).toEqual([])
    expect(await waiting('m1')).toHaveLength(1)
  })

  it('is not read twice when the line went out but could not be recorded', async () => {
    vi.mocked(recordPassedOn).mockRejectedValueOnce(new Error('database gone'))
    expect(await receive('m1', 'It is about my order')).toMatchObject({ imported: 1, retrying: 0 })
    expect(await findSupportEmail('m1')).toMatchObject({
      status: 'IMPORTED',
      lastError: 'patient not told: database gone',
    })
    await receive('m2', 'The one from Monday')
    expect(sent).toHaveLength(1)
  })

  it('stays in the queue, with nothing recorded as sent, when Gmail refuses the line', async () => {
    sendError = new GmailSendRejected('refused')
    expect(await receive('m1', 'It is about my order')).toMatchObject({ imported: 1, sent: 0 })

    expect(await findSupportEmail('m1')).toMatchObject({
      status: 'IMPORTED',
      lastError: expect.stringContaining('refused'),
    })
    expect((await listCaseMessages(await caseOf('m1'))).map((m) => m.direction)).toEqual([
      'INBOUND',
    ])
    expect(await waiting('m1')).toHaveLength(1)

    sendError = null
    await receive('m2', 'The one from Monday')
    expect(sent).toHaveLength(1)
  })
})

async function jasonHasAsked() {
  await receive('m1', 'It is about my order', { fromAddress: PLAYGROUND_PATIENTS.approved.email })
  await receive('t1', 'Do you have any restrictions?', {
    fromAddress: MAILBOX,
    toAddress: PLAYGROUND_PATIENTS.approved.email,
    labelIds: ['SENT'],
    headers: { from: `Jason <${MAILBOX}>` },
  })
}

describe('an email that gets no such line', () => {
  it.each([
    ['other', 0.99],
    ['not_patient', 0.6],
  ] as const)('is an ad or alert read as %s: no order and never written to', async (tag, sure) => {
    models.classifyIntent.mockResolvedValue(verdict(tag, sure))
    await receive('ad', 'Your free website plan is ready', { fromAddress: 'sales@example.net' })
    expect(await waiting('ad')).toHaveLength(1)

    models.checkSafety.mockRejectedValue(new Error('model timeout'))
    await store('alert', 'Your receipt', { fromAddress: 'news@example.org', threadId: 'thread_2' })
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) await importPendingEmails(deps)
    expect(await waiting('alert')).toHaveLength(1)

    expect(sent).toEqual([])
  })

  it('is from someone without an order who does ask for something we know: they are told', async () => {
    models.classifyIntent.mockResolvedValue(verdict('dates_wrong', 0.5))
    await receive('m1', 'My note has the wrong dates', { fromAddress: 'other@example.com' })
    expect(sent).toHaveLength(1)
  })

  it('arrives while the agent is paused', async () => {
    await setAgentPause(true, { by: 'doctor@example.com', at: clock() })
    models.classifyIntent.mockResolvedValue(verdict('refund'))
    await receive('m1', 'I want a refund, I no longer need it')
    expect(await waiting('m1')).toHaveLength(1)
    expect(sent).toEqual([])
  })

  it('arrives on a case a person has taken over', async () => {
    await receive('m1', 'It is about my order')
    await jasonWrites('t1', 'We are on it.')
    await receive('m2', 'Something else about my order')
    const before = sent.length
    const [request] = await waiting('m1')
    minute += 1
    await decideChangeRequest('approve', request.id, { at: clock(), decidedBy: 'doctor' })
    await transitionCase('takeOver', await caseOf('m1'), { at: clock() })

    await receive('m3', 'One more thing')

    expect(await waiting('m1')).toHaveLength(1)
    expect(sent).toHaveLength(before)
  })

  it('was already answered by Jason in Gmail before the agent got to it', async () => {
    await store('m1', 'It is about my order')
    await jasonWrites('t1', 'All done.')
    expect(sent).toEqual([])
  })

  it('has nothing left waiting for Jason', async () => {
    await receive('m1', 'It is about my order')
    const caseId = await caseOf('m1')
    const [request] = await waiting('m1')
    minute += 1
    await decideChangeRequest('approve', request.id, { at: clock(), decidedBy: 'doctor' })
    const row = await findSupportEmail('m1')
    if (!row) throw new Error('no email')

    expect(await acknowledgeHandOff(row, caseId, 'refund', deps)).toEqual({
      sent: false,
      error: null,
    })
  })

  it("comes from someone else on another patient's thread, even when the import stopped", async () => {
    await receive('m1', 'It is about my order')
    await store('m2', 'Hello', { fromAddress: PLAYGROUND_PATIENTS.approved.email })
    await claimPendingEmails(1, new Date('2026-12-14T14:00:00.000Z'))
    expect(await importPendingEmails(deps)).toMatchObject({ parked: 1 })
    expect(sent.map((reply) => reply.to)).toEqual([PATIENT])
  })

  it('only acknowledges, while a request the patient knows about waits', async () => {
    models.classifyIntent.mockResolvedValue(verdict('refund'))
    await receive('m1', 'I want a refund, I no longer need it')
    models.acknowledgesOnly.mockResolvedValue(0.95)
    await receive('m2', 'I understand, talk soon')
    expect(sent.map((reply) => reply.body)).toEqual([
      expect.stringContaining('your refund request is being reviewed'),
    ])
  })

  it('fails the sender check, on the import and on the last try', async () => {
    const forged = { headers: { 'authentication-results': 'mx.google.com; dmarc=fail' } }
    await receive('m1', 'It is about my order', forged)
    expect(await waiting('m1')).toHaveLength(1)
    await store('m2', 'It is about my order', forged)
    await claimPendingEmails(1, new Date('2026-12-14T14:00:00.000Z'))
    expect(await importPendingEmails(deps)).toMatchObject({ parked: 1 })
    expect(sent).toEqual([])
  })

  it('is a plain thank-you, even when nobody could read it', async () => {
    await receive('m1', 'It is about my order')
    await jasonWrites('t1', 'Please wait for our email.')
    await receive('m2', 'Thank you so much!')
    await receive('m4', 'Thank youSent from my iPhone')
    await receive('m5', 'thank you\n\nSent from Yahoo Mail for iPhone')
    models.checkSafety.mockRejectedValue(new Error('model timeout'))
    await store('m3', 'Thanks\n\nSent from my iPhone')
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) await importPendingEmails(deps)
    expect(sent).toHaveLength(1)
  })

  it('comes in while a decision reply waits to go out', async () => {
    await receive('m1', 'It is about my order')
    const [request] = await waiting('m1')
    minute += 1
    await decideChangeRequest(
      'approve',
      request.id,
      { at: clock(), decidedBy: 'doctor' },
      { subject: 'Re: My note', body: 'Done.', templateId: 'decision_doctor_answer' }
    )
    await receive('m2', 'Hello?')
    expect(await waiting('m2')).toHaveLength(1)
    expect(sent).toHaveLength(1)
  })
})

describe('the next email after Jason uses the review screen', () => {
  const REFUND = 'I want a refund, I no longer need it'

  beforeEach(() => models.classifyIntent.mockResolvedValue(verdict('refund')))

  async function jasonReplies(caseId: string, body: string) {
    minute += 1
    const reply = await recordTeamReply(caseId, {
      at: clock(),
      from: 'Jason (OnlineDoctorNote)',
      subject: 'Re: My note',
      body,
      writtenBy: 'doctor',
      keepsOpen: true,
    })
    expect(reply.ok).toBe(true)
  }

  const written = async (caseId: string) =>
    (await listCaseMessages(caseId)).filter(({ direction }) => direction === 'INBOUND')

  it('shows the answer to his question on his list, still as one row, with the refund still open', async () => {
    await receive('m1', REFUND)
    const caseId = await caseOf('m1')
    await jasonReplies(caseId, 'Which clinic declined your note?')
    models.classifyIntent.mockResolvedValue(verdict('technical_issue'))
    await receive('m2', 'Example Clinic declined it')

    const [row, ...others] = await listCaseIssues()
    expect(others).toEqual([])
    expect(row.caseId).toBe(caseId)
    expect(row.requests.map(({ kind, reason }) => [kind, reason])).toEqual([
      ['REFUND', expect.any(String)],
      ['REVIEW', 'patient replied to a team member'],
    ])
    expect((await written(caseId)).at(-1)?.body).toBe('Example Clinic declined it')
  })

  it('shows the next email on a case someone took over on his list, still as one row', async () => {
    await receive('m1', REFUND)
    const caseId = await caseOf('m1')
    minute += 1
    await transitionCase('takeOver', caseId, { at: clock() })
    await jasonReplies(caseId, 'I am looking at this today.')
    const before = sent.length
    models.classifyIntent.mockResolvedValue(verdict('technical_issue'))
    await receive('m2', 'My note does not open either')

    const [row, ...others] = await listCaseIssues()
    expect(others).toEqual([])
    expect(row.requests.map(({ kind }) => kind)).toEqual(['REVIEW', 'REFUND'])
    expect((await written(caseId)).at(-1)?.body).toBe('My note does not open either')
    expect(sent.slice(before).map((reply) => reply.body)).not.toContainEqual(
      expect.stringMatching(/approved|declined/i)
    )
  })

  it.each(['REFUND', 'FORM'] as const)(
    'brings a %s request that waits on an answer back to his list',
    async (kind) => {
      await receive('m1', REFUND)
      const caseId = await caseOf('m1')
      if (kind === 'FORM') {
        const [refund] = await waiting('m1')
        minute += 1
        await decideChangeRequest('handle', refund.id, { at: clock(), decidedBy: 'doctor' })
        await recordCaseTurn(
          { caseId },
          {
            at: clock(),
            inbound: {
              from: PATIENT,
              subject: 'My note',
              body: 'Here is the form',
              sentAt: clock(),
            },
            outcome: {},
            reply: null,
            request: {
              kind,
              submissionId: refund.submissionId,
              proposed: { attachmentId: 'a1' },
              summary: 'Complete a form',
              reason: 'patient sent a form for the doctor',
            },
            step: 'awaitDoctor',
            draft: false,
            reopen: true,
            answers: false,
          }
        )
      }
      const [asked] = await waiting('m1')
      expect(asked.kind).toBe(kind)
      minute += 1
      await decideChangeRequest(
        'needInfo',
        asked.id,
        { at: clock(), decidedBy: 'doctor' },
        { subject: 'Re: My note', body: 'Why?', templateId: 'decision_needs_info' }
      )
      minute += 1
      const held = await findSupportCase(caseId)
      await sendDraft(caseId, {
        at: clock(),
        draftedAt: held!.draftedAt!,
        from: 'agent',
        body: 'Why?',
        sentBy: 'doctor',
        tag: null,
        step: null,
      })
      expect(await listCaseIssues()).toEqual([])

      models.classifyIntent.mockResolvedValue(verdict('technical_issue'))
      await receive('m2', 'My clinic did not take it')

      const [row, ...others] = await listCaseIssues()
      expect(others).toEqual([])
      expect(row.requests).toEqual([
        expect.objectContaining({
          id: asked.id,
          summary: expect.stringContaining('My clinic did not take it'),
        }),
      ])
    }
  )

  it('gets a new item for each email after a handled one, and never hears it was approved', async () => {
    models.classifyIntent.mockResolvedValue(verdict('dates_wrong'))
    const from = { fromAddress: PLAYGROUND_PATIENTS.approved.email }
    await receive('m1', 'My note has the wrong dates', from)
    await receive('m2', 'The dates are wrong', from)
    const caseId = await caseOf('m1')
    const [handOff] = await waiting('m1')
    expect(handOff.kind).toBe('REVIEW')
    minute += 1
    await decideChangeRequest('approve', handOff.id, { at: clock(), decidedBy: 'doctor' })
    await closeCase(caseId, { at: clock(), by: 'doctor' })

    await receive('m3', 'The dates are still wrong', from)

    const [row] = await listCaseIssues()
    expect(row?.requests.map(({ kind, status }) => [kind, status])).toEqual([['REVIEW', 'PENDING']])
    for (const { body } of sent) expect(body).not.toMatch(/approved|declined/i)
  })

  it('never hears that a refund marked as handled was approved or declined, and a new ask is a new request', async () => {
    await receive('m1', REFUND)
    const caseId = await caseOf('m1')
    const [refund] = await waiting('m1')
    minute += 1
    await decideChangeRequest('handle', refund.id, { at: clock(), decidedBy: 'doctor' })
    await closeCase(caseId, { at: clock(), by: 'doctor' })
    expect(await listCaseIssues()).toEqual([])

    await receive('m2', 'Hello, I still want my refund')

    const [row] = await listCaseIssues()
    expect(row.requests.map(({ kind, status }) => [kind, status])).toEqual([['REFUND', 'PENDING']])
    expect(row.requests[0].id).not.toBe(refund.id)
    for (const { body } of sent) expect(body).not.toMatch(/approved|declined/i)
  })
})
