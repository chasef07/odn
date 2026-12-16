import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InboxCase } from '@/db/support-inbox'

const db = vi.hoisted(() => ({
  listActiveCases: vi.fn(),
  listClosedCases: vi.fn(),
  countClosedCases: vi.fn(),
  closedMetrics: vi.fn(),
  tagVolume: vi.fn(),
  listKnowledgeGaps: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/admin/cases/actions', () => ({ resolveGap: vi.fn() }))
vi.mock('@/db/support-inbox', () => db)
vi.mock('@/db/knowledge-gaps', () => ({ listKnowledgeGaps: db.listKnowledgeGaps }))

const { default: InboxPage } = await import('./page')

const at = new Date('2026-12-01T15:00:00.000Z')

function found(id: string, change: Partial<InboxCase> = {}): InboxCase {
  return {
    id,
    channel: 'EMAIL',
    status: 'OPEN',
    patientEmail: `${id}@example.com`,
    submissionId: null,
    draftSubject: null,
    draftBody: null,
    draftedAt: null,
    closedAt: null,
    createdAt: at,
    updatedAt: at,
    lastFrom: 'pat@example.com',
    lastDirection: 'INBOUND',
    lastBody: `latest from ${id}`,
    lastSentAt: at,
    lastOutcome: null,
    undecided: 0,
    oldestUndecidedAt: null,
    ...change,
  }
}

async function render(params: Record<string, string> = {}) {
  const container = document.createElement('div')
  container.innerHTML = renderToString(await InboxPage({ searchParams: Promise.resolve(params) }))
  return container
}

beforeEach(() => {
  vi.clearAllMocks()
  db.listActiveCases.mockResolvedValue([
    found('doctor', {
      status: 'WAITING_DOCTOR',
      undecided: 1,
      lastOutcome: { workflow: { tag: 'date_change' }, queue: { kind: 'DATES' }, actions: [] },
    }),
    found('urgent', {
      status: 'WAITING_DOCTOR',
      lastOutcome: { toJason: { reason: 'emergency' }, actions: [] },
    }),
    found('drafted', { status: 'WAITING_PATIENT', draftedAt: at }),
    found('patient', { status: 'WAITING_PATIENT' }),
    found('open'),
  ])
  db.listClosedCases.mockResolvedValue([found('closed', { status: 'CLOSED', closedAt: at })])
  db.countClosedCases.mockResolvedValue(1)
  db.closedMetrics.mockResolvedValue({ closed: 4, closedByAgent: 3, medianCloseSeconds: 5400 })
  db.tagVolume.mockResolvedValue([{ tag: 'note_status', turns: 7 }])
  db.listKnowledgeGaps.mockResolvedValue([
    { id: 'gap_1', caseId: 'open', question: 'Can I pay by PayPal?', createdAt: at },
  ])
})

const rows = (page: HTMLElement) =>
  [...page.querySelectorAll('ul a[href^="/admin/cases/"]')].map((a) => a.getAttribute('href'))

describe('inbox page', () => {
  it('opens on Needs Jason with counts on every tab, urgent first', async () => {
    const page = await render()

    const tabs = [...page.querySelectorAll('nav[aria-label="Inbox tabs"] a')].map(
      (a) => a.textContent
    )
    expect(tabs).toEqual([
      'Needs Jason (3)',
      'Flagged (1)',
      'Waiting on patient (1)',
      'Open (1)',
      'Closed (1)',
      'Knowledge gaps (1)',
    ])
    expect(rows(page)).toEqual([
      '/admin/cases/urgent',
      '/admin/cases/doctor',
      '/admin/cases/drafted',
    ])
    expect(page.textContent).toContain('URGENT')
    expect(page.textContent).toContain('Draft to send')
    expect(page.textContent).toContain('1 open request')
    expect(page.textContent).toContain('queued DATES')
    expect(page.textContent).toContain('date_change')
    expect(page.textContent).toContain('Patient: latest from doctor')
  })

  it('shows the metrics strip for the chosen window', async () => {
    const page = await render({ window: '7d' })
    const strip = page.querySelector('section[aria-label="Inbox metrics"]')?.textContent

    expect(strip).toContain('75%')
    expect(strip).toContain('3 of 4 closed without Jason')
    expect(strip).toContain('Open cases5')
    expect(strip).toContain('Waiting on Jason3')
    expect(strip).toContain('1h 30m')
    expect(strip).toContain('note_status 7')
    expect(db.closedMetrics).toHaveBeenCalledWith(db.tagVolume.mock.calls[0][0])
  })

  it('keeps the metrics on every open case while a search narrows the list', async () => {
    const everything = await db.listActiveCases('')
    db.listActiveCases.mockImplementation(async (search: string) =>
      search === '' ? everything : everything.slice(4)
    )

    const page = await render({ q: 'open' })
    const strip = page.querySelector('section[aria-label="Inbox metrics"]')?.textContent

    expect(strip).toContain('Open cases5')
    expect(strip).toContain('Waiting on Jason3')
    expect(page.querySelector('nav[aria-label="Inbox tabs"] a')?.textContent).toBe(
      'Needs Jason (0)'
    )
  })

  it('searches every list with the query and keeps it on the tab links', async () => {
    const page = await render({ tab: 'closed', q: 'pat@' })

    expect(db.listActiveCases).toHaveBeenCalledWith('pat@')
    expect(db.listActiveCases).toHaveBeenCalledWith('')
    expect(db.listClosedCases).toHaveBeenCalledWith('pat@')
    expect(db.countClosedCases).toHaveBeenCalledWith('pat@')
    expect(rows(page)).toEqual(['/admin/cases/closed'])
    expect(page.querySelector('nav a')?.getAttribute('href')).toContain('q=pat%40')
  })

  it('lists open knowledge gaps with their case', async () => {
    const page = await render({ tab: 'gaps' })

    expect(page.textContent).toContain('Can I pay by PayPal?')
    expect(page.textContent).toContain('Mark resolved')
    expect(rows(page)).toEqual(['/admin/cases/open'])
  })
})
