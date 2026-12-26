import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createVerifiedUser } from '@/db/auth'
import {
  countSubmissions,
  findSubmissionById,
  findSubmissionIdForPaymentIntent,
} from '@/db/submissions'
import { listKnowledgeGaps } from '@/db/knowledge-gaps'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import { parseDateOnly } from '@/lib/dates'
import type { ReissuePurpose } from '@/lib/email-agent/actions/reissue-note'
import type { ReplyDetails } from '@/lib/email-agent/extract-reply'
import { NO_DETAILS, type RequestDetails } from '@/lib/email-agent/extract-request'
import { BANNED_PROMISES } from '@/lib/email-agent/banned-promises'
import { INTENT_TAGS, type IntentTag } from '@/lib/email-agent/classify'
import { CONVERSATIONS, type ConversationTurn } from '../conversations'
import {
  PLAYGROUND_PATIENTS,
  PLAYGROUND_PATIENT_KEYS,
  PLAYGROUND_PAYMENT_PREFIX,
} from '../fixtures'
import { seedPlaygroundPatients } from '../patients'
import { runConversation } from '../run-conversation'
import { RECORDED_SENDER } from '../../cases'
import { SIGN_OFFS } from '../../templates'
import type { ModelDeps } from '../turn'

const resend = vi.hoisted(() => ({ constructed: vi.fn(), send: vi.fn() }))

vi.mock('resend', () => ({
  Resend: class {
    constructor() {
      resend.constructed()
    }
    emails = { send: resend.send }
  },
}))
vi.mock('@/lib/pdf/generate-pdf', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pdf/generate-pdf')>()),
  generateDoctorNotePDF: vi.fn(async () => Buffer.from('%PDF-fake')),
  generatePDFFilename: vi.fn((id: string) => `doctors-note-${id.slice(0, 8)}.pdf`),
}))
vi.mock('@/lib/qr-code', () => ({
  generateQrCodeDataUrl: vi.fn(async () => 'data:image/png;base64,'),
}))

function verdict(tag: IntentTag, top = 0.95) {
  const rest = (1 - top) / (INTENT_TAGS.length - 1)
  const probabilities = Object.fromEntries(
    INTENT_TAGS.map((t) => [t, t === tag ? top : rest])
  ) as Record<IntentTag, number>
  return { tag, probabilities, model: 'fake-decision' }
}

function fakeModels(turn: ConversationTurn): ModelDeps {
  const { extracted = {} } = turn
  return {
    checkSafety: async () => ({ emergency: 0.01, model: 'fake-safety' }),
    classifyIntent: async () =>
      turn.classified
        ? verdict(turn.classified.tag, turn.classified.probability)
        : verdict(turn.expect.tag ?? 'other'),
    extract: async () => ({
      reference: extracted.reference ?? null,
      firstName: extracted.firstName ?? null,
      lastName: extracted.lastName ?? null,
      dateOfBirth: day(extracted.dateOfBirth),
    }),
    extractReplyDetails: async () => ({
      followUp: (extracted.followUp ?? null) as ReplyDetails['followUp'],
    }),
    emptyReply: async () => (turn.extracted?.maybeAnswerSummary ? 0.1 : 0.9),
    acknowledgesOnly: async () => 0.1,
    addsNothing: async () => turn.addsNothing ?? 0.9,
    noteUnwanted: async () => turn.noteUnwanted ?? 0.1,
    extractEmailChange: async () => ({
      correctEmail: extracted.correctEmail ?? null,
      wrongEmail: extracted.wrongEmail ?? null,
    }),
    judgeKnowledge: async () => turn.knowledge?.answered ?? 0.9,
    answerFromKnowledge: async () => ({
      answerable: turn.knowledge?.answerable ?? true,
      entryIds: turn.knowledge?.entryIds ?? ['about_odn'],
      language: turn.knowledge?.language ?? 'en',
      reply:
        turn.knowledge?.reply ?? 'Everything is done virtually, so there is no office to visit.',
    }),
    clarify: async () => ({
      question: turn.clarifyingQuestion ?? 'Could you tell us what you need help with?',
      language: turn.knowledge?.language ?? 'en',
    }),
    extractRequest: async () => {
      const text = (key: keyof RequestDetails) => extracted[key] ?? null
      const flag = (key: keyof RequestDetails) =>
        extracted[key] === undefined ? null : extracted[key] === 'true'
      return {
        ...NO_DETAILS,
        extensionReason: text('extensionReason'),
        symptomsContinue: flag('symptomsContinue'),
        dayToChange: text('dayToChange') as RequestDetails['dayToChange'],
        firstDay: day(extracted.firstDay),
        lastDay: day(extracted.lastDay),
        aboutIssueDate: flag('aboutIssueDate'),
        diagnosis: text('diagnosis'),
        diagnosisAuthorized: flag('diagnosisAuthorized'),
        authorizationQuote: text('authorizationQuote'),
        dateChange: text('dateChange') as RequestDetails['dateChange'],
        refundRequest: text('refundRequest') as RequestDetails['refundRequest'],
        refundDetails: text('refundDetails'),
        refundReason: text('refundReason') as RequestDetails['refundReason'],
        maybeAnswerSummary: text('maybeAnswerSummary'),
        employerFeedback: text('employerFeedback'),
        employerNextStep: text('employerNextStep') as RequestDetails['employerNextStep'],
        requestedChange: text('requestedChange'),
        formType: text('formType'),
      }
    },
    extractCorrection: async () => ({
      newDateOfBirth: day(extracted.newDateOfBirth),
      newPurpose: (extracted.newPurpose ?? null) as ReissuePurpose | 'other' | null,
      correctedFirstName: extracted.correctedFirstName ?? null,
      correctedLastName: extracted.correctedLastName ?? null,
      guardianFirstName: extracted.guardianFirstName ?? null,
      guardianLastName: extracted.guardianLastName ?? null,
      guardianDateOfBirth: day(extracted.guardianDateOfBirth),
    }),
  }
}

