import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequest } from '@/db/types'

const db = vi.hoisted(() => ({
  listChangeRequests: vi.fn(),
  listDecidedChangeRequests: vi.fn(),
  findSupportCase: vi.fn(),
  listCaseMessages: vi.fn(),
  loadPatientSnapshot: vi.fn(),
  findSubmissionById: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/admin/changes/actions', () => ({ resolveIssue: vi.fn() }))
vi.mock('@/db/support-cases', () => ({
  listChangeRequests: db.listChangeRequests,
  listDecidedChangeRequests: db.listDecidedChangeRequests,
  findSupportCase: db.findSupportCase,
  listCaseMessages: db.listCaseMessages,
}))
vi.mock('@/db/patient-snapshot', () => ({ loadPatientSnapshot: db.loadPatientSnapshot }))
vi.mock('@/db/submissions', () => ({ findSubmissionById: db.findSubmissionById }))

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
      ? [
          request('dates', {}),
          request('handoff', {
            kind: 'REVIEW',
            reason: 'patient already answered ask_which_submission and is still not matched',
          }),
        ]
      : [request('refund', { kind: 'REFUND', status: 'NEEDS_INFO' })]
  )
  db.listDecidedChangeRequests.mockResolvedValue([
    request('done', { status: 'APPROVED', decidedBy: 'doc', decidedAt: at }),
  ])
  db.findSupportCase.mockResolvedValue(null)
  db.findSubmissionById.mockResolvedValue(null)
  db.listCaseMessages.mockResolvedValue([
    { direction: 'INBOUND', body: 'Please fix my dates.' },
    { direction: 'OUTBOUND', body: 'We passed it to the doctor.' },
  ])
})

describe('Customer support issues', () => {
  it('lists every pending decision and hand-off, each with its reason and a Review link', async () => {
    const page = await render()

    expect(page.querySelector('h1')?.textContent).toBe('Customer support issues')
    expect(page.textContent).toContain('2 issues waiting on the doctor')
    expect(
      [...page.querySelectorAll('nav[aria-label="Customer support issues tabs"] a')].map(
        (a) => a.textContent
      )
    ).toEqual(['To decide (2)', 'Activity'])
    const rows = [...page.querySelectorAll('tbody tr')]
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('date change')
    expect(rows[0].querySelector('a')?.getAttribute('href')).toBe('/admin/changes/review?id=dates')
    expect(rows[1].textContent).toContain('Needs a look: Patient answered, but no order matched')
    expect(rows[1].querySelector('a')?.getAttribute('href')).toBe(
      '/admin/changes/review?id=handoff'
    )
    expect(page.querySelector('a[href="/admin/changes/review"]')?.textContent).toBe(
      'Review one at a time'
    )
  })

  it('lists decided and waiting requests on Activity, without hand-offs or buttons', async () => {
    db.listDecidedChangeRequests.mockResolvedValue([
      request('done', { status: 'APPROVED', decidedBy: 'doc', decidedAt: at }),
      request('handled', { kind: 'REVIEW', status: 'APPROVED', decidedBy: 'doc', decidedAt: at }),
    ])
    const page = await render('activity')

    expect(page.textContent).not.toContain('summary handoff')
    expect(page.textContent).not.toContain('summary handled')
    expect(page.textContent).toContain('summary done')
    expect(page.textContent).toContain("Waiting on the patient's answer (1)")
    expect(page.textContent).toContain('summary refund')
    expect(page.textContent).not.toContain('summary dates')
    expect([...page.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Review one at a time',
    ])
    expect(db.findSupportCase).not.toHaveBeenCalled()
  })

  it('says when nothing waits on the doctor', async () => {
    db.listChangeRequests.mockResolvedValue([])

    const page = await render()

    expect(page.textContent).toContain('Nothing to decide')
    expect(page.querySelector('a[href="/admin/changes/review"]')).toBeNull()
  })
})
