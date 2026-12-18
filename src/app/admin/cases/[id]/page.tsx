import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { ActionButton } from '@/components/admin/inbox/ActionButton'
import { AgentDetails, RawDetails } from '@/components/admin/inbox/AgentDetails'
import { CaseDraftPanel } from '@/components/admin/inbox/CaseDraftPanel'
import { CaseReplyBox } from '@/components/admin/inbox/CaseReplyBox'
import { ChangeRequestCallout } from '@/components/admin/inbox/ChangeRequestCallout'
import { CloseCaseButton, type OtherTicket } from '@/components/admin/inbox/CloseCaseButton'
import { FlagReplyButton } from '@/components/admin/inbox/FlagReplyButton'
import { GapAnswerForm } from '@/components/admin/inbox/GapAnswerForm'
import { PatientPanel } from '@/components/admin/inbox/PatientPanel'
import { SuggestWordingButton } from '@/components/admin/inbox/SuggestWordingButton'
import { listCaseReplyFlags } from '@/db/agent-reply-flags'
import { agentPause } from '@/db/email-agent-pause'
import { listKnowledgeGaps } from '@/db/knowledge-gaps'
import { loadPatientPanel, type PatientPanel as Panel } from '@/db/patient-panel'
import { isUndecided } from '@/db/support-case-lifecycle'
import {
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
  listReplacedDrafts,
} from '@/db/support-cases'
import { notesFor } from '@/components/admin/inbox/notes'
import type { AgentReplyFlag, ReplacedDraft, SupportCaseMessage } from '@/db/types'
import { moveCase, resolveGap } from '@/app/admin/cases/actions'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'
import { AGENT_SENDER, RECORDED_SENDER, replySubject } from '@/lib/email-agent/cases'
import { FLAG_REASON_LABELS, plannedActions, storedOutcome } from '@/lib/email-agent/inbox'
import {
  CASE_STATUS_LABELS,
  REQUEST_KIND_LABELS,
  SMS_STATUS_LABELS,
  templateLabel,
} from '@/lib/email-agent/labels'

export const dynamic = 'force-dynamic'

const REPLACED_REASONS: Record<ReplacedDraft['reason'], string> = {
  REDRAFTED: 'replaced by a newer draft',
  AGENT_SENT: 'replaced when the agent replied',
  TEAM_REPLIED: 'dropped when the team replied',
  DISCARDED: 'discarded',
  CLOSED: 'dropped when the case closed',
}

