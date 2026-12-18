import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decideChange } from './actions'

const { mockGetSession, mockDecide, mockRevalidate, mockFind, mockMessages } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockDecide: vi.fn(),
  mockRevalidate: vi.fn(),
  mockFind: vi.fn(),
  mockMessages: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: mockGetSession } } }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirected')
  }),
}))
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }))
vi.mock('next/cache', () => ({ revalidatePath: mockRevalidate }))
vi.mock('@/db/support-case-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db/support-case-lifecycle')>()),
  decideChangeRequest: mockDecide,
}))
vi.mock('@/db/support-cases', () => ({
  findChangeRequest: mockFind,
  listCaseMessages: mockMessages,
}))

describe('decideChange', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetSession.mockResolvedValue({
      user: { id: 'doctor_123', email: 'doctor@example.test', emailVerified: true },
    })
    mockFind.mockResolvedValue({ id: 'req_1', caseId: 'case_1', kind: 'DATES' })
    mockMessages.mockResolvedValue([{ subject: 'My dates are wrong' }])
  })

  it('records the decision as the signed-in admin and drafts the reply to the patient', async () => {
    mockDecide.mockResolvedValue({ ok: true, value: {} })

    expect(await decideChange('req_1', 'approve')).toEqual({ ok: true, drafted: true })
    expect(mockDecide).toHaveBeenCalledWith(
      'approve',
      'req_1',
      { at: expect.any(Date), decidedBy: 'doctor@example.test' },
      {
        subject: 'Re: My dates are wrong',
        body: expect.stringContaining('The doctor is sending an updated note now.'),
        templateId: 'decision_note_updated',
      }
    )
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/changes')
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/cases/case_1')
  })

  it('drafts the doctor’s question when the decision needs more information', async () => {
    mockDecide.mockResolvedValue({ ok: true, value: {} })

    expect(await decideChange('req_1', 'needInfo', ' Which day did you return? ')).toEqual({
      ok: true,
      drafted: true,
    })
    expect(mockDecide.mock.calls[0][3]).toMatchObject({
      templateId: 'decision_needs_info',
      body: expect.stringContaining('Which day did you return?'),
    })
    expect(await decideChange('req_1', 'needInfo', ' ')).toEqual({
      ok: false,
      error: 'Write what the doctor needs to know',
    })
    expect(mockDecide).toHaveBeenCalledTimes(1)
  })

  it('records a decision with no reply to draft', async () => {
    mockDecide.mockResolvedValue({ ok: true, value: {} })
    mockFind.mockResolvedValue({ id: 'req_1', caseId: 'case_1', kind: 'REVIEW' })

    expect(await decideChange('req_1', 'approve')).toEqual({ ok: true, drafted: false })
    expect(mockDecide.mock.calls[0][3]).toBeNull()
    mockFind.mockResolvedValue(null)
    expect(await decideChange('req_1', 'approve')).toEqual({
      ok: false,
      error: 'Not updated: the row was not found',
    })
  })

  it('reports a refused decision', async () => {
    mockDecide.mockResolvedValue({ ok: false, refusal: { reason: 'status', status: 'APPROVED' } })

    expect(await decideChange('req_1', 'decline')).toEqual({
      ok: false,
      error: 'Not updated: the status is APPROVED',
    })
  })

  it('rejects an unknown decision without writing', async () => {
    expect(await decideChange('req_1', 'apply' as 'approve')).toEqual({
      ok: false,
      error: 'Unknown decision',
    })
    expect(mockDecide).not.toHaveBeenCalled()
  })

  it('redirects a visitor who is not an admin', async () => {
    mockGetSession.mockResolvedValue(null)

    await expect(decideChange('req_1', 'approve')).rejects.toThrow('redirected')
    expect(mockDecide).not.toHaveBeenCalled()
  })
})
