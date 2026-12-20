import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequest } from '@/db/types'

const db = vi.hoisted(() => ({
  listChangeRequests: vi.fn(),
  listCaseMessages: vi.fn(),
  findSubmissionById: vi.fn(),
  findChangeRequest: vi.fn(),
  findSupportCase: vi.fn(),
  listCaseChangeRequests: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/app/admin/changes/actions', () => ({
  resolveIssue: vi.fn(),
  retryDecisionReply: vi.fn(),
  markDecisionReplySent: vi.fn(),
}))
vi.mock('@/db/support-cases', () => ({
  listChangeRequests: db.listChangeRequests,
  listCaseMessages: db.listCaseMessages,
  findChangeRequest: db.findChangeRequest,
  findSupportCase: db.findSupportCase,
  listCaseChangeRequests: db.listCaseChangeRequests,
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
  db.listCaseChangeRequests.mockResolvedValue([])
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

  it('never swaps in another patient when the chosen issue was just decided', async () => {
    db.findChangeRequest.mockResolvedValue(
      request('decided', { status: 'DECLINED', decidedBy: 'doctor@example.test' })
    )
    db.findSupportCase.mockResolvedValue({
      id: 'case_decided',
      draftedAt: at,
      draftBody: 'The doctor cannot refund this request.',
      draftTemplateId: 'decision_refund_declined',
    })

    const page = await render('decided')

    expect(page.querySelector('h1')?.textContent).toBe('This issue is decided')
    expect(page.textContent).toContain('summary decided: declined by doctor@example.test')
    expect(page.querySelector('li button')).toBeNull()
    expect(page.textContent).not.toContain('Please fix my dates.')
    const unsent = page.querySelector('section[aria-label="Email not sent"]')
    expect(unsent?.textContent).toContain("Email not sent: Jason's reply (refund declined)")
    expect([...(unsent?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Retry sending',
      'Mark as sent (I checked Gmail)',
    ])
    expect(page.querySelector('a[href="/admin/cases/case_decided"]')).not.toBeNull()
    expect(page.querySelector('a[href="/admin/changes/review?id=dates"]')?.textContent).toBe(
      'Next issue'
    )
  })

  it('shows what is still open on the case once this issue is decided', async () => {
    const decided = request('decided', { status: 'APPROVED' })
    db.findChangeRequest.mockResolvedValue(decided)
    db.findSupportCase.mockResolvedValue({ id: 'case_decided', draftedAt: null })
    db.listCaseChangeRequests.mockResolvedValue([
      decided,
      request('resend', { kind: 'REVIEW', summary: 'Resend the new note: its email failed' }),
      request('old', { status: 'DECLINED' }),
    ])

    const page = await render('decided')

    const open = page.querySelector('[role="alert"]')
    expect(open?.textContent).toBe('Still open on this caseResend the new note: its email failed')
    expect(open?.querySelector('a')?.getAttribute('href')).toBe('/admin/changes/review?id=resend')
    expect(db.listCaseChangeRequests).toHaveBeenCalledWith('case_decided')
  })

  it('shows no retry once the decision email went out', async () => {
    db.findChangeRequest.mockResolvedValue(request('decided', { status: 'APPROVED' }))
    db.findSupportCase.mockResolvedValue({
      id: 'case_decided',
      draftedAt: null,
      draftBody: null,
      draftTemplateId: null,
    })

    const page = await render('decided')

    expect(page.querySelector('section[aria-label="Email not sent"]')).toBeNull()
  })

  it('says when every issue is decided', async () => {
    db.listChangeRequests.mockResolvedValue([request('handoff', { kind: 'REVIEW' })])

    const page = await render()

    expect(page.querySelector('h1')?.textContent).toBe('All customer support issues are decided')
  })
})
