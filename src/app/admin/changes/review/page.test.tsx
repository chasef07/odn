import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AT, message, ORDER, PANEL, request } from '@/components/admin/inbox/__tests__/fixtures'

const db = vi.hoisted(() => ({
  listCaseFlags: vi.fn(async (): Promise<unknown> => []),
  listChangeRequests: vi.fn<(status: string) => Promise<unknown>>(),
  listCaseMessages: vi.fn<(caseId: string) => Promise<unknown>>(),
  findSubmissionById: vi.fn<(id: string) => Promise<unknown>>(),
  findChangeRequest: vi.fn<(id: string) => Promise<unknown>>(),
  findSupportCase: vi.fn<(id: string) => Promise<unknown>>(),
  listCaseChangeRequests: vi.fn<(caseId: string) => Promise<unknown>>(),
  loadPatientPanel: vi.fn<(email: string) => Promise<unknown>>(),
}))

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  redirect: (href: string) => {
    throw new Error(`redirect ${href}`)
  },
}))
vi.mock('@/app/admin/changes/actions', () => ({
  resolveIssue: vi.fn(),
  markCaseHandled: vi.fn(),
  updateChart: vi.fn(),
  chooseOrder: vi.fn(),
  findOrders: vi.fn(),
  retryDecisionReply: vi.fn(),
  markDecisionReplySent: vi.fn(),
}))
vi.mock('@/app/admin/cases/actions', () => ({ sendTeamReply: vi.fn() }))
vi.mock('@/db/support-cases', () => ({
  listChangeRequests: db.listChangeRequests,
  listCaseMessages: db.listCaseMessages,
  findChangeRequest: db.findChangeRequest,
  findSupportCase: db.findSupportCase,
  listCaseChangeRequests: db.listCaseChangeRequests,
}))
vi.mock('@/db/submissions', () => ({ findSubmissionById: db.findSubmissionById }))
vi.mock('@/db/agent-reply-flags', () => ({ listCaseFlags: db.listCaseFlags }))
vi.mock('@/app/admin/_actions/agent-flags', () => ({
  flagAgent: vi.fn(),
  editFlag: vi.fn(),
  removeFlag: vi.fn(),
}))
vi.mock('@/db/patient-panel', () => ({ loadPatientPanel: db.loadPatientPanel }))

const { default: ReviewSupportIssuePage } = await import('./page')

const LATER = new Date('2026-12-02T15:00:00.000Z')

async function render(params: { id?: string; after?: string; next?: string } = { id: 'dates' }) {
  const container = document.createElement('div')
  container.innerHTML = renderToString(
    await ReviewSupportIssuePage({ searchParams: Promise.resolve(params) })
  )
  return container
}

const REQUESTS = [
  request('dates', {
    submissionId: ORDER.id,
    proposed: { firstDay: '2026-12-01', lastDay: '2026-12-04' },
  }),
  request('other', { caseId: 'case_2', kind: 'REVIEW' }),
  request('refund', { submissionId: ORDER.id, kind: 'REFUND' }),
  request('old', { status: 'DECLINED', decidedBy: 'doctor@example.test', kind: 'EXTENSION' }),
  request('third', { caseId: 'case_3', kind: 'REVIEW' }),
]

let requests = REQUESTS

function caseOf(id: string) {
  return {
    id,
    patientEmail: `${id}@example.com`,
    submissionId: null,
    draftedAt: null,
    draftBody: null,
    draftTemplateId: null,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  requests = REQUESTS
  db.listChangeRequests.mockImplementation(async (status) =>
    requests.filter((found) => found.status === status)
  )
  db.listCaseChangeRequests.mockImplementation(async (caseId) =>
    requests.filter((found) => found.caseId === caseId)
  )
  db.findChangeRequest.mockImplementation(
    async (id) => requests.find((found) => found.id === id) ?? null
  )
  db.findSupportCase.mockImplementation(async (id) => caseOf(id))
  db.loadPatientPanel.mockImplementation(async (email) => ({ ...PANEL, email }))
  db.findSubmissionById.mockResolvedValue(ORDER)
  db.listCaseMessages.mockImplementation(async (caseId) => [
    message('m1', { body: `First from ${caseId}` }),
    message('m2', { direction: 'OUTBOUND', from: 'agent', body: 'We passed it to the doctor.' }),
    message('m3', { body: `Newest from ${caseId}`, sentAt: LATER }),
  ])
})

const decide = (id: string) => {
  requests = requests.map((found) =>
    found.id === id
      ? { ...found, status: 'APPROVED' as const, decidedBy: 'doctor@example.test' }
      : found
  )
}

