import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangeRequest, SupportCase, SupportCaseMessage } from '@/db/types'

const db = vi.hoisted(() => ({
  findSupportCase: vi.fn(),
  listCaseMessages: vi.fn(),
  listCaseChangeRequests: vi.fn(),
  listKnowledgeGaps: vi.fn(),
  loadPatientPanel: vi.fn(),
  findSubmissionById: vi.fn(),
  listReplacedDrafts: vi.fn(),
  agentPause: vi.fn(),
  listLinkedCloses: vi.fn(),
}))

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: vi.fn(() => {
    throw new Error('not found')
  }),
}))
vi.mock('@/app/admin/cases/actions', () => ({
  moveCase: vi.fn(),
  resolveGap: vi.fn(),
  sendTeamReply: vi.fn(),
  closeSupportCase: vi.fn(),
  answerGap: vi.fn(),
}))
vi.mock('@/app/admin/changes/actions', () => ({
  resolveIssue: vi.fn(),
  retryDecisionReply: vi.fn(),
  markDecisionReplySent: vi.fn(),
}))
vi.mock('@/db/support-cases', () => db)
vi.mock('@/db/knowledge-gaps', () => ({ listKnowledgeGaps: db.listKnowledgeGaps }))
vi.mock('@/db/patient-panel', () => ({ loadPatientPanel: db.loadPatientPanel }))
vi.mock('@/db/email-agent-pause', () => ({ agentPause: db.agentPause }))
vi.mock('@/db/close-links', () => ({ listLinkedCloses: db.listLinkedCloses }))
vi.mock('@/db/submissions', () => ({ findSubmissionById: db.findSubmissionById }))

const { default: SupportCasePage } = await import('./page')

const at = new Date('2026-12-01T15:00:00.000Z')
const SUBMISSION = 'abcd1234-0000-4000-8000-000000000000'

const CASE: SupportCase = {
  id: 'case_1',
  channel: 'PLAYGROUND',
  status: 'WAITING_DOCTOR',
  patientEmail: 'pat@example.com',
  submissionId: null,
  draftSubject: null,
  draftBody: null,
  draftedAt: null,
  draftTemplateId: null,
  closedAt: null,
  createdAt: at,
  updatedAt: at,
}

const OUTCOME = {
  safety: { emergency: 0.01, model: 'm' },
  intent: { tag: 'dates_wrong', probabilities: { dates_wrong: 0.93, extension: 0.05 }, model: 'm' },
  gate: { pass: true, tag: 'dates_wrong' },
  workflow: { tag: 'dates_wrong', by: 'model' },
  extracted: { firstDay: '2026-11-30' },
  actions: [{ name: 'lookup', input: { email: 'pat' }, executed: true, result: { found: 1 } }],
  reply: { templateId: 'queued_dates', text: 'We passed it to the doctor.' },
  toJason: null,
  queue: { kind: 'DATES' },
  knowledgeGap: null,
  snapshot: null,
  patientCase: { status: 'WAITING_DOCTOR' },
}

function message(change: Partial<SupportCaseMessage>): SupportCaseMessage {
  return {
    id: 'm1',
    caseId: CASE.id,
    direction: 'INBOUND',
    from: 'pat@example.com',
    subject: 'Wrong dates on my note',
    body: 'My note should start Nov 30.',
    sentAt: at,
    outcome: null,
    writtenBy: null,
    templateId: null,
    createdAt: at,
    ...change,
  }
}

const REISSUE: ChangeRequest = {
  id: 'req_1',
  caseId: CASE.id,
  submissionId: SUBMISSION,
  kind: 'DATES',
  proposed: { firstDay: '2026-11-30', lastDay: '2026-12-02' },
  summary: 'Change the dates to 2026-11-30 through 2026-12-02',
  reason: 'patient says the start date is wrong',
  status: 'PENDING',
  decidedBy: null,
  decidedAt: null,
  createdAt: at,
}

async function render(found: SupportCase = CASE) {
  db.findSupportCase.mockResolvedValue(found)
  const container = document.createElement('div')
  container.innerHTML = renderToString(
    await SupportCasePage({ params: Promise.resolve({ id: found.id }) })
  )
  return container
}