export default async function SupportCasePage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminSession()
  const { id } = await params
  const supportCase = await findSupportCase(id)
  if (!supportCase) notFound()
  const [messages, requests, gaps, panel, flags, replaced, pause] = await Promise.all([
    listCaseMessages(id),
    listCaseChangeRequests(id),
    listKnowledgeGaps(),
    loadPatientPanel(supportCase.patientEmail),
    listCaseReplyFlags(id),
    listReplacedDrafts(id),
    agentPause(),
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
  const lastTurn = messages.findLast((message) => message.outcome !== null)
  const lastReply = storedOutcome(lastTurn?.outcome ?? null)?.reply?.templateId
  const warnings =
    supportCase.draftedAt && lastReply === supportCase.draftTemplateId
      ? plannedActions(lastTurn?.outcome ?? null)
      : []

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin/inbox', label: 'Back to Inbox' }}>
      {pause?.paused && (
        <p className="mb-4 rounded-md border border-red-300 bg-red-50 p-2 text-sm text-red-900">
          The agent is paused. It sends nothing on its own; replies wait here as drafts.
        </p>
      )}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-foreground truncate text-2xl font-bold">
            {supportCase.patientEmail}
          </h1>
          <p className="text-muted-foreground text-sm">
            <span className="font-medium text-gray-900">
              {CASE_STATUS_LABELS[supportCase.status]}
            </span>
            {' · '}opened {formatInstantET(instantOf(supportCase.createdAt))}
            {supportCase.submissionId && (
              <>
                {' · '}
                <Link href={`/admin/search/${supportCase.submissionId}`} className="underline">
                  Order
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
                label="Take over (pause agent on this case)"
                action={moveCase.bind(null, id, 'takeOver')}
              />
            )
          )}
          {closed ? (
            <ActionButton label="Reopen" action={moveCase.bind(null, id, 'reopenClosed')} />
          ) : (
            <CloseCaseButton caseId={id} others={otherTickets(panel, id)} />
          )}
        </div>
      </div>

      {undecided.length > 0 && (
        <section aria-label="Decisions" className="mb-6">
          <h2 className="mb-2 text-lg font-semibold">Your decision ({undecided.length})</h2>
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
          about={templateLabel(supportCase.draftTemplateId)}
          warnings={warnings.map((warning) => warning.warning)}
          feedback={
            <>
              <SuggestWordingButton caseId={id} messageId={null} body={supportCase.draftBody} />
              <FlagReplyButton caseId={id} messageId={null} />
            </>
          }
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
          {replaced.length > 0 && (
            <details className="mb-6 text-sm">
              <summary className="text-muted-foreground cursor-pointer">
                Earlier drafts ({replaced.length})
              </summary>
              <ol className="mt-2 flex flex-col gap-2">
                {replaced.map((draft) => (
                  <li key={draft.id} className="rounded-md border border-dashed bg-gray-50 p-3">
                    <p className="text-muted-foreground mb-1 text-xs">
                      Drafted {formatInstantET(instantOf(draft.draftedAt))},{' '}
                      {REPLACED_REASONS[draft.reason]}
                      {draft.replacedBy && ` by ${draft.replacedBy}`}
                    </p>
                    <p className="whitespace-pre-wrap">{draft.body}</p>
                  </li>
                ))}
              </ol>
            </details>
          )}
          {!closed && (
            <div id="reply">
              <CaseReplyBox caseId={id} subject={replySubject(firstSubject)} />
            </div>
          )}
        </section>

        <aside className="flex flex-col gap-4">
          <PatientPanel panel={panel} caseId={id} />
          {decided.length > 0 && (
            <section className="rounded-xl border bg-white p-3 text-xs">
              <p className="mb-1 font-medium">Decided</p>
              {decided.map((request) => (
                <p key={request.id} className="first-letter:uppercase">
                  {REQUEST_KIND_LABELS[request.kind]}:{' '}
                  {request.status === 'APPROVED' ? 'approved' : 'declined'}
                  {request.decidedBy && ` by ${request.decidedBy}`}
                </p>
              ))}
            </section>
          )}
        </aside>
      </div>
    </AdminPageShell>
  )
}

function otherTickets(panel: Panel, caseId: string): OtherTicket[] {
  return [
    ...panel.openCases
      .filter((found) => found.id !== caseId)
      .map((found) => ({
        id: found.id,
        kind: 'email' as const,
        label: `Email ticket (${CASE_STATUS_LABELS[found.status].toLowerCase()}), ${formatInstantET(instantOf(found.createdAt), { includeYear: false })}`,
      })),
    ...panel.openSmsTickets.map((ticket) => ({
      id: ticket.id,
      kind: 'text' as const,
      label: `Text ticket (${SMS_STATUS_LABELS[ticket.status].toLowerCase()}), ${formatInstantET(instantOf(ticket.createdAt), { includeYear: false })}`,
    })),
  ]
}

function author(message: SupportCaseMessage): string {
  if (message.direction === 'INBOUND') return 'Patient'
  if (message.from === AGENT_SENDER)
    return message.writtenBy ? `Agent draft, edited by ${message.writtenBy}` : 'Agent'
  if (message.from === RECORDED_SENDER) return 'Agent (recorded email)'
  return message.writtenBy ? `Team (${message.writtenBy})` : 'Team'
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
        <span>{formatInstantET(instantOf(message.sentAt))}</span>
      </div>
      <p className="mb-1 text-sm font-medium">{message.subject}</p>
      <p className="text-sm whitespace-pre-wrap">{message.body}</p>
      {flags.map((flag) => (
        <p key={flag.id} className="mt-2 text-xs text-rose-800">
          {FLAG_REASON_LABELS[flag.reason]}
          {flag.note && ` · ${flag.note}`}
        </p>
      ))}
      {isAgentReply(message) && (
        <div className="mt-2 flex flex-wrap gap-2">
          <SuggestWordingButton caseId={caseId} messageId={message.id} body={message.body} />
          <FlagReplyButton caseId={caseId} messageId={message.id} />
        </div>
      )}
      {outcome ? (
        <AgentDetails outcome={outcome} />
      ) : (
        message.outcome !== null && <RawDetails value={message.outcome} />
      )}
    </li>
  )
}
