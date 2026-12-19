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
  listCaseReplyFlags: vi.fn(),
  listReplacedDrafts: vi.fn(),
  agentPause: vi.fn(),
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
  sendCaseDraft: vi.fn(),
  discardCaseDraft: vi.fn(),
  sendTeamReply: vi.fn(),
  flagAgentReply: vi.fn(),
  suggestWording: vi.fn(),
  closeSupportCase: vi.fn(),
  answerGap: vi.fn(),
}))
vi.mock('@/app/admin/changes/actions', () => ({ resolveIssue: vi.fn() }))
vi.mock('@/db/support-cases', () => db)
vi.mock('@/db/knowledge-gaps', () => ({ listKnowledgeGaps: db.listKnowledgeGaps }))
vi.mock('@/db/patient-panel', () => ({ loadPatientPanel: db.loadPatientPanel }))
vi.mock('@/db/email-agent-pause', () => ({ agentPause: db.agentPause }))
vi.mock('@/db/submissions', () => ({ findSubmissionById: db.findSubmissionById }))
vi.mock('@/db/agent-reply-flags', () => ({ listCaseReplyFlags: db.listCaseReplyFlags }))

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
  db.listCaseReplyFlags.mockResolvedValue([
    {
      id: 'flag_1',
      caseId: CASE.id,
      messageId: 'm2',
      replyBody: 'We passed it to the doctor.',
      tag: 'dates_wrong',
      templateId: 'queued_dates',
      reason: 'WRONG_TONE',
      note: 'Too stiff',
      suggestedBody: null,
      flaggedBy: 'doc',
      createdAt: at,
    },
  ])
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
        }
      : null
  )
  db.loadPatientPanel.mockResolvedValue({
    email: CASE.patientEmail,
    otherEmails: ['pat.other@example.com'],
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
      { id: CASE.id, patientEmail: CASE.patientEmail, status: 'WAITING_DOCTOR', createdAt: at },
      { id: 'case_2', patientEmail: CASE.patientEmail, status: 'OPEN', createdAt: at },
    ],
    openSmsTickets: [
      { id: 'sms_1', phoneE164: '+15555550100', status: 'OPEN', category: null, createdAt: at },
    ],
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

    expect(decide?.textContent).toContain('Your decision (1)')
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
    expect([...(decide?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
      'Change dates and send new note',
      'Deny and email patient',
      'Ask patient for more info',
    ])
    expect(withoutDetails(decide)).not.toContain('DATES')
    expect(decide?.querySelector(`a[href="/admin/search/${SUBMISSION}"]`)).not.toBeNull()
    expect(db.findSubmissionById).toHaveBeenCalledExactlyOnceWith(SUBMISSION)
    expect(page.innerHTML.indexOf('aria-label="Decisions"')).toBeLessThan(
      page.innerHTML.indexOf('Reply as Jason')
    )
  })

  it('shows the conversation in plain words, with the agent steps behind Agent details', async () => {
    const page = await render()
    const conversation = page.querySelector('section[aria-label="Conversation"]')
    const details = conversation?.querySelector('details')

    expect(conversation?.textContent).toContain('My note should start Nov 30.')
    expect(conversation?.textContent).toContain('On it.')
    expect(conversation?.textContent).toContain('Reply as Jason')
    expect(details?.hasAttribute('open')).toBe(false)
    expect(details?.querySelector('summary')?.textContent).toBe('Agent details')
    expect(details?.textContent).toContain('dates_wrong 0.93')
    expect(details?.textContent).toContain('passed: dates_wrong')
    expect(details?.textContent).toContain('lookup ran')
    expect(details?.textContent).toContain('"found": 1')
    expect(details?.textContent).toContain('template queued_dates')
    const visible = withoutDetails(conversation)
    for (const code of ['dates_wrong', 'queued_dates', 'DATES']) {
      expect(visible).not.toContain(code)
    }
  })

  it('offers Suggest wording and Flag on agent replies only and shows the flags already raised', async () => {
    const page = await render()
    const items = [...page.querySelectorAll('section[aria-label="Conversation"] ol > li')]
    const offers = (label: string) =>
      items.map((item) => [...item.querySelectorAll('button')].some((b) => b.textContent === label))

    expect(offers('Flag this reply')).toEqual([false, true, false])
    expect(offers('Suggest wording')).toEqual([false, true, false])
    expect(items[1].textContent).toContain('Wrong tone · Too stiff')
  })

  it('shows a hand-off in words, with the raw reason only under details', async () => {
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
    expect(decide?.querySelector('details')?.textContent).toContain('forbidden phrase')
    expect(withoutDetails(page)).not.toContain('forbidden phrase')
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

  it('shows the patient across emails, phones, open tickets and orders, and decided requests', async () => {
    const page = await render()
    const patient = page.querySelector('section[aria-label="Patient"]')

    expect(db.loadPatientPanel).toHaveBeenCalledWith('pat@example.com')
    expect(patient?.textContent).toContain('Also: pat.other@example.com')
    expect(patient?.textContent).toContain('Phone: +15555550100')
    expect(patient?.querySelector('a[href="/admin/cases/case_2"]')?.textContent).toBe(
      'Email · Open'
    )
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

  it('shows a draft awaiting Send at the top, with what it is and what the agent did not do', async () => {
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
    const draft = page.querySelector('section[aria-label="Draft reply awaiting Send"]')
    expect(page.innerHTML.indexOf('aria-label="Decisions"')).toBeLessThan(
      page.innerHTML.indexOf('aria-label="Draft reply awaiting Send"')
    )

    expect(draft?.textContent).toContain('Draft reply awaiting Send: note resent')
    expect(draft?.textContent).toContain(
      'Before you send: This reply says the note was resent, but the agent did not resend it.'
    )
    expect(draft?.textContent).toContain('Re: Wrong dates on my note')
    expect(draft?.querySelector('textarea')?.textContent).toBe('Thanks, we have your request.')
    expect(draft?.textContent).toContain('Send')
    expect(draft?.textContent).toContain('Discard')
    expect(draft?.textContent).toContain('Suggest wording')
    expect(draft?.textContent).toContain('Flag this reply')

    const decisionDraft = await render({
      ...CASE,
      draftSubject: 'Re: Wrong dates on my note',
      draftBody: 'The doctor is sending an updated note now.',
      draftedAt: at,
      draftTemplateId: 'decision_note_updated',
    })
    expect(decisionDraft.textContent).not.toContain('Before you send')
  })

  it('keeps earlier drafts in a collapsed history with why each was replaced', async () => {
    db.listReplacedDrafts.mockResolvedValue([
      {
        id: 'old',
        caseId: CASE.id,
        subject: 'Re: note',
        body: 'An older draft.',
        templateId: 'clarify',
        draftedAt: at,
        replacedAt: at,
        reason: 'REDRAFTED',
        replacedBy: null,
      },
    ])
    const page = await render()
    const history = [...page.querySelectorAll('details')].find((d) =>
      d.querySelector('summary')?.textContent?.startsWith('Earlier drafts')
    )
    expect(history?.querySelector('summary')?.textContent).toBe('Earlier drafts (1)')
    expect(history?.textContent).toContain('replaced by a newer draft')
    expect(history?.textContent).toContain('An older draft.')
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
