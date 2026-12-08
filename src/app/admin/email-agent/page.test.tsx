import { beforeEach, describe, expect, it, vi } from 'vitest'
import EmailAgentPlaygroundPage from './page'
import EmailAgentScenariosPage from './scenarios/page'
import { GET } from './note/[submissionId]/route'

const { mockRequireAdminSession, mockRenderActiveNote } = vi.hoisted(() => ({
  mockRequireAdminSession: vi.fn(),
  mockRenderActiveNote: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({ requireAdminSession: mockRequireAdminSession }))
vi.mock('@/components/admin/EmailAgentChat', () => ({ EmailAgentChat: () => null }))
vi.mock('@/components/admin/EmailAgentScenarios', () => ({ EmailAgentScenarios: () => null }))
vi.mock('@/lib/email-agent/actions/resend-note', () => ({
  renderActiveNote: mockRenderActiveNote,
}))
vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('not found')
  }),
}))

function note(email: string) {
  return {
    submission: { email },
    pdfBuffer: Buffer.from('%PDF'),
    pdfFilename: 'note.pdf',
  }
}

const params = { params: Promise.resolve({ submissionId: 'sub_1' }) }
const request = new Request('http://localhost/admin/email-agent/note/sub_1')

describe('email agent playground pages', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
    mockRequireAdminSession.mockResolvedValue({
      doctorId: 'doctor_123',
      email: 'doctor@example.test',
    })
    mockRenderActiveNote.mockResolvedValue(note('pat.example@example.com'))
  })

  it('is not found when EMAIL_AGENT_PLAYGROUND is off', async () => {
    await expect(EmailAgentPlaygroundPage()).rejects.toThrow('not found')
    await expect(EmailAgentScenariosPage()).rejects.toThrow('not found')
    await expect(GET(request, params)).rejects.toThrow('not found')
    expect(mockRequireAdminSession).toHaveBeenCalledTimes(3)
    expect(mockRenderActiveNote).not.toHaveBeenCalled()
  })

  it('renders when EMAIL_AGENT_PLAYGROUND is on', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND', 'true')
    await expect(EmailAgentPlaygroundPage()).resolves.toBeTruthy()
    await expect(EmailAgentScenariosPage()).resolves.toBeTruthy()
  })

  it('serves the note PDF of an example.com submission only', async () => {
    vi.stubEnv('EMAIL_AGENT_PLAYGROUND', 'true')
    const response = await GET(request, params)
    expect(response.headers.get('Content-Type')).toBe('application/pdf')
    expect(mockRenderActiveNote).toHaveBeenCalledWith('sub_1')

    mockRenderActiveNote.mockResolvedValue(note('real.person@gmail.com'))
    await expect(GET(request, params)).rejects.toThrow('not found')
  })
})
