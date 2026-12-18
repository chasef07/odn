import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  answerGap,
  closeSupportCase,
  discardCaseDraft,
  flagAgentReply,
  moveCase,
  saveKnowledgeEntry,
  resolveGap,
  sendCaseDraft,
  sendTeamReply,
  setAgentPaused,
  setTagAutoSend,
  suggestWording,
  type CaseMove,
} from './actions'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  revalidate: vi.fn(),
  transitionCase: vi.fn(),
  sendDraft: vi.fn(),
  discardDraft: vi.fn(),
  recordTeamReply: vi.fn(),
  resolveKnowledgeGap: vi.fn(),
  setAutoSend: vi.fn(),
  findSupportCase: vi.fn(),
  listCaseMessages: vi.fn(),
  addAgentReplyFlag: vi.fn(),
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
  sendDraft: mocks.sendDraft,
  discardDraft: mocks.discardDraft,
  recordTeamReply: mocks.recordTeamReply,
  decideChangeRequest: mocks.decideChangeRequest,
  closeCase: mocks.closeCase,
}))
vi.mock('@/db/patient-panel', () => ({ loadPatientPanel: mocks.loadPatientPanel }))
vi.mock('@/db/sms-support-lifecycle', () => ({ takeOver: mocks.takeOverSms }))
vi.mock('@/db/email-agent-pause', () => ({ setAgentPause: mocks.setAgentPause }))
vi.mock('@/db/knowledge-gaps', () => ({ resolveKnowledgeGap: mocks.resolveKnowledgeGap }))
vi.mock('@/db/email-agent-auto-send', () => ({ setAutoSend: mocks.setAutoSend }))
vi.mock('@/db/support-cases', () => ({
  findSupportCase: mocks.findSupportCase,
  listCaseMessages: mocks.listCaseMessages,
  listCaseChangeRequests: mocks.listCaseChangeRequests,
}))
vi.mock('@/db/support-email', () => ({ findCaseThread: vi.fn(async () => null) }))
vi.mock('@/db/agent-reply-flags', () => ({ addAgentReplyFlag: mocks.addAgentReplyFlag }))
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
const DRAFTED_AT = '2026-12-01T15:05:00.000Z'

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
    mocks.findSupportCase.mockResolvedValue({ id: 'case_1', patientEmail: 'pat@example.com' })
    mocks.loadPatientPanel.mockResolvedValue(panel)
    mocks.closeCase.mockResolvedValue({ ok: true, value: {} })
    mocks.takeOverSms.mockResolvedValue({ ok: true, value: {} })
  })

  it('closes this case and each picked ticket of the same patient', async () => {
    expect(await closeSupportCase('case_1', { cases: ['case_2'], smsTickets: ['sms_1'] })).toEqual({
      ok: true,
    })
    expect(mocks.loadPatientPanel).toHaveBeenCalledWith('pat@example.com')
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

describe('drafts', () => {
  beforeEach(() => {
    mocks.findSupportCase.mockResolvedValue({ id: 'case_1', draftTemplateId: 'note_resent' })
    mocks.listCaseChangeRequests.mockResolvedValue([])
  })

  it('sends the draft as the agent, crediting the signed-in admin with any edit', async () => {
    mocks.sendDraft.mockResolvedValue({ ok: true, value: {} })

    expect(await sendCaseDraft('case_1', DRAFTED_AT, '  Edited text ')).toEqual({ ok: true })
    expect(mocks.sendDraft).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      draftedAt: new Date(DRAFTED_AT),
      from: 'OnlineDoctorNote Support',
      body: 'Edited text',
      sentBy: ADMIN,
      tag: 'note_status',
      step: 'close',
    })
  })

  it('keeps the case open while a decision is still pending', async () => {
    mocks.sendDraft.mockResolvedValue({ ok: true, value: {} })
    mocks.listCaseChangeRequests.mockResolvedValue([{ status: 'PENDING' }])
    await sendCaseDraft('case_1', DRAFTED_AT, 'Hi')
    expect(mocks.sendDraft.mock.calls[0][1].step).toBeNull()
    mocks.findSupportCase.mockResolvedValue(null)
    expect(await sendCaseDraft('case_1', DRAFTED_AT, 'Hi')).toEqual({
      ok: false,
      error: 'Not updated: the row was not found',
    })
  })

  it('refuses an empty reply, an unknown draft time and a stale draft', async () => {
    expect(await sendCaseDraft('case_1', DRAFTED_AT, ' ')).toEqual({
      ok: false,
      error: 'Write a message first',
    })
    expect(await sendCaseDraft('case_1', 'yesterday', 'Hi')).toEqual({
      ok: false,
      error: 'Unknown draft',
    })
    mocks.sendDraft.mockResolvedValue({ ok: false, refusal: { reason: 'stale' } })
    expect(await sendCaseDraft('case_1', DRAFTED_AT, 'Hi')).toEqual({
      ok: false,
      error: 'Not updated: the row changed while the write ran',
    })
  })

  it('discards only the draft that was shown', async () => {
    mocks.discardDraft.mockResolvedValue({ ok: true, value: {} })

    expect(await discardCaseDraft('case_1', DRAFTED_AT)).toEqual({ ok: true })
    expect(mocks.discardDraft).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      draftedAt: new Date(DRAFTED_AT),
      by: ADMIN,
    })
    expect(await discardCaseDraft('case_1', 'x')).toEqual({ ok: false, error: 'Unknown draft' })
  })
})

