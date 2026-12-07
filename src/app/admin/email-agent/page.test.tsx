import { beforeEach, describe, expect, it, vi } from 'vitest'
import EmailAgentPlaygroundPage from './page'

const { mockRequireAdminSession } = vi.hoisted(() => ({
  mockRequireAdminSession: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({ requireAdminSession: mockRequireAdminSession }))
vi.mock('@/components/admin/EmailAgentPlayground', () => ({ EmailAgentPlayground: () => null }))
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('not found')
  }),
}))

describe('EmailAgentPlaygroundPage', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    mockRequireAdminSession.mockResolvedValue({
      doctorId: 'doctor_123',
      email: 'doctor@example.test',
    })
  })

  it('is not found when EMAIL_AGENT_PLAYGROUND is off', async () => {
    await expect(EmailAgentPlaygroundPage()).rejects.toThrow('not found')
    expect(mockRequireAdminSession).toHaveBeenCalled()
  })

  it('renders when EMAIL_AGENT_PLAYGROUND is on', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND', 'true')
    await expect(EmailAgentPlaygroundPage()).resolves.toBeTruthy()
  })
})
