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
      ? [request('dates', {}), request('handoff', { kind: 'REVIEW' })]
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
  it('shows only pending decisions by default, with the patient’s message and honest buttons', async () => {
    const page = await render()

    expect(page.querySelector('h1')?.textContent).toBe('Customer support issues')
    expect(
      [...page.querySelectorAll('nav[aria-label="Changes tabs"] a')].map((a) => a.textContent)
    ).toEqual(['To decide (1)', 'Activity'])
    expect(page.textContent).toContain('summary dates')
    expect(page.textContent).toContain('Please fix my dates.')
    expect(page.textContent).not.toContain('We passed it to the doctor.')
    expect([...page.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Change dates and send new note',
      'Deny and email patient',
      'Ask patient for more info',
    ])
    expect(page.textContent).not.toContain('summary refund')
    expect(page.textContent).not.toContain('summary handoff')
    expect(page.textContent).not.toContain('summary done')
  })

  it('lists decided and waiting requests on Activity, without hand-offs or buttons', async () => {
    const page = await render('activity')

    expect(page.textContent).not.toContain('summary handoff')
    expect(page.textContent).toContain('summary done')
    expect(page.textContent).toContain("Waiting on the patient's answer (1)")
    expect(page.textContent).toContain('summary refund')
    expect(page.textContent).not.toContain('summary dates')
    expect(page.querySelectorAll('button')).toHaveLength(0)
    expect(db.findSupportCase).not.toHaveBeenCalled()
  })

  it('names the amount on the refund button and shows the order', async () => {
    db.listChangeRequests.mockImplementation(async (status: string) =>
      status === 'PENDING'
        ? [request('refund', { kind: 'REFUND', submissionId: 'abcd1234-0000' })]
        : []
    )
    db.findSubmissionById.mockResolvedValue({
      id: 'abcd1234-0000',
      patientFirstName: 'Pat',
      patientLastName: 'Example',
      status: 'APPROVED',
      firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
      paymentAmount: 2495,
      stripeRefundId: null,
    })

    const page = await render()

    expect(page.textContent).toContain('Pat Example · #ABCD1234 · APPROVED')
    expect([...page.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Refund $24.95 and email patient',
      'Deny and email patient',
      'Ask patient for more info',
    ])
  })
})
