import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequest } from '@/db/types'

const db = vi.hoisted(() => ({
  listChangeRequests: vi.fn(),
  listCaseMessages: vi.fn(),
  findSubmissionById: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/app/admin/changes/actions', () => ({ resolveIssue: vi.fn() }))
vi.mock('@/db/support-cases', () => ({
  listChangeRequests: db.listChangeRequests,
  listCaseMessages: db.listCaseMessages,
}))
vi.mock('@/db/submissions', () => ({ findSubmissionById: db.findSubmissionById }))

const { default: ReviewSupportIssuePage } = await import('./page')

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

async function render(id?: string) {
  const container = document.createElement('div')
  container.innerHTML = renderToString(
    await ReviewSupportIssuePage({ searchParams: Promise.resolve(id ? { id } : {}) })
  )
  return container
}

const ORDER = {
  id: 'abcd1234-0000',
  patientFirstName: 'Pat',
  patientLastName: 'Example',
  status: 'APPROVED',
  firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
  lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
  paymentAmount: 2495,
  stripeRefundId: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  db.listChangeRequests.mockResolvedValue([
    request('dates', {}),
    request('handoff', { kind: 'REVIEW' }),
    request('refund', {
      kind: 'REFUND',
      submissionId: ORDER.id,
      proposed: { reason: 'no_longer_needed' },
      summary: 'Refund request: no_longer_needed',
    }),
  ])
  db.findSubmissionById.mockResolvedValue(ORDER)
  db.listCaseMessages.mockResolvedValue([
    { direction: 'INBOUND', body: 'Please fix my dates.' },
    { direction: 'OUTBOUND', body: 'We passed it to the doctor.' },
  ])
})

describe('reviewing customer support issues one at a time', () => {
  it('opens the first issue with the patient’s message and what each button does', async () => {
    const page = await render()

    expect(page.querySelector('h1')?.textContent).toBe('Customer support issue 1 of 2')
    expect(page.textContent).toContain('Please fix my dates.')
    expect(page.textContent).not.toContain('We passed it to the doctor.')
    expect([...page.querySelectorAll('li button')].map((b) => b.textContent)).toEqual([
      'Change dates and send new note',
      'Deny and email patient',
      'Ask patient for more info',
    ])
    expect(page.textContent).toContain('Issues a new note with the requested dates')
    expect(page.textContent).toContain('Their answer comes back to this queue.')
    expect(page.querySelector('a[href="/admin/changes/review?id=refund"]')?.textContent).toBe(
      'Skip to next'
    )
  })

  it('opens the chosen refund in plain words, with the amount and the order', async () => {
    const page = await render('refund')

    expect(page.querySelector('h1')?.textContent).toBe('Customer support issue 2 of 2')
    expect(page.textContent).toContain('Refund request. Reason: no longer needs the note')
    expect(page.textContent).not.toContain('no_longer_needed')
    expect(page.textContent).not.toContain('{')
    expect(page.textContent).toContain('Pat Example · #ABCD1234 · APPROVED')
    expect([...page.querySelectorAll('li button')].map((b) => b.textContent)).toEqual([
      'Refund $24.95 and email patient',
      'Deny and email patient',
      'Ask patient for more info',
    ])
  })

  it('says when every issue is decided', async () => {
    db.listChangeRequests.mockResolvedValue([request('handoff', { kind: 'REVIEW' })])

    const page = await render()

    expect(page.querySelector('h1')?.textContent).toBe('All customer support issues are decided')
  })
})
