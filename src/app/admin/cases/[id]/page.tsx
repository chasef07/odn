import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { OutcomeRows } from '@/components/admin/EmailAgentTurn'
import { PatientSnapshotCard } from '@/components/admin/PatientSnapshotCard'
import { ActionButton } from '@/components/admin/inbox/ActionButton'
import { CaseDraftPanel } from '@/components/admin/inbox/CaseDraftPanel'
import { CaseReplyBox } from '@/components/admin/inbox/CaseReplyBox'
import { ChangeRequestCallout } from '@/components/admin/inbox/ChangeRequestCallout'
import { FlagReplyButton } from '@/components/admin/inbox/FlagReplyButton'
import { GapAnswerForm } from '@/components/admin/inbox/GapAnswerForm'
import { listCaseReplyFlags } from '@/db/agent-reply-flags'
import { listKnowledgeGaps } from '@/db/knowledge-gaps'
import { loadPatientSnapshot } from '@/db/patient-snapshot'
import { isUndecided } from '@/db/support-case-lifecycle'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import { notesFor } from '@/components/admin/inbox/notes'
import type { AgentReplyFlag, SupportCase, SupportCaseMessage } from '@/db/types'
import { moveCase, resolveGap } from '@/app/admin/cases/actions'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'
import { AGENT_SENDER, RECORDED_SENDER, replySubject } from '@/lib/email-agent/cases'
import { FLAG_REASON_LABELS, handOffLabel, storedOutcome } from '@/lib/email-agent/inbox'

export const dynamic = 'force-dynamic'

const STATUS_LABELS: Record<SupportCase['status'], string> = {
  OPEN: 'Open, agent handling',
  WAITING_PATIENT: 'Waiting on patient',
  WAITING_DOCTOR: 'Waiting on Jason',
  NEEDS_HUMAN: 'Jason took over',
  CLOSED: 'Closed',
}

