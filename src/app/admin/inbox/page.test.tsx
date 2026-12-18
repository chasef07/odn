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
  listAgentReplyFlags: vi.fn(),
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
vi.mock('@/db/agent-reply-flags', () => ({ listAgentReplyFlags: db.listAgentReplyFlags }))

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
    found('drafted', {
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
  db.listAgentReplyFlags.mockResolvedValue([
    {
      id: 'flag_1',
      caseId: 'open',
      messageId: 'm1',
      replyBody: 'We have resent your note.',
      tag: 'note_status',
      templateId: 'note_resent',
      reason: 'WRONG_TONE',
      note: 'Too stiff for a worried patient',
      suggestedBody: null,
      flaggedBy: 'doctor@example.test',
      createdAt: at,
    },
    {
      id: 'flag_2',
      caseId: 'open',
      messageId: 'm2',
      replyBody: 'We have resent your note.',
      tag: 'note_status',
      templateId: 'note_resent',
      reason: 'WORDING',
      note: '',
      suggestedBody: 'We just sent your note again.',
      flaggedBy: 'doctor@example.test',
      createdAt: at,
    },
  ])
  db.agentPause.mockResolvedValue(null)
  db.listKnowledgeGaps.mockResolvedValue([
    { id: 'gap_1', caseId: 'open', question: 'Can I pay by PayPal?', createdAt: at },
  ])
})

const rows = (page: HTMLElement) =>
  [...page.querySelectorAll('ul a[href^="/admin/cases/"]')].map((a) => a.getAttribute('href'))

describe('inbox page', () => {
  it('shows the pause switch with who paused the agent and when', async () => {
    expect((await render()).textContent).toContain('The agent is running.')
    db.agentPause.mockResolvedValue({ paused: true, setBy: 'doctor@example.test', setAt: at })
    const page = await render()
    const pause = page.querySelector('section[aria-label="Agent pause"]')?.textContent
    expect(pause).toContain('The agent is paused.')
    expect(pause).toContain('doctor@example.test')
    expect(pause).toContain('Resume the agent')
  })

  it('opens on Decisions with counts on every tab, and splits what needs Jason', async () => {
    const page = await render()

    const tabs = [...page.querySelectorAll('nav[aria-label="Inbox tabs"] a')].map(
      (a) => a.textContent
    )
    expect(tabs).toEqual([
      'Decisions (1)',
      'Drafts to send (1)',
      'Flagged (1)',
      'Waiting on patient (1)',
      'Open (1)',
      'Closed (1)',
      'Knowledge gaps (1)',
      'Agent feedback (2)',
    ])
    expect(rows(page)).toEqual(['/admin/cases/doctor'])
    expect(page.textContent).toContain('Waiting on your decision: date change')
    expect(page.textContent).not.toContain('queued DATES')
    expect(page.textContent).not.toContain('dates_wrong')
    expect(page.textContent).toContain('Patient: latest from doctor')
  })

  it('shows drafts and flagged hand-offs on their own tabs, with a human reason', async () => {
    const drafts = await render({ tab: 'drafts' })
    expect(rows(drafts)).toEqual(['/admin/cases/drafted'])
    expect(drafts.textContent).toContain('Draft ready: asked for the reference number')
    const flagged = await render({ tab: 'flagged' })
    expect(rows(flagged)).toEqual(['/admin/cases/urgent'])
    expect(flagged.textContent).toContain('URGENT')
    expect(flagged.textContent).toContain('Emergency')
    expect(flagged.querySelector('ul')?.textContent).not.toContain('emergency')
  })

  it('lists flagged agent replies with the reply, tag and Jason’s note', async () => {
    const page = await render({ tab: 'feedback' })

    expect(page.textContent).toContain('Wrong tone')
    expect(page.textContent).toContain('Too stiff for a worried patient')
    expect(page.textContent).toContain('We have resent your note.')
    expect(page.textContent).toContain('note resent')
    expect(page.textContent).not.toContain('note_resent')
    expect(page.textContent).toContain('Suggested wording')
    expect(page.textContent).toContain('We just sent your note again.')
    expect(rows(page)).toEqual(['/admin/cases/open', '/admin/cases/open'])
  })

  it('shows the metrics strip for the chosen window', async () => {
    const page = await render({ window: '7d' })
    const strip = page.querySelector('section[aria-label="Inbox metrics"]')?.textContent

    expect(strip).toContain('75%')
    expect(strip).toContain('3 of 4 closed without Jason')
    expect(strip).toContain('Open cases5')
    expect(strip).toContain('Waiting on Jason3')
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
    expect(strip).toContain('Waiting on Jason3')
    expect(page.querySelector('nav[aria-label="Inbox tabs"] a')?.textContent).toBe('Decisions (0)')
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