function day(value: string | undefined) {
  return value ? parseDateOnly(value) : null
}

let adminId: string

beforeEach(async () => {
  vi.clearAllMocks()
  adminId = (await createVerifiedUser({ email: 'doctor@example.com', name: 'Doc' })).id
})

describe('seedPlaygroundPatients', () => {
  it('creates one example.com playground submission per state and re-creates them', async () => {
    const first = await seedPlaygroundPatients(adminId)
    const second = await seedPlaygroundPatients(adminId)

    expect(await countSubmissions()).toBe(PLAYGROUND_PATIENT_KEYS.length + 2)
    expect(second.map((p) => p.key)).toEqual(PLAYGROUND_PATIENT_KEYS)
    for (const patient of second) {
      const fixture = PLAYGROUND_PATIENTS[patient.key]
      const row = await findSubmissionById(patient.submissionId)
      expect(row?.email).toBe(fixture.email)
      expect(row?.email).toMatch(/@example\.com$/)
      expect(row?.status).toBe(fixture.status)
      expect(row?.stripePaymentIntentId).toBe(`${PLAYGROUND_PAYMENT_PREFIX}${patient.key}`)
      expect(await findSubmissionIdForPaymentIntent(row!.stripePaymentIntentId)).toEqual({
        id: patient.submissionId,
      })
    }
    for (const old of first) expect(await findSubmissionById(old.submissionId)).toBeNull()

    const byKey = Object.fromEntries(second.map((p) => [p.key, p.submissionId]))
    expect((await findSubmissionById(byKey.maybe))?.maybeEmailSentAt).not.toBeNull()
    expect((await findSubmissionById(byKey.denied))?.denialReason).toBe('Legal')
    expect((await findSubmissionById(byKey.approved))?.approvalWithRestrictions).toBe(false)
  })
})

