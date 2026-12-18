import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequest } from '@/db/types'

const db = vi.hoisted(() => ({
  listChangeRequests: vi.fn(),
  listDecidedChangeRequests: vi.fn(),
  findSupportCase: vi.fn(),
  loadPatientSnapshot: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/admin/changes/actions', () => ({ decideChange: vi.fn() }))
vi.mock('@/db/support-cases', () => ({
  listChangeRequests: db.listChangeRequests,
  listDecidedChangeRequests: db.listDecidedChangeRequests,
  findSupportCase: db.findSupportCase,
}))
vi.mock('@/db/patient-snapshot', () => ({ loadPatientSnapshot: db.loadPatientSnapshot }))
vi.mock('@/db/submissions', () => ({ findSubmissionById: vi.fn(async () => null) }))

const { default: ChangesForReviewPage } = await import('./page')

const at = new Date('2026-12-01T15:00:00.000Z')

function request(id: string, change: Partial<ChangeRequest>): ChangeRequest {
  return {
    id,
    caseId: `case_${id}`,
    submissionId: null,
    kind: 'DATES',
    proposed: {},
    summary: `summary ${id}`,
    reason: 'r',
    status: 'PENDING',
    decidedBy: null,
    decidedAt: null,
    createdAt: at,
    ...change,
  }
}

async function render(tab?: string) {
  const container = document.createElement('div')
  container.innerHTML = renderToString(
    await ChangesForReviewPage({ searchParams: Promise.resolve(tab ? { tab } : {}) })
  )
  return container
}

beforeEach(() => {
  vi.clearAllMocks()
  db.listChangeRequests.mockImplementation(async (status: string) =>
    status === 'PENDING'
      ? [request('dates', {}), request('handoff', { kind: 'REVIEW' })]
      : [request('refund', { kind: 'REFUND', status: 'NEEDS_INFO' })]
  )
  db.listDecidedChangeRequests.mockResolvedValue([
    request('done', { status: 'APPROVED', decidedBy: 'doc', decidedAt: at }),
  ])
  db.findSupportCase.mockResolvedValue(null)
})

describe('Changes for Review', () => {
  it('shows only pending decisions by default, the rest behind Activity', async () => {
    const page = await render()

    expect(
      [...page.querySelectorAll('nav[aria-label="Changes tabs"] a')].map((a) => a.textContent)
    ).toEqual(['Decisions (1)', 'Activity'])
    expect(page.textContent).toContain('summary dates')
    expect(page.textContent).not.toContain('summary refund')
    expect(page.textContent).not.toContain('summary handoff')
    expect(page.textContent).not.toContain('summary done')
  })

  it('lists hand-offs and decided requests on Activity, without decision buttons', async () => {
    const page = await render('activity')

    expect(page.textContent).toContain('summary handoff')
    expect(page.textContent).toContain('summary done')
    expect(page.textContent).toContain("Waiting on the patient's answer (1)")
    expect(page.textContent).toContain('summary refund')
    expect(page.textContent).not.toContain('summary dates')
    expect(page.querySelectorAll('button')).toHaveLength(0)
    expect(db.findSupportCase).not.toHaveBeenCalled()
  })
})
