import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  answerGap,
  closeSupportCase,
  moveCase,
  saveKnowledgeEntry,
  resolveGap,
  sendTeamReply,
  setAgentPaused,
  type CaseMove,
} from './actions'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  revalidate: vi.fn(),
  transitionCase: vi.fn(),
  recordTeamReply: vi.fn(),
  resolveKnowledgeGap: vi.fn(),
  findSupportCase: vi.fn(),
  listCaseMessages: vi.fn(),
  answerKnowledgeGap: vi.fn(),
  updateKnowledgeEntry: vi.fn(),
  listCaseChangeRequests: vi.fn(),
  decideChangeRequest: vi.fn(),
  closeCase: vi.fn(),
  loadPatientPanel: vi.fn(),
  takeOverSms: vi.fn(),
  setAgentPause: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: mocks.getSession } } }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirected')
  }),
}))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }))
vi.mock('@/db/support-case-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db/support-case-lifecycle')>()),
  transitionCase: mocks.transitionCase,
  recordTeamReply: mocks.recordTeamReply,
  decideChangeRequest: mocks.decideChangeRequest,
  closeCase: mocks.closeCase,
}))
vi.mock('@/db/patient-panel', () => ({ loadPatientPanel: mocks.loadPatientPanel }))
vi.mock('@/db/sms-support-lifecycle', () => ({ takeOver: mocks.takeOverSms }))
vi.mock('@/db/email-agent-pause', () => ({ setAgentPause: mocks.setAgentPause }))
vi.mock('@/db/knowledge-gaps', () => ({ resolveKnowledgeGap: mocks.resolveKnowledgeGap }))
vi.mock('@/db/support-cases', () => ({
  findSupportCase: mocks.findSupportCase,
  listCaseMessages: mocks.listCaseMessages,
  listCaseChangeRequests: mocks.listCaseChangeRequests,
}))
vi.mock('@/db/support-email', () => ({ findCaseThread: vi.fn(async () => null) }))
vi.mock('@/db/knowledge-entries', () => ({
  answerKnowledgeGap: mocks.answerKnowledgeGap,
  updateKnowledgeEntry: mocks.updateKnowledgeEntry,
}))

const AT = new Date('2026-12-01T15:00:00.000Z')
const resolvedTurn = {
  id: 'in',
  caseId: 'case_1',
  direction: 'INBOUND',
  from: 'pat@example.com',
  subject: 'Note',
  body: 'Where is my note?',
  sentAt: AT,
  outcome: { workflow: { tag: 'note_status' }, reply: { templateId: 'note_resent' } },
  writtenBy: null,
  templateId: null,
  createdAt: AT,
}

const ADMIN = 'doctor@example.test'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listCaseMessages.mockResolvedValue([resolvedTurn])
  mocks.getSession.mockResolvedValue({
    user: { id: 'doctor_123', email: ADMIN, emailVerified: true },
  })
})

describe('moveCase', () => {
  it.each(['takeOver', 'handBack', 'reopenClosed'] as const)(
    'runs the %s step and refreshes the case and inbox',
    async (move) => {
      mocks.transitionCase.mockResolvedValue({ ok: true, value: {} })

      expect(await moveCase('case_1', move)).toEqual({ ok: true })
      expect(mocks.transitionCase).toHaveBeenCalledWith(move, 'case_1', { at: expect.any(Date) })
      expect(mocks.revalidate).toHaveBeenCalledWith('/admin/cases/case_1')
      expect(mocks.revalidate).toHaveBeenCalledWith('/admin/inbox')
    }
  )

  it('refuses a step the page does not offer and reports a lifecycle refusal', async () => {
    expect(await moveCase('case_1', 'awaitDoctor' as CaseMove)).toEqual({
      ok: false,
      error: 'Unknown action',
    })
    mocks.transitionCase.mockResolvedValue({
      ok: false,
      refusal: { reason: 'status', status: 'CLOSED' },
    })
    expect(await moveCase('case_1', 'close' as CaseMove)).toEqual({
      ok: false,
      error: 'Unknown action',
    })
    expect(await moveCase('case_1', 'takeOver')).toEqual({
      ok: false,
      error: 'Not updated: the status is CLOSED',
    })
  })
})