export default async function SupportCasePage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminSession()
  const { id } = await params
  const supportCase = await findSupportCase(id)
  if (!supportCase) notFound()
  const [messages, requests, gaps, snapshot, flags] = await Promise.all([
    listCaseMessages(id),
    listCaseChangeRequests(id),
    listKnowledgeGaps(),
    loadPatientSnapshot(supportCase.patientEmail),
    listCaseReplyFlags(id),
  ])
  const undecided = requests.filter((r) => isUndecided(r.status))
  const decided = requests.filter((r) => !undecided.includes(r))
  const notes = await notesFor(undecided)
  const caseGaps = gaps.filter((gap) => gap.caseId === id)
  const gapCase = caseGaps.length > 0
  const gapActions = (
    <div className="flex flex-wrap gap-2 text-sm">
      <a href="#answer-gap" className="bg-primary rounded-md px-3 py-1.5 text-white">
        Answer this
      </a>
      <a href="#reply" className="rounded-md border bg-white px-3 py-1.5">
        Reply to patient
      </a>
    </div>
  )
  const closed = supportCase.status === 'CLOSED'
  const firstSubject = messages[0]?.subject ?? ''

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin/inbox', label: 'Back to Inbox' }}>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-foreground truncate text-2xl font-bold">
            {supportCase.patientEmail}
          </h1>
          <p className="text-muted-foreground text-sm">
            <span className="font-medium text-gray-900">{STATUS_LABELS[supportCase.status]}</span>
            {' · '}
            {supportCase.channel} · opened {formatInstantET(instantOf(supportCase.createdAt))}
            {supportCase.submissionId && (
              <>
                {' · '}
                <Link href={`/admin/search/${supportCase.submissionId}`} className="underline">
                  Submission
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {supportCase.status === 'NEEDS_HUMAN' ? (
            <ActionButton label="Hand back to agent" action={moveCase.bind(null, id, 'handBack')} />
          ) : (
            !closed && (
              <ActionButton
                label="Take over (pause agent)"
                action={moveCase.bind(null, id, 'takeOver')}
              />
            )
          )}
          {closed ? (
            <ActionButton label="Reopen" action={moveCase.bind(null, id, 'reopenClosed')} />
          ) : (
            <ActionButton label="Close case" action={moveCase.bind(null, id, 'close')} />
          )}
        </div>
      </div>

      {undecided.length > 0 && (
        <section aria-label="Decisions" className="mb-6">
          <h2 className="mb-2 text-lg font-semibold">Decide ({undecided.length})</h2>
          <div className="flex flex-col gap-3">
            {undecided.map((request) => (
              <ChangeRequestCallout
                key={request.id}
                request={request}
                note={notes.get(request.submissionId ?? '') ?? null}
                actions={gapCase && request.kind === 'REVIEW' ? gapActions : undefined}
              />
            ))}
          </div>
        </section>
      )}

      {supportCase.draftedAt && supportCase.draftSubject && supportCase.draftBody && (
        <CaseDraftPanel
          key={supportCase.draftedAt.toISOString()}
          caseId={id}
          subject={supportCase.draftSubject}
          body={supportCase.draftBody}
          draftedAt={supportCase.draftedAt.toISOString()}
          flag={<FlagReplyButton caseId={id} messageId={null} />}
        />
      )}

      {gapCase && (
        <section
          id="answer-gap"
          aria-label="Answer the knowledge gap"
          className="mb-6 rounded-lg border-2 border-violet-200 bg-violet-50 p-4"
        >
          <h2 className="mb-1 text-lg font-semibold">Not in the knowledge base</h2>
          <p className="text-muted-foreground mb-3 text-sm">
            Answer once and the agent uses it from then on. Then reply to the patient below.
          </p>
          {caseGaps.map((gap) => (
            <div key={gap.id} className="mb-3">
              <GapAnswerForm gapId={gap.id} question={gap.question} />
              <div className="mt-2">
                <ActionButton
                  label="Resolve without an answer"
                  action={resolveGap.bind(null, gap.id)}
                />
              </div>
            </div>
          ))}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="Conversation" className="min-w-0">
          <h2 className="mb-2 text-lg font-semibold">Conversation</h2>
          <ol className="mb-6 flex flex-col gap-3">
            {messages.map((message) => (
              <MessageItem
                key={message.id}
                caseId={id}
                message={message}
                flags={flags.filter((flag) => flag.messageId === message.id)}
              />
            ))}
          </ol>
          {!closed && (
            <div id="reply">
              <CaseReplyBox caseId={id} subject={replySubject(firstSubject)} />
            </div>
          )}
        </section>

        <aside className="flex flex-col gap-4">
          <PatientSnapshotCard snapshot={snapshot} />
          {decided.length > 0 && (
            <section className="rounded-xl border bg-white p-3 text-xs">
              <p className="mb-1 font-medium">Decided requests</p>
              {decided.map((request) => (
                <p key={request.id}>
                  {request.kind} · {request.status} · {request.summary}
                  {request.decidedBy && ` · ${request.decidedBy}`}
                </p>
              ))}
            </section>
          )}
        </aside>
      </div>
    </AdminPageShell>
  )
}

function author(message: SupportCaseMessage): string {
  if (message.direction === 'INBOUND') return 'Patient'
  if (message.from === AGENT_SENDER)
    return message.writtenBy ? 'Agent draft, edited by Jason' : 'Agent'
  if (message.from === RECORDED_SENDER) return 'Agent (recorded email)'
  return 'Team'
}

function isAgentReply(message: SupportCaseMessage): boolean {
  return (
    message.direction === 'OUTBOUND' && message.writtenBy === null && message.from === AGENT_SENDER
  )
}

function MessageItem({
  caseId,
  message,
  flags,
}: {
  caseId: string
  message: SupportCaseMessage
  flags: AgentReplyFlag[]
}) {
  const outcome = storedOutcome(message.outcome)
  return (
    <li
      className={`rounded-lg border p-4 shadow-sm ${
        message.direction === 'INBOUND' ? 'bg-white' : 'bg-blue-50'
      }`}
    >
      <div className="text-muted-foreground mb-1 flex flex-wrap gap-2 text-xs">
        <span className="font-medium text-gray-900">{author(message)}</span>
        <span>{message.from}</span>
        <span>{formatInstantET(instantOf(message.sentAt))}</span>
      </div>
      <p className="mb-1 text-sm font-medium">{message.subject}</p>
      <p className="text-sm whitespace-pre-wrap">{message.body}</p>
      {flags.map((flag) => (
        <p key={flag.id} className="mt-2 text-xs text-rose-800">
          Flagged: {FLAG_REASON_LABELS[flag.reason]}
          {flag.note && ` · ${flag.note}`}
        </p>
      ))}
      {isAgentReply(message) && (
        <div className="mt-2">
          <FlagReplyButton caseId={caseId} messageId={message.id} />
        </div>
      )}
      {outcome ? (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs font-medium">
            Agent steps · {outcome.intent?.tag ?? 'not classified'}
            {outcome.toJason ? ` · handed off: ${handOffLabel(outcome.toJason.reason)}` : ''}
          </summary>
          <dl className="mt-2 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-xs">
            <OutcomeRows outcome={outcome} mode="live" />
          </dl>
        </details>
      ) : (
        message.outcome !== null && (
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-medium">Turn outcome</summary>
            <pre className="mt-2 overflow-x-auto rounded bg-gray-50 p-2 text-xs">
              {JSON.stringify(message.outcome, null, 2)}
            </pre>
          </details>
        )
      )}
    </li>
  )
}
