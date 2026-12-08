import { beforeEach, describe, expect, it, vi } from 'vitest'
import { decideChange } from './actions'

const { mockGetSession, mockDecide, mockRevalidate } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockDecide: vi.fn(),
  mockRevalidate: vi.fn(),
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

describe('decideChange', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetSession.mockResolvedValue({
      user: { id: 'doctor_123', email: 'doctor@example.test', emailVerified: true },
    })
  })

  it('records the decision as the signed-in admin', async () => {
    mockDecide.mockResolvedValue({ ok: true, value: {} })

    expect(await decideChange('req_1', 'approve')).toEqual({ ok: true })
    expect(mockDecide).toHaveBeenCalledWith('approve', 'req_1', {
      at: expect.any(Date),
      decidedBy: 'doctor@example.test',
    })
    expect(mockRevalidate).toHaveBeenCalledWith('/admin/changes')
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