describe('closeSupportCase', () => {
  const panel = {
    openCases: [{ id: 'case_1' }, { id: 'case_2' }, { id: 'case_3' }],
    openSmsTickets: [{ id: 'sms_1' }],
  }

  beforeEach(() => {
    mocks.findSupportCase.mockResolvedValue({
      id: 'case_1',
      patientEmail: 'pat@example.com',
      submissionId: 'sub_1',
    })
    mocks.loadPatientPanel.mockResolvedValue(panel)
    mocks.closeCase.mockResolvedValue({ ok: true, value: {} })
    mocks.takeOverSms.mockResolvedValue({ ok: true, value: {} })
  })

  it('closes this case and each picked ticket of the same patient', async () => {
    expect(await closeSupportCase('case_1', { cases: ['case_2'], smsTickets: ['sms_1'] })).toEqual({
      ok: true,
    })
    expect(mocks.loadPatientPanel).toHaveBeenCalledWith('pat@example.com', 'sub_1')
    expect(mocks.closeCase.mock.calls).toEqual([
      ['case_1', { at: expect.any(Date), by: ADMIN }],
      ['case_2', { at: expect.any(Date), by: ADMIN }],
    ])
    expect(mocks.takeOverSms).toHaveBeenCalledWith('closeByAdmin', 'sms_1', {
      at: expect.any(Date),
      lastError: 'Closed from an email case',
    })
  })

  it("refuses a ticket that is not this patient's open ticket and closes nothing", async () => {
    for (const others of [
      { cases: ['case_9'], smsTickets: [] },
      { cases: ['case_1'], smsTickets: [] },
      { cases: [], smsTickets: ['sms_9'] },
    ]) {
      expect(await closeSupportCase('case_1', others)).toEqual({
        ok: false,
        error: "Not updated: a ticket is not this patient's open ticket",
      })
    }
    expect(mocks.closeCase).not.toHaveBeenCalled()
  })

  it('reports a refusal on this case, and on another ticket after closing this one', async () => {
    mocks.closeCase.mockResolvedValueOnce({
      ok: false,
      refusal: { reason: 'status', status: 'CLOSED' },
    })
    expect(await closeSupportCase('case_1')).toEqual({
      ok: false,
      error: 'Not updated: the status is CLOSED',
    })
    mocks.closeCase
      .mockResolvedValueOnce({ ok: true, value: {} })
      .mockResolvedValueOnce({ ok: false, refusal: { reason: 'status', status: 'CLOSED' } })
    mocks.takeOverSms.mockResolvedValueOnce({ ok: false, refusal: { reason: 'status' } })
    expect(await closeSupportCase('case_1', { cases: ['case_3'], smsTickets: ['sms_1'] })).toEqual({
      ok: false,
      error:
        'Case closed, but not: email case case_3: the status is CLOSED; text ticket sms_1: status',
    })
    mocks.findSupportCase.mockResolvedValue(null)
    expect(await closeSupportCase('case_1')).toEqual({
      ok: false,
      error: 'Not updated: the row was not found',
    })
  })
})

describe('setAgentPaused', () => {
  it('pauses and resumes the agent as the signed-in admin', async () => {
    expect(await setAgentPaused(true)).toEqual({ ok: true })
    expect(mocks.setAgentPause).toHaveBeenCalledWith(true, { by: ADMIN, at: expect.any(Date) })
    await setAgentPaused('yes' as never)
    expect(mocks.setAgentPause).toHaveBeenLastCalledWith(false, expect.anything())
  })
})

describe('sendTeamReply', () => {
  it('records the reply from the team, written by the signed-in admin', async () => {
    mocks.findSupportCase.mockResolvedValue({ status: 'OPEN', draftTemplateId: null })
    mocks.recordTeamReply.mockResolvedValue({ ok: true, value: {} })

    expect(await sendTeamReply('case_1', 'Re: note', 'Done.')).toEqual({ ok: true })
    expect(mocks.recordTeamReply).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      from: 'Jason (OnlineDoctorNote)',
      subject: 'Re: note',
      body: expect.stringMatching(/^Done\.\n\nThank you,\nThe OnlineDoctorNote\.com Team\n/),
      writtenBy: ADMIN,
      keepsOpen: false,
    })
    expect(await sendTeamReply('case_1', ' ', 'Done.')).toEqual({
      ok: false,
      error: 'Subject is required',
    })
  })

  it('keeps the case open from the review screen, and sends nothing over an unsent decision email', async () => {
    mocks.recordTeamReply.mockResolvedValue({ ok: true, value: {} })
    mocks.findSupportCase.mockResolvedValue({ draftTemplateId: 'decision_refund_issued' })
    expect(await sendTeamReply('case_1', 'Re: note', 'Done.', true)).toEqual({
      ok: false,
      error: expect.stringContaining('was not sent'),
    })
    expect(mocks.recordTeamReply).not.toHaveBeenCalled()

    mocks.findSupportCase.mockResolvedValue({ draftTemplateId: 'clarify' })
    expect(await sendTeamReply('case_1', 'Re: note', 'Done.', true)).toEqual({ ok: true })
    expect(mocks.recordTeamReply).toHaveBeenCalledWith(
      'case_1',
      expect.objectContaining({ keepsOpen: true })
    )
  })
})

