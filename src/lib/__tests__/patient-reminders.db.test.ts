import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSend } = vi.hoisted(() => ({ mockSend: vi.fn() }))

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: mockSend }
  },
}))

import { seedSubmission } from '@/db/__tests__/seed'
import { setAgentPause } from '@/db/email-agent-pause'
import { remindersSince } from '@/db/patient-reminders'
import {
  addCaseMessage,
  findSupportCase,
  listCaseMessages,
  listChangeRequests,
} from '@/db/support-cases'
import { decideChangeRequest, openSupportCase, transitionCase } from '@/db/support-case-lifecycle'
import { finishClaimedEmail, claimPendingEmails, storeSupportEmail } from '@/db/support-email'
import type { Submission } from '@/db/types'
import { AGENT_SENDER } from '@/lib/email-agent/senders'
import { mailCaseDraft, mailTeamReply, type MailDeps } from '@/lib/email-agent/gmail/send'
import type { GmailClient } from '@/lib/gmail'
import { logger } from '@/lib/logger'
import { MAYBE_REASONS } from '@/lib/maybe-reasons'
import { sendDueReminders } from '../patient-reminders'

const ASKED = new Date('2026-12-05T10:00:00.000Z')
const hours = (n: number) => new Date(ASKED.getTime() + n * 3_600_000)

const TEXTS = [
  'We are following up on our previous email. Please respond so the doctor can proceed with your request.',
  'We have not yet received a response to our previous email. Please note that your request will remain pending until we hear back from you.',
  'We are following up once more regarding your pending request. Please let us know how you would like to proceed. If we do not receive a response, we will issue a refund.',
]

const gmailSend = vi.fn<GmailClient['send']>()

function runAt(hour: number, withGmail = true) {
  const now = () => hours(hour)
  const gmail = { send: gmailSend } as unknown as GmailClient
  const mail: MailDeps | null = withGmail ? { gmail, mailbox: 'hello@example.test', now } : null
  return sendDueReminders({ mail, now })
}

function seedMaybe(overrides: Partial<Submission> = {}) {
  return seedSubmission(
    { status: 'MAYBE', refund: 'none' },
    { id: 'order', maybeReason: 'FEVER', maybeEmailSentAt: ASKED, reviewedAt: ASKED, ...overrides }
  )
}

async function email(id: string, receivedAt: Date) {
  await storeSupportEmail({
    gmailMessageId: id,
    gmailThreadId: 'thread_1',
    kind: 'PATIENT',
    fromAddress: 'john@example.com',
    fromHeader: 'john@example.com',
    toAddress: 'hello@example.test',
    subject: 'Change my dates',
    bodyText: 'Please',
    rfcMessageId: `<${id}@example.com>`,
    referencesHeader: null,
    replyTo: null,
    dmarc: 'pass',
    receivedAt,
    status: 'PENDING',
  })
}

async function seedWaitingCase() {
  const found = await openSupportCase({
    channel: 'EMAIL',
    patientEmail: 'john@example.com',
    submissionId: null,
    at: hours(-1),
  })
  await email('first', hours(-1))
  const [claimed] = await claimPendingEmails(1, hours(-1))
  await finishClaimedEmail(claimed.id, {
    status: 'IMPORTED',
    caseId: found.id,
    caseMessageId: null,
    lastError: null,
  })
  await addCaseMessage({
    caseId: found.id,
    direction: 'OUTBOUND',
    from: AGENT_SENDER,
    subject: 'Re: Change my dates',
    body: 'Which dates?',
    sentAt: ASKED,
    outcome: null,
    writtenBy: null,
  })
  await transitionCase('awaitPatient', found.id, { at: ASKED })
  return found.id
}

