import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequest, SupportCaseMessage } from '@/db/types'

const db = vi.hoisted(() => ({
  listChangeRequests: vi.fn(),
  listCaseMessages: vi.fn(),
  findSubmissionById: vi.fn(),
  findChangeRequest: vi.fn(),
  findSupportCase: vi.fn(),
  listCaseChangeRequests: vi.fn(),
  loadPatientPanel: vi.fn(),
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
vi.mock('@/db/patient-panel', () => ({ loadPatientPanel: db.loadPatientPanel }))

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

function message(id: string, change: Partial<SupportCaseMessage>): SupportCaseMessage {
  return {
    id,
    caseId: 'case_dates',
    direction: 'INBOUND',
    from: 'pat@example.com',
    subject: 'Help with my note',
    body: 'Please fix my dates.',
    sentAt: at,
    outcome: null,
    writtenBy: null,
    templateId: null,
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
  patientDateOfBirth: new Date('1990-05-15T00:00:00.000Z'),
  recipient: 'myself',
  guardianFirstName: null,
  guardianLastName: null,
  guardianDateOfBirth: null,
  email: 'pat@example.com',
  phone: '(555) 123-4567',
  state: 'FL',
  notePurpose: 'work',
  otherNotePurpose: null,
  travelInsuranceClaim: null,
  absenceReason: 'Feeling sick',
  otherAbsenceReason: null,
  appointmentType: null,
  injuryBodyPart: null,
  caregiverMedicalIssue: null,
  symptoms: ['Fever', 'Cough'],
  otherSymptomText: null,
  additionalInformation: 'Needed for HR',
  approvalDiagnosis: 'Viral URI',
  approvalWithRestrictions: false,
  status: 'APPROVED',
  firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
  lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
  paymentAmount: 2495,
  stripeRefundId: null,
  createdAt: at,
}

beforeEach(() => {
  vi.clearAllMocks()
  db.listCaseChangeRequests.mockResolvedValue([])
  db.findSupportCase.mockResolvedValue({
    id: 'case_dates',
    patientEmail: 'pat@example.com',
    submissionId: ORDER.id,
    draftedAt: null,
    draftBody: null,
    draftTemplateId: null,
  })
  db.loadPatientPanel.mockResolvedValue({
    email: 'pat@example.com',
    phones: ['(555) 123-4567'],
    orders: [
      {
        id: ORDER.id,
        status: 'APPROVED',
        createdAt: at,
        firstDayOff: ORDER.firstDayOff,
        lastDayOff: ORDER.lastDayOff,
        email: ORDER.email,
      },
    ],
    openCases: [],
    openSmsTickets: [],
    possibleMatch: { emails: [], orders: [] },
  })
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
    message('m1', { direction: 'INBOUND', body: 'Please fix my dates.' }),
    message('m2', {
      direction: 'OUTBOUND',
      from: 'agent',
      body: 'We passed it to the doctor.',
    }),
  ])
})

describe('reviewing customer support issues one at a time', () => {
  it('shows the issue, full conversation, and patient sidebar on one screen without a Case link', async () => {
    const page = await render()

    expect(page.querySelector('h1')?.textContent).toBe('Customer support issue 1 of 3')
    expect(page.textContent).toContain('Please fix my dates.')
    expect(page.textContent).toContain('We passed it to the doctor.')
    expect(page.querySelector('section[aria-label="Conversation"]')?.textContent).toContain(
      'We passed it to the doctor.'
    )
    expect(page.querySelector('section[aria-label="Patient"]')?.textContent).toContain(
      'pat@example.com'
    )
    expect(page.querySelector('a[href^="/admin/cases/"]')).toBeNull()
    expect([...page.querySelectorAll('article li button')].map((b) => b.textContent)).toEqual([
      'Approve',
      'Deny',
      'Maybe',
    ])
    expect(page.textContent).toContain('Their answer comes back to this queue.')
    expect(page.querySelector('a[href="/admin/changes/review?id=handoff"]')?.textContent).toBe(
      'Skip to next'
    )
  })

  it('shows the Patient chart inline alongside the refund decision without an Intake form label', async () => {
    const page = await render('refund')

    expect(page.querySelector('h1')?.textContent).toBe('Customer support issue 3 of 3')
    expect(page.textContent).toContain('Refund request. Reason: no longer needs the note')
    expect(page.textContent).not.toContain('no_longer_needed')
    expect(page.textContent).not.toContain('{')
    expect(page.textContent).not.toContain('Intake form')
    expect(page.querySelector('section[aria-label="Order"]')?.textContent).toBe(
      'Pat ExampleApprovedpaid $24.95'
    )
    expect(
      [...page.querySelectorAll('a[href="/admin/search/abcd1234-0000"]')].map((a) => a.textContent)
    ).toEqual(['Open full patient chart', '#ABCD1234'])
    const chart = page.querySelector('section[aria-label="Patient chart"]')
    expect(chart?.textContent).toContain('Fever, Cough')
    expect(chart?.textContent).toContain('Viral URI')
    expect(chart?.textContent).toContain('Needed for HR')
    expect([...page.querySelectorAll('article li button')].map((b) => b.textContent)).toEqual([
      'Refund $24.95',
      'Deny',
      'Maybe',
    ])
  })

  it('shows why the order was marked Maybe, and only while it is Maybe', async () => {
    const maybe = {
      ...ORDER,
      status: 'MAYBE',
      maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
      maybeInternalNote: 'Third note this month',
      maybeApprovedDays: 2,
    }
    db.listChangeRequests.mockResolvedValue([
      request('answer', { kind: 'MAYBE_REPLY', submissionId: ORDER.id }),
    ])

    db.findSubmissionById.mockResolvedValue(maybe)
    const reason = (await render()).querySelector('section[aria-label="Maybe reason"]')
    expect(reason?.textContent).toBe(
      'Marked Maybe because: Dates exceed allowed range · can approve 2 days' +
        'Internal note: Third note this month'
    )

    db.findSubmissionById.mockResolvedValue({ ...maybe, status: 'APPROVED' })
    expect((await render()).querySelector('section[aria-label="Maybe reason"]')).toBeNull()
  })

  it('never swaps in another patient when the chosen issue was just decided and keeps conversation inline without a Case link', async () => {
    db.findChangeRequest.mockResolvedValue(
      request('decided', { status: 'DECLINED', decidedBy: 'doctor@example.test' })
    )
    db.findSupportCase.mockResolvedValue({
      id: 'case_decided',
      draftedAt: at,
      draftBody: 'The doctor cannot refund this request.',
      draftTemplateId: 'decision_refund_declined',
    })
    db.listCaseMessages.mockResolvedValue([
      message('m_decided', {
        caseId: 'case_decided',
        direction: 'INBOUND',
        body: 'Decided patient message.',
      }),
    ])

    const page = await render('decided')

    expect(page.querySelector('h1')?.textContent).toBe('This issue is decided')
    expect(page.textContent).toContain('summary decided: declined by doctor@example.test')
    expect(page.querySelector('article li button')).toBeNull()
    expect(page.textContent).not.toContain('Please fix my dates.')
    expect(page.querySelector('section[aria-label="Conversation"]')?.textContent).toContain(
      'Decided patient message.'
    )
    const unsent = page.querySelector('section[aria-label="Email not sent"]')
    expect(unsent?.textContent).toContain("Email not sent: Jason's reply (refund declined)")
    expect([...(unsent?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Retry sending',
      'Mark as sent (I checked Gmail)',
    ])
    expect(page.querySelector('a[href^="/admin/cases/"]')).toBeNull()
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
    db.listChangeRequests.mockResolvedValue([])

    const page = await render()

    expect(page.querySelector('h1')?.textContent).toBe('All customer support issues are decided')
  })
})