describe('resolveGap', () => {
  it('resolves a gap as the signed-in admin and reports one already resolved', async () => {
    mocks.resolveKnowledgeGap.mockResolvedValueOnce({ id: 'gap_1' }).mockResolvedValueOnce(null)

    expect(await resolveGap('gap_1')).toEqual({ ok: true })
    expect(mocks.resolveKnowledgeGap).toHaveBeenCalledWith('gap_1', {
      by: ADMIN,
      at: expect.any(Date),
    })
    expect(await resolveGap('gap_1')).toMatchObject({ ok: false })
  })
})

describe('knowledge base', () => {
  it('turns a gap answer into an entry and clears only the case’s open hand-offs', async () => {
    mocks.answerKnowledgeGap.mockResolvedValue({ ok: true, entry: {}, caseId: 'case_1' })
    mocks.listCaseChangeRequests.mockResolvedValue([
      { id: 'review', kind: 'REVIEW', status: 'PENDING' },
      { id: 'asked', kind: 'REVIEW', status: 'NEEDS_INFO' },
      { id: 'done', kind: 'REVIEW', status: 'APPROVED' },
      { id: 'dates', kind: 'DATES', status: 'PENDING' },
    ])
    mocks.decideChangeRequest.mockResolvedValue({ ok: true, value: {} })

    expect(await answerGap('gap_1', ' PayPal? ', ' Cards only. ')).toEqual({ ok: true })
    expect(mocks.answerKnowledgeGap).toHaveBeenCalledWith('gap_1', {
      question: 'PayPal?',
      answer: 'Cards only.',
      by: ADMIN,
      at: expect.any(Date),
    })
    expect(mocks.listCaseChangeRequests).toHaveBeenCalledWith('case_1')
    expect(mocks.decideChangeRequest.mock.calls.map((call) => [call[0], call[1]])).toEqual([
      ['approve', 'review'],
      ['approve', 'asked'],
    ])
  })

  it('reports a hand-off that could not be cleared', async () => {
    mocks.answerKnowledgeGap.mockResolvedValue({ ok: true, entry: {}, caseId: 'case_1' })
    mocks.listCaseChangeRequests.mockResolvedValue([
      { id: 'review', kind: 'REVIEW', status: 'PENDING' },
    ])
    mocks.decideChangeRequest.mockResolvedValue({ ok: false, refusal: { reason: 'stale' } })

    expect(await answerGap('gap_1', 'PayPal?', 'Cards')).toMatchObject({
      ok: false,
      error: expect.stringContaining('Saved, but the hand-off is still open'),
    })
  })

  it('refuses an empty answer and a gap already resolved', async () => {
    expect(await answerGap('gap_1', 'PayPal?', ' ')).toEqual({
      ok: false,
      error: 'Write the answer',
    })
    mocks.answerKnowledgeGap.mockResolvedValue({ ok: false, reason: 'resolved' })
    expect(await answerGap('gap_1', 'PayPal?', 'Cards')).toEqual({
      ok: false,
      error: 'Not saved: the gap is already resolved',
    })
  })

  it('edits or turns off an entry and reports a missing one', async () => {
    mocks.updateKnowledgeEntry.mockResolvedValue({})
    expect(await saveKnowledgeEntry('entry_1', 'Q', 'A', false)).toEqual({ ok: true })
    expect(mocks.updateKnowledgeEntry).toHaveBeenCalledWith('entry_1', {
      question: 'Q',
      answer: 'A',
      enabled: false,
      at: expect.any(Date),
    })
    mocks.updateKnowledgeEntry.mockResolvedValue(null)
    expect(await saveKnowledgeEntry('missing', 'Q', 'A', true)).toEqual({
      ok: false,
      error: 'Not saved: the entry was not found',
    })
  })
})
