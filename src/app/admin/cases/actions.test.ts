import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  discardCaseDraft,
  moveCase,
  resolveGap,
  sendCaseDraft,
  sendTeamReply,
  setTagAutoSend,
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
}))
vi.mock('@/db/knowledge-gaps', () => ({ resolveKnowledgeGap: mocks.resolveKnowledgeGap }))
vi.mock('@/db/email-agent-auto-send', () => ({ setAutoSend: mocks.setAutoSend }))

const ADMIN = 'doctor@example.test'
const DRAFTED_AT = '2026-12-01T15:05:00.000Z'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getSession.mockResolvedValue({
    user: { id: 'doctor_123', email: ADMIN, emailVerified: true },
  })
})

describe('moveCase', () => {
  it.each(['takeOver', 'handBack', 'close', 'reopenClosed'] as const)(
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
    expect(await moveCase('case_1', 'close')).toEqual({
      ok: false,
      error: 'Not updated: the status is CLOSED',
    })
  })
})

describe('drafts', () => {
  it('sends the draft as the agent, crediting the signed-in admin with any edit', async () => {
    mocks.sendDraft.mockResolvedValue({ ok: true, value: {} })

    expect(await sendCaseDraft('case_1', DRAFTED_AT, '  Edited text ')).toEqual({ ok: true })
    expect(mocks.sendDraft).toHaveBeenCalledWith('case_1', {
      at: expect.any(Date),
      draftedAt: new Date(DRAFTED_AT),
      from: 'OnlineDoctorNote Support',
      body: 'Edited text',
      sentBy: ADMIN,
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