describe('reviewing customer support cases one at a time', () => {
  it('shows the whole thread once, oldest first, beside every open request and the chart', async () => {
    const page = await render()

    expect(page.querySelector('h1')?.textContent).toBe('Case 1 of 3')
    expect(page.textContent).toContain('2 requests to decide')
    const items = [...page.querySelectorAll('[data-thread] li')].map((li) => li.textContent)
    expect(items).toHaveLength(3)
    expect(items[0]).toContain('First from case_1')
    expect(items[2]).toContain('Newest from case_1')
    expect(page.querySelector('[data-opens-here]')?.textContent).toContain('Newest from case_1')
    expect(page.innerHTML.split('Newest from case_1')).toHaveLength(2)
    expect([...page.querySelectorAll('article')].map((a) => a.getAttribute('aria-label'))).toEqual([
      'Date change request',
      'Refund request',
    ])
    expect(page.querySelectorAll('section[aria-label="Patient chart"]')).toHaveLength(1)
    expect(page.textContent).not.toContain('case_2')
    expect(page.textContent).toContain('extension: declined by doctor@example.test')
    expect(page.querySelector('a[href="/admin/changes/review?id=other"]')?.textContent).toBe(
      'Skip to next case'
    )
  })

  it('has the reply box and one Mark as handled at the top, whatever the requests are', async () => {
    for (const id of ['dates', 'other', 'third']) {
      const page = await render({ id })
      const buttons = [...page.querySelectorAll('button')].map((button) => button.textContent)
      expect(buttons.filter((label) => label === 'Mark as handled')).toHaveLength(1)
      expect(page.querySelector('section[aria-label="Decisions"]')?.textContent).not.toContain(
        'Mark as handled'
      )
      expect(page.querySelector('section[aria-label="Reply to the patient"] h2')?.textContent).toBe(
        'Reply'
      )
      expect(buttons).toContain('Send reply')
      expect(page.querySelector('textarea[aria-label="Reply"]')?.textContent).toBe('')
    }
  })

  it("opens the thread at the patient's latest email, not at our reply after it", async () => {
    db.listCaseMessages.mockResolvedValue([
      message('m1', { body: 'An earlier request.' }),
      message('m2', { body: 'Please change my visit date.' }),
      message('m3', {
        direction: 'OUTBOUND',
        from: 'agent',
        body: 'We passed it on.',
        sentAt: LATER,
      }),
    ])

    const start = (await render()).querySelectorAll('[data-opens-here]')

    expect(start).toHaveLength(1)
    expect(start[0].textContent).toContain('Please change my visit date.')
  })

  it('reviews an emergency first, and puts its case back in place once that item is decided', async () => {
    requests = [
      ...REQUESTS,
      request('late', { caseId: 'case_3', kind: 'REVIEW', reason: 'emergency' }),
    ]

    const page = await render({ id: 'late' })
    expect(page.querySelector('h1')?.textContent).toBe('Case 1 of 3')
    expect(page.querySelector('a[href="/admin/changes/review?id=dates"]')?.textContent).toBe(
      'Skip to next case'
    )
    await expect(render({})).rejects.toThrow('redirect /admin/changes/review?id=late')

    decide('late')
    expect((await render({ id: 'third' })).querySelector('h1')?.textContent).toBe('Case 3 of 3')
  })

  it('puts the order emails in the thread as dated lines', async () => {
    db.findSubmissionById.mockResolvedValue({
      ...ORDER,
      maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
      maybeApprovedDays: 3,
      maybeEmailSentAt: new Date('2026-12-02T10:00:00.000Z'),
    })

    const page = await render()

    const items = [...page.querySelectorAll('[data-thread] li')].map((li) => li.textContent)
    expect(items[2]).toContain('Maybe email sent: offered up to 3 days')
    expect(items[3]).toContain('Newest from case_1')
  })

  it("shows the emails of the patient's orders when none is linked", async () => {
    requests = [request('look', { kind: 'REVIEW' })]
    db.loadPatientPanel.mockResolvedValue({ ...PANEL, orders: [ORDER] })
    db.findSubmissionById.mockResolvedValue({ ...ORDER, denialEmailSentAt: LATER })

    const page = await render({ id: 'look' })

    expect(page.querySelector('[data-order-email]')?.textContent).toContain('Denial email sent')
    expect(page.querySelector('section[aria-label="Patient chart"]')).toBeNull()
  })

  it('keeps the way back to this case on every link to a full chart', async () => {
    db.loadPatientPanel.mockResolvedValue({ ...PANEL, orders: [ORDER] })

    const page = await render()

    const links = [...page.querySelectorAll('a[href^="/admin/search/"]')]
    expect(links.length).toBeGreaterThan(1)
    for (const link of links) {
      expect(link.getAttribute('href')).toBe(`/admin/search/${ORDER.id}?issue=dates`)
    }
  })

  it('puts the first case in the address, so a decision never swaps in another patient', async () => {
    await expect(render({})).rejects.toThrow('redirect /admin/changes/review?id=dates')
  })

  it('opens the case of any request it is given', async () => {
    const page = await render({ id: 'refund' })
    expect(page.querySelector('h1')?.textContent).toBe('Case 1 of 3')

    const second = await render({ id: 'other' })
    expect(second.querySelector('h1')?.textContent).toBe('Case 2 of 3')
    expect(second.textContent).toContain('Newest from case_2')
    expect(second.textContent).not.toContain('case_1')
  })

  it('stays on the case after a decision while something is still open', async () => {
    decide('dates')

    await expect(render({ after: 'dates', next: 'other' })).rejects.toThrow(
      'redirect /admin/changes/review?id=refund'
    )
  })

  it('goes to the next case once everything on this one is decided', async () => {
    decide('dates')
    decide('refund')

    await expect(render({ after: 'refund', next: 'third' })).rejects.toThrow(
      'redirect /admin/changes/review?id=third'
    )
    decide('third')
    await expect(render({ after: 'refund', next: 'third' })).rejects.toThrow(
      /redirect \/admin\/changes\/review$/
    )
  })

  it('says a request was already decided and shows what is still open on its case', async () => {
    decide('dates')

    const page = await render({ id: 'dates' })

    expect(page.querySelector('[role="status"]')?.textContent).toBe(
      'Already decided: summary dates: approved by doctor@example.test. This case still has something open.'
    )
    expect(page.querySelectorAll('article')).toHaveLength(1)
    expect(page.textContent).toContain('Newest from case_1')
  })

  it('never swaps in another patient when nothing is left open on the chosen case', async () => {
    decide('dates')
    decide('refund')
    db.findSupportCase.mockImplementation(async (id) => ({
      ...caseOf(id),
      draftedAt: AT,
      draftBody: 'The doctor cannot refund this request.',
      draftTemplateId: 'decision_refund_declined',
    }))

    const page = await render({ id: 'refund' })

    expect(page.querySelector('h1')?.textContent).toBe('This issue is decided')
    expect(page.textContent).toContain('approved by doctor@example.test')
    expect(page.querySelector('article')).toBeNull()
    expect(page.textContent).toContain('Newest from case_1')
    expect(page.textContent).not.toContain('case_2')
    const unsent = page.querySelector('section[aria-label="Email not sent"]')
    expect(unsent?.textContent).toContain("Email not sent: Jason's reply (refund declined)")
    expect([...(unsent?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Retry sending',
      'Mark as sent (I checked Gmail)',
    ])
    expect(page.querySelector('a[href="/admin/changes/review?id=other"]')?.textContent).toBe(
      'Next case'
    )
  })

  it('says when a request is not found, without opening another case', async () => {
    const page = await render({ id: 'gone' })

    expect(page.querySelector('h1')?.textContent).toBe('This issue was not found')
    expect(page.querySelector('article')).toBeNull()
  })

  it('says a request waits on the patient after asking for more', async () => {
    requests = [request('asked', { status: 'NEEDS_INFO' })]

    const page = await render({ id: 'asked' })

    expect(page.querySelector('h1')?.textContent).toBe('Waiting on the patient')
  })

  it('shows why the order was marked Maybe, and only while it is Maybe', async () => {
    const maybe = {
      ...ORDER,
      status: 'MAYBE',
      maybeReason: 'DATES_EXCEED_ALLOWED_RANGE',
      maybeInternalNote: 'Third note this month',
      maybeApprovedDays: 2,
    }
    db.findSubmissionById.mockResolvedValue(maybe)
    const reason = (await render()).querySelector('section[aria-label="Maybe reason"]')
    expect(reason?.textContent).toBe(
      'Marked Maybe because: Dates exceed allowed range · can approve 2 days' +
        'Internal note: Third note this month'
    )

    db.findSubmissionById.mockResolvedValue({ ...maybe, status: 'APPROVED' })
    expect((await render()).querySelector('section[aria-label="Maybe reason"]')).toBeNull()
  })

  it('says when every issue is decided', async () => {
    requests = []

    const page = await render({})

    expect(page.querySelector('h1')?.textContent).toBe('All customer support issues are decided')
  })
})