describe('sendDueReminders', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mockSend.mockResolvedValue({ data: { id: 'email_1' }, error: null })
    gmailSend.mockImplementation(async ({ sendKey }) => ({
      id: `sent:${sendKey}`,
      threadId: 'thread_1',
    }))
    await remindersSince(hours(-24))
  })

  it('sends a Maybe patient each reminder once, as a reply in the same thread', async () => {
    await seedMaybe()

    for (const hour of [2.9, 3, 3.1, 24, 25, 72, 73, 100]) await runAt(hour)

    expect(mockSend).toHaveBeenCalledTimes(3)
    mockSend.mock.calls.forEach(([sent], index) => {
      expect(sent).toMatchObject({
        to: 'john@example.com',
        subject: "Re: Update on your doctor's note request",
        headers: {
          'In-Reply-To': '<maybe-order@onlinedoctornote.com>',
          References: '<maybe-order@onlinedoctornote.com>',
        },
      })
      expect(sent.html).toContain('Hi <strong>John Doe</strong>')
      expect(sent.html).toContain(TEXTS[index])
    })
    expect(gmailSend).not.toHaveBeenCalled()
  })

  it('sends a waiting support case all three reminders in its Gmail thread, with no word of a refund', async () => {
    const caseId = await seedWaitingCase()

    for (const hour of [3, 3.1, 24, 25, 72, 73, 96, 120]) {
      expect(await runAt(hour)).toMatchObject({ refundsToDecide: 0 })
    }

    expect(gmailSend.mock.calls.map(([sent]) => sent)).toMatchObject([
      {
        threadId: 'thread_1',
        to: 'john@example.com',
        subject: 'Re: Change my dates',
        inReplyTo: '<first@example.com>',
      },
      { threadId: 'thread_1' },
      { threadId: 'thread_1' },
    ])
    const texts = [
      TEXTS[0],
      TEXTS[1],
      'We are following up once more regarding your pending request. Please let us know how you would like to proceed.',
    ]
    gmailSend.mock.calls.forEach(([sent], index) => {
      expect(sent.body).toMatch(/^Hello,\n\n/)
      expect(sent.body).toContain(`${texts[index]}\n\nThank you,`)
    })
    expect((await listCaseMessages(caseId)).map(({ templateId }) => templateId)).toEqual([
      null,
      'patient_reminder',
      'patient_reminder',
      'patient_reminder',
    ])
    expect(await listChangeRequests('PENDING')).toEqual([])
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('stops both kinds as soon as the patient writes', async () => {
    await seedMaybe({ email: 'john@example.com', reviewedAt: hours(-5) })
    await seedWaitingCase()
    await runAt(3)
    expect([mockSend.mock.calls.length, gmailSend.mock.calls.length]).toEqual([1, 1])

    await email('reply', hours(5))
    await runAt(24)

    expect([mockSend.mock.calls.length, gmailSend.mock.calls.length]).toEqual([1, 1])
  })

  it('reminds nobody about a question asked before the release', async () => {
    await seedMaybe({ maybeEmailSentAt: hours(-25) })

    expect(await runAt(3)).toMatchObject({ sent: 0, failed: 0 })
  })

  it('reminds about every Maybe that asks the patient something, except Suicide', async () => {
    for (const { value } of MAYBE_REASONS) await seedMaybe({ id: value, maybeReason: value })

    await runAt(3)
    await runAt(3.1)

    const reminded = mockSend.mock.calls.map(
      ([sent]) => /<maybe-(.+)@/.exec(sent.headers.References)?.[1]
    )
    const silent = ['OTHER_REVIEW', 'INTERNAL_ONLY', 'SUICIDE']
    expect(reminded.sort()).toEqual(
      MAYBE_REASONS.map(({ value }) => value)
        .filter((value) => !silent.includes(value))
        .sort()
    )
  })

  it('sends one reminder after downtime and leaves a gap before the next', async () => {
    await seedMaybe()

    for (const hour of [70, 70.1, 73, 82, 82.1]) await runAt(hour)

    expect(
      mockSend.mock.calls.map(([sent]) => TEXTS.findIndex((text) => sent.html.includes(text)))
    ).toEqual([1, 2])
  })

  it('sends once when two runs overlap', async () => {
    await seedMaybe()

    await Promise.all([runAt(3), runAt(3)])

    expect(mockSend).toHaveBeenCalledTimes(1)
  })

  it('does not repeat a reminder whose send failed, and still sends the next one', async () => {
    await seedMaybe()
    mockSend.mockRejectedValueOnce(new Error('timeout'))

    const logged = vi.spyOn(logger, 'error').mockImplementation(() => {})

    expect(await runAt(3)).toMatchObject({ sent: 0, failed: 1 })
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      'Reminder 1 for order was not sent:',
      expect.any(Error)
    )
    expect(await runAt(4)).toMatchObject({ sent: 0, failed: 0 })
    expect(await runAt(24)).toMatchObject({ sent: 1, failed: 0 })
  })

  it('holds support case reminders while the agent is paused or Gmail sending is off', async () => {
    await seedWaitingCase()
    await runAt(3, false)
    await setAgentPause(true, { by: 'doctor@example.test', at: ASKED })
    await runAt(3)

    expect(gmailSend).not.toHaveBeenCalled()
  })
})