describe('playground conversations with fake models', () => {
  it.each(CONVERSATIONS.map((c) => [c.id, c] as const))('%s passes', async (_, conversation) => {
    const run = await runConversation(conversation, { adminId, modelsFor: fakeModels })
    expect(run.turns.flatMap((t) => t.mismatches)).toEqual([])
    expect(run.pass).toBe(true)
    for (const { result } of run.turns) {
      const text = result.ok ? result.outcome.reply?.text : undefined
      if (text) expect(Object.values(SIGN_OFFS).some((end) => text.endsWith(end))).toBe(true)
    }
  })

  it('records the resent note on the case and never calls Resend', async () => {
    const conversation = CONVERSATIONS.find((c) => c.id === 'note-status-approved-resend-twice')!
    const run = await runConversation(conversation, { adminId, modelsFor: fakeModels })

    expect(resend.constructed).not.toHaveBeenCalled()
    expect(resend.send).not.toHaveBeenCalled()
    const first = run.turns[0].result
    if (!first.ok) throw new Error(first.error)
    expect(first.emails).toEqual([
      expect.objectContaining({
        to: PLAYGROUND_PATIENTS.approved.email,
        subject: "Your Doctor's Note is Approved!",
        attachmentName: expect.stringMatching(/^doctors-note-.*\.pdf$/),
      }),
    ])

    const messages = await listCaseMessages(run.caseId!)
    const recorded = messages.filter((m) => m.from === RECORDED_SENDER)
    expect(recorded).toHaveLength(2)
    expect(recorded[0].body).toMatch(/Attachment: doctors-note-.*\.pdf$/)
    expect(messages.map((m) => m.direction)).toEqual([
      'INBOUND',
      'OUTBOUND',
      'OUTBOUND',
      'INBOUND',
      'OUTBOUND',
      'OUTBOUND',
    ])
    expect(await findSupportCase(run.caseId!)).toMatchObject({
      status: 'CLOSED',
      draftBody: null,
    })
    expect(await listCaseChangeRequests(run.caseId!)).toEqual([])
    const submissionId = (first.outcome.actions[0].result as { submissionId: string }).submissionId
    expect((await findSubmissionById(submissionId))?.approvalEmailSentAt).toBeNull()
  })

  it('loads the sender snapshot from the database and reopens the case the answer closed', async () => {
    const conversation = CONVERSATIONS.find((c) => c.id === 'team-reply-goes-to-team')!
    const run = await runConversation(conversation, { adminId, modelsFor: fakeModels })
    const [first, second] = run.turns.map((turn) => turn.result)
    if (!first.ok || !second.ok) throw new Error('turn failed')
    const snapshot = second.outcome.snapshot!
    expect(first.caseStatus).toBe('CLOSED')
    expect(snapshot.email).toBe(PLAYGROUND_PATIENTS.approved.email)
    expect(snapshot.orders.map((order) => order.status)).toEqual(['APPROVED'])
    expect(snapshot.openCases).toEqual([])
    expect(second.caseStatus).toBe('WAITING_DOCTOR')
    expect((await listCaseMessages(run.caseId!)).map((m) => m.from)).toContain(
      'Jason (OnlineDoctorNote)'
    )
  })

  it('reissues the under-18 note with the guardian and records the new note, never calling Resend', async () => {
    const conversation = CONVERSATIONS.find((c) => c.id === 'change-dob-under-18-guardian')!
    const run = await runConversation(conversation, { adminId, modelsFor: fakeModels })
    expect(run.pass).toBe(true)

    expect(resend.constructed).not.toHaveBeenCalled()
    const second = run.turns[1].result
    if (!second.ok) throw new Error(second.error)
    expect(second.emails.map((e) => e.to)).toEqual([PLAYGROUND_PATIENTS.under18.email])
    const action = second.outcome.actions[0]
    expect(action).toMatchObject({ name: 'reissueNote', executed: true })
    const submissionId = (action.result as { submissionId: string }).submissionId
    const reissued = await findSubmissionById(submissionId)
    expect(reissued?.recipient).toBe('someone_else')
    expect(reissued?.guardianFirstName).toBe('Fakemom')
    expect(reissued?.approvalEmailSentAt).toBeNull()
    const recorded = (await listCaseMessages(run.caseId!)).filter((m) => m.from === RECORDED_SENDER)
    expect(recorded).toHaveLength(1)
  })

  it.each(CONVERSATIONS.filter((c) => c.tag === 'refund').map((c) => [c.id, c] as const))(
    'never promises a refund in any reply of %s',
    async (_id, conversation) => {
      const run = await runConversation(conversation, { adminId, modelsFor: fakeModels })
      expect(run.pass).toBe(true)
      for (const turn of run.turns) {
        if (!turn.result.ok) throw new Error(turn.result.error)
        const text = turn.result.outcome.reply?.text ?? ''
        for (const banned of BANNED_PROMISES) expect(text).not.toMatch(banned)
      }
    }
  )

  it('records the knowledge gap on the case it was asked in', async () => {
    const conversation = CONVERSATIONS.find((c) => c.id === 'general-question-knowledge-gap')!
    const run = await runConversation(conversation, { adminId, modelsFor: fakeModels })
    expect(run.pass).toBe(true)
    expect(await listKnowledgeGaps()).toEqual([
      expect.objectContaining({
        caseId: run.caseId,
        question: 'Can I pay for a note with PayPal?',
      }),
    ])
  })

  it('records no knowledge gap for a question the base answers', async () => {
    const conversation = CONVERSATIONS.find((c) => c.id === 'general-question-licensing')!
    await runConversation(conversation, { adminId, modelsFor: fakeModels })
    expect(await listKnowledgeGaps()).toEqual([])
  })

  it('answers "any update?" after a decision without a second request', async () => {
    const conversation = CONVERSATIONS.find((c) => c.id === 'extension-update-after-decision')!
    const run = await runConversation(conversation, { adminId, modelsFor: fakeModels })
    expect(run.pass).toBe(true)
    const requests = await listCaseChangeRequests(run.caseId!)
    expect(requests.map((r) => [r.kind, r.status])).toEqual([['EXTENSION', 'APPROVED']])
  })
})