beforeEach(() => {
  vi.clearAllMocks()
  db.listLinkedCloses.mockResolvedValue([])
  db.listCaseMessages.mockResolvedValue([
    message({}),
    message({
      id: 'm2',
      direction: 'OUTBOUND',
      from: 'OnlineDoctorNote Support',
      body: 'We passed it to the doctor.',
      outcome: OUTCOME,
    }),
    message({ id: 'm3', direction: 'OUTBOUND', from: 'Jason (OnlineDoctorNote)', body: 'On it.' }),
  ])
  db.listCaseChangeRequests.mockResolvedValue([
    REISSUE,
    { ...REISSUE, id: 'req_0', kind: 'REFUND', status: 'DECLINED', decidedBy: 'doc' },
  ])
  db.listKnowledgeGaps.mockResolvedValue([
    { id: 'gap_1', caseId: CASE.id, question: 'Do you take PayPal?', createdAt: at },
    { id: 'gap_2', caseId: 'other', question: 'Other case question', createdAt: at },
  ])
  db.findSubmissionById.mockImplementation(async (id: string) =>
    id === SUBMISSION
      ? {
          id: SUBMISSION,
          firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
          lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
          stripeRefundId: null,
        }
      : null
  )
  db.loadPatientPanel.mockResolvedValue({
    email: CASE.patientEmail,
    phones: ['+15555550100'],
    orders: [
      {
        id: SUBMISSION,
        email: CASE.patientEmail,
        status: 'APPROVED',
        createdAt: at,
        notePurpose: 'work',
        firstDayOff: new Date('2026-11-01T00:00:00.000Z'),
        lastDayOff: new Date('2026-11-02T00:00:00.000Z'),
        smsPhoneE164: '+15555550100',
      },
    ],
    openCases: [
      {
        id: CASE.id,
        patientEmail: CASE.patientEmail,
        status: 'WAITING_DOCTOR',
        createdAt: at,
        decisions: 1,
      },
      {
        id: 'case_2',
        patientEmail: CASE.patientEmail,
        status: 'WAITING_DOCTOR',
        createdAt: at,
        decisions: 0,
      },
    ],
    openSmsTickets: [
      { id: 'sms_1', phoneE164: '+15555550100', status: 'OPEN', category: null, createdAt: at },
    ],
    possibleMatch: {
      emails: ['pat.other@example.com'],
      orders: [
        {
          id: 'eeee5678-0000-4000-8000-000000000000',
          email: 'pat.other@example.com',
          status: 'DENIED',
          createdAt: at,
          notePurpose: 'work',
          firstDayOff: new Date('2026-10-01T00:00:00.000Z'),
          lastDayOff: new Date('2026-10-02T00:00:00.000Z'),
          smsPhoneE164: null,
        },
      ],
    },
  })
  db.listReplacedDrafts.mockResolvedValue([])
  db.agentPause.mockResolvedValue(null)
})

function withoutDetails(element: Element | null | undefined): string {
  const copy = element?.cloneNode(true) as Element | undefined
  copy?.querySelectorAll('details').forEach((details) => details.remove())
  return copy?.textContent ?? ''
}