describe('a Maybe still unanswered after the last reminder', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mockSend.mockResolvedValue({ data: { id: 'email_1' }, error: null })
    await remindersSince(hours(-24))
  })

  async function remindedThreeTimes(overrides: Partial<Submission> = {}) {
    await seedMaybe(overrides)
    for (const hour of [3, 24, 72]) await runAt(hour)
    mockSend.mockClear()
  }

  it('goes on the refund list once, 1 day later, and tells the patient nothing', async () => {
    await remindedThreeTimes({ email: 'John@Example.com' })

    expect(await runAt(95.9)).toMatchObject({ refundsToDecide: 0 })
    const runs = await Promise.all([runAt(96), runAt(96)])
    expect(runs.map((run) => run.refundsToDecide).sort()).toEqual([0, 1])
    expect(await runAt(97)).toMatchObject({ refundsToDecide: 0 })

    const [request, ...others] = await listChangeRequests('PENDING')
    expect(others).toEqual([])
    expect(request).toMatchObject({
      kind: 'REFUND',
      submissionId: 'order',
      proposed: { reason: 'no_reply' },
    })
    expect(await findSupportCase(request.caseId)).toMatchObject({
      channel: 'EMAIL',
      status: 'WAITING_DOCTOR',
      patientEmail: 'john@example.com',
      submissionId: 'order',
    })
    expect(mockSend).not.toHaveBeenCalled()

    await decideChangeRequest('decline', request.id, { at: hours(122), decidedBy: 'jason' })
    expect(await runAt(123)).toMatchObject({ refundsToDecide: 0 })
  })

  it('stays off the list when the patient wrote after the last reminder', async () => {
    await remindedThreeTimes()
    await email('late', hours(95))

    expect(await runAt(96)).toMatchObject({ refundsToDecide: 0 })
  })

  it('uses the open email case that a later reply would land on', async () => {
    const caseId = await seedWaitingCase()
    await remindedThreeTimes()
    await runAt(120)

    expect(await listChangeRequests('PENDING')).toMatchObject([{ caseId, submissionId: 'order' }])
  })

  async function listed() {
    await remindedThreeTimes()
    await runAt(120)
    const [request] = await listChangeRequests('PENDING')
    return request
  }

  it('emails Jason’s decision in the Maybe thread, and keeps it to retry when that fails', async () => {
    const { id, caseId } = await listed()
    const at = hours(121)
    await decideChangeRequest(
      'approve',
      id,
      { at, decidedBy: 'jason' },
      { subject: 'Re: Update', body: 'We refunded you.', templateId: 'decision_refund_issued' }
    )
    const draft = {
      at,
      draftedAt: at,
      from: AGENT_SENDER,
      body: 'We refunded you.',
      sentBy: 'jason',
      tag: null,
      step: null,
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await mailCaseDraft(caseId, { ...draft, draftedAt: hours(1) })).toMatchObject({
      ok: false,
    })
    expect(mockSend).not.toHaveBeenCalled()

    mockSend.mockRejectedValueOnce(new Error('timeout'))
    expect(await mailCaseDraft(caseId, draft)).toMatchObject({ ok: false })
    expect(await findSupportCase(caseId)).toMatchObject({ draftBody: 'We refunded you.' })

    expect(await mailCaseDraft(caseId, draft)).toEqual({ ok: true })
    expect(mockSend).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: 'john@example.com',
        subject: "Re: Update on your doctor's note request",
        headers: {
          'In-Reply-To': '<maybe-order@onlinedoctornote.com>',
          References: '<maybe-order@onlinedoctornote.com>',
        },
        text: 'We refunded you.',
      }),
      { idempotencyKey: `draft:${caseId}:${at.toISOString()}` }
    )
    expect(await listCaseMessages(caseId)).toMatchObject([{ body: 'We refunded you.' }])
  })

  it('emails a reply Jason writes on the case', async () => {
    const { caseId } = await listed()

    const reply = { at: hours(121), from: 'Jason', subject: 'Re: ', body: 'Are you there?' }
    expect(await mailTeamReply(caseId, { ...reply, writtenBy: 'jason' })).toEqual({ ok: true })

    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(mockSend.mock.calls[0][0].text).toContain('Are you there?')
    expect(await listCaseMessages(caseId)).toMatchObject([
      { subject: "Re: Update on your doctor's note request" },
    ])
  })
})