describe('sendTeamReply', () => {
  it('records the reply from the team, written by the signed-in admin', async () => {
    mocks.recordTeamReply.mockResolvedValue({ ok: true, value: {} })

    expect(await sendTeamReply('case_1', 'Re: note', 'Done.')).toEqual({ ok: true })
    expect(mocks.recordTeamReply).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      from: 'Jason (OnlineDoctorNote)',
      subject: 'Re: note',
      body: 'Done.',
      writtenBy: ADMIN,
    })
    expect(await sendTeamReply('case_1', ' ', 'Done.')).toEqual({
      ok: false,
      error: 'Subject is required',
    })
  })
})

describe('resolveGap and setTagAutoSend', () => {
  it('resolves a gap as the signed-in admin and reports one already resolved', async () => {
    mocks.resolveKnowledgeGap.mockResolvedValueOnce({ id: 'gap_1' }).mockResolvedValueOnce(null)

    expect(await resolveGap('gap_1')).toEqual({ ok: true })
    expect(mocks.resolveKnowledgeGap).toHaveBeenCalledWith('gap_1', {
      by: ADMIN,
      at: expect.any(Date),
    })
    expect(await resolveGap('gap_1')).toMatchObject({ ok: false })
  })

  it('switches a known tag and refuses an unknown one', async () => {
    expect(await setTagAutoSend('note_status', true)).toEqual({ ok: true })
    expect(mocks.setAutoSend).toHaveBeenCalledWith('note_status', true, {
      by: ADMIN,
      at: expect.any(Date),
    })
    expect(await setTagAutoSend('made_up', true)).toEqual({ ok: false, error: 'Unknown tag' })
  })
})

describe('flagAgentReply', () => {
  const agentReply = {
    ...resolvedTurn,
    id: 'reply',
    direction: 'OUTBOUND',
    from: 'OnlineDoctorNote Support',
    body: 'We have resent your note.',
    outcome: null,
  }

  it('stores the flag with the reply read from the case, not from the browser', async () => {
    mocks.findSupportCase.mockResolvedValue({
      id: 'case_1',
      draftBody: null,
      draftTemplateId: null,
    })
    mocks.listCaseMessages.mockResolvedValue([resolvedTurn, agentReply])

    expect(await flagAgentReply('case_1', 'reply', 'WRONG_TONE', ' Too stiff ')).toEqual({
      ok: true,
    })
    expect(mocks.addAgentReplyFlag).toHaveBeenCalledWith({
      caseId: 'case_1',
      messageId: 'reply',
      replyBody: 'We have resent your note.',
      tag: 'note_status',
      templateId: 'note_resent',
      reason: 'WRONG_TONE',
      note: 'Too stiff',
      suggestedBody: null,
      flaggedBy: ADMIN,
      at: expect.any(Date),
    })
  })

  it('refuses an unknown reason, Other without a note, and a reply that is not the agent’s', async () => {
    mocks.findSupportCase.mockResolvedValue({
      id: 'case_1',
      draftBody: null,
      draftTemplateId: null,
    })
    mocks.listCaseMessages.mockResolvedValue([resolvedTurn])

    expect(await flagAgentReply('case_1', 'reply', 'BAD', '')).toEqual({
      ok: false,
      error: 'Pick a reason',
    })
    expect(await flagAgentReply('case_1', 'reply', 'OTHER', ' ')).toEqual({
      ok: false,
      error: 'Say what was wrong',
    })
    expect(await flagAgentReply('case_1', 'in', 'WRONG_INFO', '')).toEqual({
      ok: false,
      error: 'Not flagged: that agent reply was not found',
    })
    mocks.findSupportCase.mockResolvedValue(null)
    expect(await flagAgentReply('case_1', null, 'WRONG_INFO', '')).toEqual({
      ok: false,
      error: 'Not flagged: the case was not found',
    })
    expect(mocks.addAgentReplyFlag).not.toHaveBeenCalled()
  })
})

describe('suggestWording', () => {
  const agentReply = {
    ...resolvedTurn,
    id: 'reply',
    direction: 'OUTBOUND',
    from: 'OnlineDoctorNote Support',
    body: 'We have resent your note.',
    outcome: null,
  }

  beforeEach(() => {
    mocks.findSupportCase.mockResolvedValue({
      id: 'case_1',
      draftBody: null,
      draftTemplateId: null,
    })
    mocks.listCaseMessages.mockResolvedValue([resolvedTurn, agentReply])
  })

  it('stores the suggested wording beside the reply read from the case', async () => {
    expect(
      await suggestWording('case_1', 'reply', ' We sent your note again. ', ' warmer ')
    ).toEqual({ ok: true })
    expect(mocks.addAgentReplyFlag).toHaveBeenCalledWith({
      caseId: 'case_1',
      messageId: 'reply',
      replyBody: 'We have resent your note.',
      tag: 'note_status',
      templateId: 'note_resent',
      reason: 'WORDING',
      note: 'warmer',
      suggestedBody: 'We sent your note again.',
      flaggedBy: ADMIN,
      at: expect.any(Date),
    })
  })

  it('refuses empty or unchanged wording, an unknown reply and a missing case', async () => {
    expect(await suggestWording('case_1', 'reply', ' ', '')).toEqual({
      ok: false,
      error: 'Write the wording you suggest',
    })
    expect(await suggestWording('case_1', 'reply', 'We have resent your note.', '')).toEqual({
      ok: false,
      error: 'Not saved: the wording is unchanged',
    })
    expect(await suggestWording('case_1', 'in', 'New', '')).toEqual({
      ok: false,
      error: 'Not saved: that agent reply was not found',
    })
    mocks.findSupportCase.mockResolvedValue(null)
    expect(await suggestWording('case_1', 'reply', 'New', '')).toEqual({
      ok: false,
      error: 'Not saved: the case was not found',
    })
    expect(mocks.addAgentReplyFlag).not.toHaveBeenCalled()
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