describe('support case page', () => {
  it('puts the pending reissue first with the change before and after and the decision buttons', async () => {
    const page = await render()
    const decide = page.querySelector('section[aria-label="Decisions"]')

    expect(decide?.textContent).toContain('Waiting on a decision (1)')
    expect(decide?.textContent).toContain('Change the dates to 2026-11-30')
    const cells = [...(decide?.querySelectorAll('tbody td') ?? [])].map((cell) => cell.textContent)
    expect(cells).toEqual([
      'First day off',
      '2026-12-01',
      '2026-11-30',
      'Last day off',
      '2026-12-02',
      '2026-12-02',
    ])
    expect([...(decide?.querySelectorAll('li button') ?? [])].map((b) => b.textContent)).toEqual([
      'Approve',
      'Deny',
      'Maybe',
    ])
    expect(decide?.querySelector('section[aria-label="Note edits"]')).not.toBeNull()
    expect(withoutDetails(decide)).not.toContain('DATES')
    expect(decide?.querySelector(`a[href="/admin/search/${SUBMISSION}"]`)).not.toBeNull()
    expect(db.findSubmissionById).toHaveBeenCalledExactlyOnceWith(SUBMISSION)
    expect(page.innerHTML.indexOf('aria-label="Decisions"')).toBeLessThan(
      page.innerHTML.indexOf('Reply as Jason')
    )
  })

  it('shows the conversation and what the agent did in plain words, with no raw codes', async () => {
    const page = await render()
    const conversation = page.querySelector('section[aria-label="Conversation"]')
    const details = conversation?.querySelector('details')

    expect(conversation?.textContent).toContain('My note should start Nov 30.')
    expect(conversation?.textContent).toContain('On it.')
    expect(conversation?.textContent).toContain('Reply as Jason')
    expect(details?.hasAttribute('open')).toBe(false)
    expect(details?.querySelector('summary')?.textContent).toBe('What the agent did')
    expect(details?.textContent).toContain('Read it as: Dates on the note are wrong (93% sure).')
    expect(details?.textContent).toContain('Reply chosen: date change passed to the doctor.')
    for (const code of ['dates_wrong', 'queued_dates', 'DATES', '{']) {
      expect(page.textContent).not.toContain(code)
    }
  })

  it('offers no feedback buttons on agent replies', async () => {
    const page = await render()
    const buttons = [...page.querySelectorAll('section[aria-label="Conversation"] button')]

    expect(buttons.map((b) => b.textContent)).toEqual(['Send reply'])
  })

  it('shows a hand-off in plain words only', async () => {
    const raw = 'generated reply refused: forbidden phrase \\bapproved\\b'
    db.listCaseMessages.mockResolvedValue([
      message({ outcome: { ...OUTCOME, queue: null, toJason: { reason: raw } } }),
    ])
    db.listCaseChangeRequests.mockResolvedValue([{ ...REISSUE, kind: 'REVIEW', reason: raw }])
    db.listKnowledgeGaps.mockResolvedValue([])
    const page = await render()
    const decide = page.querySelector('section[aria-label="Decisions"]')

    expect(decide?.textContent).toContain('Needs a look')
    expect(decide?.textContent).toContain('Reply blocked: mentioned a status not on record')
    expect(page.textContent).not.toContain('forbidden phrase')
    expect(decide?.textContent).toContain('Mark as handled')
  })

  it('offers Answer this and Reply to patient, not a decision, on a knowledge gap hand-off', async () => {
    db.listCaseChangeRequests.mockResolvedValue([
      { ...REISSUE, kind: 'REVIEW', submissionId: null, reason: 'knowledge gap' },
    ])
    const page = await render()
    const decide = page.querySelector('section[aria-label="Decisions"]')
    const answer = page.querySelector('section[aria-label="Answer the knowledge gap"]')

    expect(decide?.textContent).not.toContain('Approve')
    expect(decide?.textContent).not.toContain('Needs info')
    expect(decide?.querySelector('a[href="#answer-gap"]')?.textContent).toBe('Answer this')
    expect(decide?.querySelector('a[href="#reply"]')?.textContent).toBe('Reply to patient')
    expect(answer?.textContent).toContain('Do you take PayPal?')
    expect(answer?.textContent).not.toContain('Other case question')
    expect(page.querySelector('#reply')).not.toBeNull()
  })

  it("shows the patient's own orders and tickets, a possible match apart, and decided requests", async () => {
    const page = await render({ ...CASE, submissionId: SUBMISSION })
    const patient = page.querySelector('section[aria-label="Patient"]')
    const match = patient?.querySelector('details[aria-label="Possible match"]')

    expect(db.loadPatientPanel).toHaveBeenCalledWith('pat@example.com', SUBMISSION)
    expect(patient?.textContent).toContain('Phone: +15555550100')
    expect(patient?.querySelector('a[href="/admin/cases/case_2"]')?.textContent).toBe(
      'Email · Waiting on the team'
    )
    expect(match?.querySelector('summary')?.textContent).toBe(
      'Possible match: same name and date of birth (1)'
    )
    expect(match?.textContent).toContain('pat.other@example.com')
    expect(
      match?.querySelector('a[href="/admin/search/eeee5678-0000-4000-8000-000000000000"]')
    ).not.toBeNull()
    expect(withoutDetails(patient)).not.toContain('pat.other@example.com')
    expect(patient?.querySelector('a[href="/admin/cases/case_1"]')).toBeNull()
    expect(patient?.querySelector('a[href="/admin/support/sms_1"]')?.textContent).toBe(
      'Text · Open'
    )
    expect(patient?.querySelector(`a[href="/admin/search/${SUBMISSION}"]`)?.textContent).toBe(
      '#ABCD1234'
    )
    expect(page.textContent).toContain('Do you take PayPal?')
    expect(page.textContent).not.toContain('Other case question')
    expect(page.textContent).toContain('refund: declined by doc')
  })

  it('says waiting on the doctor only while a decision is open for Jason', async () => {
    const header = async () => (await render()).querySelector('h1 + p span')?.textContent
    expect(await header()).toBe('Waiting on the doctor')

    db.listCaseChangeRequests.mockResolvedValue([
      { ...REISSUE, kind: 'REVIEW', reason: 'no workflow' },
    ])
    expect(await header()).toBe('Waiting on the team')
  })

  it("shows the agent's unsent suggestion as a team-only note, copied into the reply box", async () => {
    db.listCaseMessages.mockResolvedValue([
      message({
        outcome: {
          ...OUTCOME,
          actions: [{ name: 'resendNote', input: {}, executed: false }],
          reply: { templateId: 'note_resent', text: 'Thanks, we have your request.' },
        },
      }),
    ])
    const page = await render({
      ...CASE,
      status: 'WAITING_PATIENT',
      draftSubject: 'Re: Wrong dates on my note',
      draftBody: 'Thanks, we have your request.',
      draftedAt: at,
      draftTemplateId: 'note_resent',
    })
    const note = page.querySelector(`section[aria-label="Agent's suggestion"]`)

    expect(note?.textContent).toContain('Nothing was sent. The agent suggests: note resent')
    expect(note?.textContent).toContain('Only the team sees this.')
    expect(note?.textContent).toContain(
      'This reply says the note was resent, but the agent did not resend it.'
    )
    expect(note?.querySelectorAll('button')).toHaveLength(0)
    expect(page.querySelector('textarea[aria-label="Reply"]')?.textContent).toBe(
      'Thanks, we have your request.'
    )
    expect(page.textContent).not.toMatch(/draft/i)
  })

  it('keeps earlier agent suggestions in a collapsed history with why each was replaced', async () => {
    db.listReplacedDrafts.mockResolvedValue([
      {
        id: 'old',
        caseId: CASE.id,
        subject: 'Re: note',
        body: 'An older suggestion.',
        templateId: 'clarify',
        draftedAt: at,
        replacedAt: at,
        reason: 'REDRAFTED',
        replacedBy: null,
      },
    ])
    const page = await render()
    const history = [...page.querySelectorAll('details')].find((d) =>
      d.querySelector('summary')?.textContent?.startsWith('Earlier agent suggestions')
    )
    expect(history?.querySelector('summary')?.textContent).toBe('Earlier agent suggestions (1)')
    expect(history?.textContent).toContain('replaced by a newer suggestion')
    expect(history?.textContent).toContain('An older suggestion.')
  })

  it("shows Jason's unsent decision email with a retry, not as an agent suggestion, even once closed", async () => {
    db.listCaseChangeRequests.mockResolvedValue([
      { ...REISSUE, status: 'DECLINED', decidedBy: 'doc' },
    ])
    db.listCaseMessages.mockResolvedValue([
      message({}),
      message({
        id: 'm2',
        direction: 'OUTBOUND',
        from: 'OnlineDoctorNote Support',
        body: 'An earlier decision email.',
        templateId: 'decision_dates_declined',
      }),
    ])
    const page = await render({
      ...CASE,
      status: 'CLOSED',
      closedAt: at,
      draftSubject: 'Re: Wrong dates on my note',
      draftBody: 'The doctor cannot change the dates.',
      draftedAt: at,
      draftTemplateId: 'decision_dates_declined',
    })

    const unsent = page.querySelector('section[aria-label="Email not sent"]')
    expect(unsent?.textContent).toContain("Email not sent: Jason's reply (dates cannot change)")
    expect(unsent?.textContent).toContain('The doctor cannot change the dates.')
    expect(unsent?.querySelector('button')?.textContent).toBe('Retry sending')
    expect(page.querySelector(`section[aria-label="Agent's suggestion"]`)).toBeNull()
    expect(page.textContent).not.toContain('The agent suggests')
    expect(page.querySelector('#reply textarea')?.textContent).toBe(
      'The doctor cannot change the dates.'
    )
    const authors = [...page.querySelectorAll('section[aria-label="Conversation"] li')].map(
      (item) => item.querySelector('span')?.textContent
    )
    expect(authors).toEqual(['Patient', "Doctor's decision"])
  })

  it('says when the agent is paused', async () => {
    expect((await render()).textContent).not.toContain('The agent is paused.')
    db.agentPause.mockResolvedValue({ paused: true, setBy: 'doc', setAt: at })
    expect((await render()).textContent).toContain('The agent is paused.')
  })

  it('offers Take over and Close on an agent case, Hand back on a taken one, Reopen on a closed one', async () => {
    const buttons = async (found: SupportCase) =>
      [...(await render(found)).querySelectorAll('button')].map((b) => b.textContent)

    expect(await buttons(CASE)).toEqual(
      expect.arrayContaining(['Take over (pause agent on this case)', 'Close case'])
    )
    expect(await buttons({ ...CASE, status: 'NEEDS_HUMAN' })).toContain('Hand back to agent')
    const closed = await buttons({ ...CASE, status: 'CLOSED', closedAt: at })
    expect(closed).toContain('Reopen')
    expect(closed).not.toContain('Close case')
    expect(closed).not.toContain('Send reply')
  })
})

