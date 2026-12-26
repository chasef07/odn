import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequest } from '@/db/types'
import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'

const db = vi.hoisted(() => ({
  listFlaggedCases: vi.fn(),
  listChangeRequests: vi.fn(),
  listDecidedChangeRequests: vi.fn(),
  findSupportCase: vi.fn(),
  listCaseMessages: vi.fn(),
  loadPatientSnapshot: vi.fn(),
  findSubmissionById: vi.fn(),
  listActiveCases: vi.fn(),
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
vi.mock('@/db/agent-reply-flags', () => ({ listFlaggedCases: db.listFlaggedCases }))
vi.mock('@/db/patient-snapshot', () => ({ loadPatientSnapshot: db.loadPatientSnapshot }))
vi.mock('@/db/support-inbox', () => ({ listActiveCases: db.listActiveCases }))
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
  db.listActiveCases.mockResolvedValue([])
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
    expect(page.textContent).toContain('2 cases waiting on the doctor')
    expect(
      [...page.querySelectorAll('nav[aria-label="Customer support issues tabs"] a')].map(
        (a) => a.textContent
      )
    ).toEqual(['To decide (2)', 'Activity', 'Flagged'])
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

  it('shows who wrote and the start of their message on each row, and marks a guessed order', async () => {
    db.listChangeRequests.mockImplementation(async (status: string) =>
      status === 'PENDING'
        ? [
            request('unlinked', { kind: 'REVIEW' }),
            request('guessed', {
              kind: 'REVIEW',
              submissionId: 'sub_1',
              proposed: { orderGuess: true },
            }),
            request('linked', { kind: 'REFUND', submissionId: 'sub_1' }),
          ]
        : []
    )
    db.findSupportCase.mockImplementation(async (caseId: string) => ({
      id: caseId,
      patientEmail: `${caseId}@example.com`,
    }))
    db.findSubmissionById.mockResolvedValue({
      id: 'sub_1',
      patientFirstName: 'Pat',
      patientLastName: 'Example',
    })
    db.listCaseMessages.mockResolvedValue([
      { direction: 'INBOUND', body: 'An earlier message.' },
      { direction: 'INBOUND', body: `Please   fix\nmy dates. ${'x'.repeat(200)}` },
      { direction: 'OUTBOUND', body: 'We passed it to the doctor.' },
    ])

    const rows = [...(await render()).querySelectorAll('tbody tr')]

    expect(rows[0].textContent).toContain('case_unlinked@example.com')
    expect(rows[0].textContent).toContain('No order linked')
    expect(rows[1].textContent).toContain('Pat Example (best-guess order)')
    expect(rows[2].textContent).toContain('Pat Example')
    expect(rows[2].textContent).not.toContain('best-guess')
    const preview = rows[0].querySelector('[data-preview]')?.textContent ?? ''
    expect(preview.startsWith('Please fix my dates. xxx')).toBe(true)
    expect(preview.endsWith('…')).toBe(true)
    expect(preview).toHaveLength(141)
    expect(rows[0].textContent).not.toContain('An earlier message.')
  })

  it('says how many times the patient wrote since the request was queued', async () => {
    const later = new Date('2026-12-01T16:00:00.000Z')
    db.listCaseMessages.mockResolvedValue([
      { direction: 'INBOUND', body: 'Please fix my dates.', sentAt: at },
      { direction: 'OUTBOUND', body: 'We passed it to the doctor.', sentAt: at },
      { direction: 'INBOUND', body: 'Any update?', sentAt: later },
      { direction: 'INBOUND', body: 'Ok, thank you.', sentAt: later },
    ])

    const rows = [...(await render()).querySelectorAll('tbody tr')]

    expect(rows[0].querySelector('[data-follow-ups]')?.textContent).toBe(
      'Patient wrote 2 more times since'
    )
  })

  it('puts a new message from the patient at the top of the queue', async () => {
    db.listChangeRequests.mockImplementation(async (status: string) =>
      status === 'PENDING'
        ? [
            request('dates', {}),
            request('again', { kind: 'REVIEW', reason: PATIENT_WROTE_AGAIN_REASON }),
          ]
        : []
    )

    const rows = [...(await render()).querySelectorAll('tbody tr')]

    expect(rows[0].textContent).toContain('Needs a look: New message from the patient')
    expect(rows[1].textContent).not.toContain('New message')
  })

  it('puts emergencies first, oldest first, and marks only them', async () => {
    const emergency = { kind: 'REVIEW', reason: 'emergency' } as const
    db.listChangeRequests.mockImplementation(async (status: string) =>
      status === 'PENDING'
        ? [
            request('dates', {}),
            request('refund', { caseId: 'case_both', kind: 'REFUND' }),
            request('again', { kind: 'REVIEW', reason: PATIENT_WROTE_AGAIN_REASON }),
            request('first', { ...emergency, caseId: 'case_both' }),
            request('second', emergency),
          ]
        : []
    )

    const rows = [...(await render()).querySelectorAll('tbody tr')]

    expect(rows.map((row) => row.querySelector('a')?.getAttribute('href'))).toEqual(
      ['first', 'second', 'again', 'dates'].map((id) => `/admin/changes/review?id=${id}`)
    )
    expect(rows.map((row) => row.querySelector('[data-emergency]') !== null)).toEqual([
      true,
      true,
      false,
      false,
    ])
  })

  it('gives a case with several open requests one row, waiting since the oldest', async () => {
    db.listChangeRequests.mockImplementation(async (status: string) =>
      status === 'PENDING'
        ? [
            request('refund', { caseId: 'case_1', kind: 'REFUND' }),
            request('other', { kind: 'REVIEW' }),
            request('dates', {
              caseId: 'case_1',
              createdAt: new Date('2026-11-20T15:00:00.000Z'),
            }),
          ]
        : []
    )

    const page = await render()

    expect(page.textContent).toContain('2 cases waiting on the doctor')
    const rows = [...page.querySelectorAll('tbody tr')]
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('refund')
    expect(rows[0].textContent).toContain('date change')
    expect(rows[0].textContent).toContain('Nov 20')
    expect(rows[0].querySelector('a')?.getAttribute('href')).toBe('/admin/changes/review?id=refund')
  })

  it('lists cases whose decision email was not sent', async () => {
    db.listActiveCases.mockResolvedValue([
      {
        id: 'case_unsent',
        patientEmail: 'pat@example.com',
        draftedAt: at,
        draftTemplateId: 'decision_refund_issued',
      },
      {
        id: 'case_draft',
        patientEmail: 'sam@example.com',
        draftedAt: at,
        draftTemplateId: 'general',
      },
    ])

    const unsent = (await render()).querySelector('section[aria-label="Emails not sent"]')

    expect([...(unsent?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toEqual([
      '/admin/cases/case_unsent',
    ])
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

  it('lists what the team flagged, with who said it and a link to the case', async () => {
    db.listFlaggedCases.mockResolvedValue([
      {
        id: 'f1',
        caseId: 'case_9',
        messageId: 'm1',
        replyBody: 'Your request is noted.',
        tag: null,
        templateId: null,
        reason: 'WORDING',
        note: '',
        suggestedBody: 'We fixed your dates.',
        flaggedBy: 'ava@example.test',
        createdAt: at,
        patientEmail: 'pat@example.com',
      },
    ])

    const row = (await render('flagged')).querySelector('[data-flag]')

    expect(row?.textContent).toContain('pat@example.com')
    expect(row?.textContent).toContain('ava@example.test')
    expect(row?.textContent).toContain('Your request is noted.')
    expect(row?.textContent).toContain('We fixed your dates.')
    expect(row?.querySelector('a')?.getAttribute('href')).toBe('/admin/cases/case_9')
  })
})
