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
  agentPause: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/app/admin/cases/actions', () => ({
  resolveGap: vi.fn(),
  answerGap: vi.fn(),
  setAgentPaused: vi.fn(),
}))
vi.mock('@/db/email-agent-pause', () => ({ agentPause: db.agentPause }))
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
    draftTemplateId: null,
    closedAt: null,
    createdAt: at,
    updatedAt: at,
    lastFrom: 'pat@example.com',
    lastDirection: 'INBOUND',
    lastBody: `latest from ${id}`,
    lastSentAt: at,
    lastOutcome: null,
    decisions: 0,
    oldestDecisionAt: null,
    handOffs: 0,
    reviewReason: null,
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
      decisions: 1,
      lastOutcome: { workflow: { tag: 'dates_wrong' }, queue: { kind: 'DATES' }, actions: [] },
    }),
    found('urgent', {
      status: 'WAITING_DOCTOR',
      lastOutcome: { toJason: { reason: 'emergency' }, actions: [] },
    }),
    found('suggested', {
      status: 'WAITING_PATIENT',
      draftedAt: at,
      draftTemplateId: 'ask_reference',
    }),
    found('patient', { status: 'WAITING_PATIENT' }),
    found('open'),
  ])
  db.listClosedCases.mockResolvedValue([found('closed', { status: 'CLOSED', closedAt: at })])
  db.countClosedCases.mockResolvedValue(1)
  db.closedMetrics.mockResolvedValue({ closed: 4, closedByAgent: 3, medianCloseSeconds: 5400 })
  db.tagVolume.mockResolvedValue([{ tag: 'note_status', turns: 7 }])
  db.agentPause.mockResolvedValue(null)
  db.listKnowledgeGaps.mockResolvedValue([
    { id: 'gap_1', caseId: 'open', question: 'Can I pay by PayPal?', createdAt: at },
  ])
})

const rows = (page: HTMLElement) =>
  [...page.querySelectorAll('ul a[href^="/admin/cases/"]')].map((a) => a.getAttribute('href'))

describe('inbox page', () => {
  it('shows the pause button, with who paused the agent and when on hover', async () => {
    const running = (await render()).querySelector('button[title]')
    expect(running?.textContent).toBe('Pause the agent')
    expect(running?.getAttribute('aria-label')).toBe('Pause the agent')
    db.agentPause.mockResolvedValue({ paused: true, setBy: 'doctor@example.test', setAt: at })
    const paused = (await render()).querySelector('button[title]')
    expect(paused?.textContent).toBe('Resume the agent')
    expect(paused?.getAttribute('aria-label')).toBe('Resume the agent')
    expect(paused?.getAttribute('title')).toContain('doctor@example.test')
  })

  it('opens on Flagged with counts on its five tabs, and no draft label anywhere', async () => {
    const page = await render()

    const tabs = [...page.querySelectorAll('nav[aria-label="Inbox tabs"] a')].map(
      (a) => a.textContent
    )
    expect(tabs).toEqual([
      'Flagged (2)',
      'Open (2)',
      'Waiting on patient (1)',
      'Closed (1)',
      'Knowledge gaps (1)',
    ])
    expect(rows(page)).toEqual(['/admin/cases/urgent', '/admin/cases/suggested'])
    expect(page.textContent).toContain('URGENT')
    expect(page.textContent).toContain('Emergency')
    expect(page.querySelector('ul')?.textContent).not.toContain('emergency')
    expect(page.textContent).toContain(
      'Not answered. Agent suggests: asked for the reference number'
    )
    expect(page.textContent).not.toMatch(/draft/i)
    expect([...page.querySelectorAll('h1 + div a')].map((a) => a.getAttribute('href'))).toEqual([
      '/admin/changes',
      '/admin/inbox/knowledge',
    ])
  })

  it('lists open cases and cases waiting on the patient on their own tabs', async () => {
    expect(rows(await render({ tab: 'open' }))).toEqual([
      '/admin/cases/doctor',
      '/admin/cases/open',
    ])
    expect(rows(await render({ tab: 'patient' }))).toEqual(['/admin/cases/patient'])
  })

  it('shows the metrics strip for the chosen window', async () => {
    const page = await render({ window: '7d' })
    const strip = page.querySelector('section[aria-label="Inbox metrics"]')?.textContent

    expect(strip).toContain('Closed by the agent alone3 of 4')
    expect(strip).toContain('cases closed in the last 7 days with no decision or team reply')
    expect(strip).not.toContain('%')
    expect(strip).toContain('Open cases5')
    expect(strip).toContain('Waiting on Jason1')
    expect(strip).toContain('1h 30m')
    expect(strip).toContain('Where is my note 7')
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
    expect(strip).toContain('Waiting on Jason1')
    expect(page.querySelector('nav[aria-label="Inbox tabs"] a')?.textContent).toBe('Flagged (0)')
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

  it('lists open knowledge gaps with their case and a form to answer them', async () => {
    const page = await render({ tab: 'gaps' })

    expect(page.textContent).toContain('Can I pay by PayPal?')
    expect(page.textContent).toContain('Save to knowledge base')
    expect(page.textContent).toContain('Resolve without an answer')
    expect(rows(page)).toEqual(['/admin/cases/open'])
  })
})