describe('linked closes', () => {
  const link = {
    id: 'l1',
    sourceChannel: 'EMAIL',
    sourceId: CASE.id,
    sourceClosedAt: at,
    targetId: 'ticket-1234567890',
    matchedOn: 'PHONE',
    sameRequest: 92,
    createdAt: at,
  } as const

  it('says which text ticket closed this case, and how sure the match was', async () => {
    db.listLinkedCloses.mockResolvedValue([{ ...link, outcome: 'LINKED' }])

    const page = await render({ ...CASE, status: 'CLOSED', closedAt: at })

    const note = page.querySelector('[data-linked-close]')
    expect(note?.textContent).toBe(
      'Closed automatically because text ticket ticket-1 closed about the same request (matched on phone, 92% sure). Reopen it if this is wrong.'
    )
    expect(note?.querySelector('a')?.getAttribute('href')).toBe('/admin/support/ticket-1234567890')
    expect(db.listLinkedCloses).toHaveBeenCalledWith(CASE.id)
  })

  it('says when the text ticket was only a general request for help', async () => {
    db.listLinkedCloses.mockResolvedValue([{ ...link, sameRequest: null, outcome: 'LINKED' }])

    const page = await render({ ...CASE, status: 'CLOSED', closedAt: at })

    expect(page.querySelector('[data-linked-close]')?.textContent).toBe(
      'Closed automatically because text ticket ticket-1 closed about the same request (matched on phone, the text ticket was only a general request for help). Reopen it if this is wrong.'
    )
  })

  it('says which text ticket this case closed', async () => {
    db.listLinkedCloses.mockResolvedValue([{ ...link, outcome: 'CLOSED' }])

    const page = await render({ ...CASE, status: 'CLOSED', closedAt: at })

    expect(page.querySelector('[data-linked-close]')?.textContent).toBe(
      'Closing this case also closed text ticket ticket-1 about the same request (matched on phone, 92% sure).'
    )
  })

  it('shows nothing when no close is linked', async () => {
    const page = await render()

    expect(page.querySelector('[data-linked-close]')).toBeNull()
  })
})
