import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { ActionButton } from '@/components/admin/inbox/ActionButton'
import { flagViews, onWholeCase } from '@/components/admin/inbox/agent-flags'
import { MessageItem } from '@/components/admin/inbox/CaseConversation'
import { CaseReplyBox } from '@/components/admin/inbox/CaseReplyBox'
import { CaseDecisions } from '@/components/admin/inbox/CaseDecisions'
import { DecidedRequests } from '@/components/admin/inbox/DecidedRequests'
import { DecisionNotices } from '@/components/admin/inbox/DecisionNotices'
import { CloseCaseButton, type OtherTicket } from '@/components/admin/inbox/CloseCaseButton'
import { FlagAgent } from '@/components/admin/inbox/FlagAgent'
import { GapAnswerForm } from '@/components/admin/inbox/GapAnswerForm'
import { PatientPanel } from '@/components/admin/inbox/PatientPanel'
import { UnsentDecisionReply } from '@/components/admin/inbox/UnsentDecisionReply'
import { listCaseFlags } from '@/db/agent-reply-flags'
import { listLinkedCloses } from '@/db/close-links'
import { agentPause } from '@/db/email-agent-pause'
import { listKnowledgeGaps } from '@/db/knowledge-gaps'
import { loadPatientPanel, type PatientPanel as Panel } from '@/db/patient-panel'
import { listOpenRefundRequests } from '@/db/refund-requests'
import { holdsDecisionReply, isUndecided } from '@/db/support-case-lifecycle'
import {
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
  listReplacedDrafts,
} from '@/db/support-cases'
import { notesFor } from '@/components/admin/inbox/notes'
import type { CloseLink, ReplacedDraft } from '@/db/types'
import { moveCase, resolveGap } from '@/app/admin/cases/actions'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'
import { replySubject } from '@/lib/email-agent/cases'
import { plannedActions, storedOutcome } from '@/lib/email-agent/inbox'
import { isDoctorDecision } from '@/lib/email-agent/decisions'
import { caseStatusLabel, SMS_STATUS_LABELS, templateLabel } from '@/lib/email-agent/labels'

export const dynamic = 'force-dynamic'

const REPLACED_REASONS: Record<ReplacedDraft['reason'], string> = {
  REDRAFTED: 'replaced by a newer suggestion',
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
  const [messages, requests, gaps, panel, replaced, pause, links, caseFlags] = await Promise.all([
    listCaseMessages(id),
    listCaseChangeRequests(id),
    listKnowledgeGaps(),
    loadPatientPanel(supportCase.patientEmail, supportCase.submissionId),
    listReplacedDrafts(id),
    agentPause(),
    listLinkedCloses(id),
    listCaseFlags(id),
  ])
  const flags = flagViews(caseFlags, admin.email)
  const undecided = requests.filter((r) => isUndecided(r.status))
  const notes = await notesFor(undecided)
  const refunds = await listOpenRefundRequests(supportCase.patientEmail, [...notes.keys()])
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
      <DecisionNotices>
        {pause?.paused && (
          <p className="mb-4 rounded-md border border-red-300 bg-red-50 p-2 text-sm text-red-900">
            The agent is paused. It sends nothing on its own; each new email goes to Flagged with
            the agent&apos;s suggestion.
          </p>
        )}
        {links.map((link) => (
          <LinkedCloseNote key={link.id} link={link} />
        ))}
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-2">
              <h1 className="text-foreground truncate text-2xl font-bold">
                {supportCase.patientEmail}
              </h1>
              <FlagAgent caseId={id} messageId={null} flags={flags.filter(onWholeCase)} />
            </div>
            <p className="text-muted-foreground text-sm">
              <span className="font-medium text-gray-900">
                {caseStatusLabel(
                  supportCase.status,
                  undecided.filter(
                    (request) => request.status === 'PENDING' && isDoctorDecision(request.kind)
                  ).length
                )}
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
              <ActionButton
                label="Hand back to agent"
                action={moveCase.bind(null, id, 'handBack')}
              />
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
            <h2 className="mb-2 text-lg font-semibold">
              Waiting on a decision ({undecided.length})
            </h2>
            <CaseDecisions
              requests={undecided}
              orders={notes}
              messages={messages}
              panel={panel}
              refunds={refunds}
              nextHref={() => null}
              actionsFor={(request) =>
                gapCase && request.kind === 'REVIEW' ? gapActions : undefined
              }
            />
          </section>
        )}

        <UnsentDecisionReply supportCase={supportCase} />

        {supportCase.draftedAt && supportCase.draftBody && !holdsDecisionReply(supportCase) && (
          <section
            aria-label="Agent's suggestion"
            className="mb-6 rounded-lg border-2 border-amber-300 bg-amber-50 p-4"
          >
            <p className="text-sm font-semibold text-amber-900">
              Not answered yet. The agent suggests
              {templateLabel(supportCase.draftTemplateId) &&
                `: ${templateLabel(supportCase.draftTemplateId)}`}
            </p>
            <p className="text-muted-foreground mb-2 text-xs">
              Only the team sees this. It is copied into the reply box below; edit it and send it,
              or write your own.
            </p>
            {warnings.map((warning) => (
              <p
                key={warning.name}
                role="alert"
                className="mb-2 rounded-md border border-red-300 bg-white p-2 text-sm text-red-900"
              >
                {warning.warning}
              </p>
            ))}
            <p className="text-sm whitespace-pre-wrap">{supportCase.draftBody}</p>
          </section>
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
                <MessageItem key={message.id} message={message} flags={flags} />
              ))}
            </ol>
            {replaced.length > 0 && (
              <details className="mb-6 text-sm">
                <summary className="text-muted-foreground cursor-pointer">
                  Earlier agent suggestions ({replaced.length})
                </summary>
                <ol className="mt-2 flex flex-col gap-2">
                  {replaced.map((draft) => (
                    <li key={draft.id} className="rounded-md border border-dashed bg-gray-50 p-3">
                      <p className="text-muted-foreground mb-1 text-xs">
                        Suggested {formatInstantET(instantOf(draft.draftedAt))},{' '}
                        {REPLACED_REASONS[draft.reason]}
                        {draft.replacedBy && ` by ${draft.replacedBy}`}
                      </p>
                      <p className="whitespace-pre-wrap">{draft.body}</p>
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {(!closed || holdsDecisionReply(supportCase)) && (
              <div id="reply">
                <CaseReplyBox
                  key={supportCase.draftedAt?.toISOString() ?? 'none'}
                  caseId={id}
                  subject={replySubject(firstSubject)}
                  initialBody={supportCase.draftBody ?? ''}
                />
              </div>
            )}
          </section>

          <aside className="flex flex-col gap-4">
            <PatientPanel panel={panel} caseId={id} />
            <DecidedRequests requests={requests} />
          </aside>
        </div>
      </DecisionNotices>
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
        label: `Email ticket (${caseStatusLabel(found.status, found.decisions).toLowerCase()}), ${formatInstantET(instantOf(found.createdAt), { includeYear: false })}`,
      })),
    ...panel.openSmsTickets.map((ticket) => ({
      id: ticket.id,
      kind: 'text' as const,
      label: `Text ticket (${SMS_STATUS_LABELS[ticket.status].toLowerCase()}), ${formatInstantET(instantOf(ticket.createdAt), { includeYear: false })}`,
    })),
  ]
}

function LinkedCloseNote({ link }: { link: CloseLink }) {
  if (!link.targetId) return null
  const ticket = (
    <Link href={`/admin/support/${link.targetId}`} className="underline">
      text ticket {link.targetId.slice(0, 8)}
    </Link>
  )
  const matched = `matched on ${link.matchedOn?.toLowerCase() ?? 'unknown'}`
  const evidence =
    link.sameRequest === null
      ? `${matched}, the text ticket was only a general request for help`
      : `${matched}, ${link.sameRequest}% sure`
  return (
    <p
      data-linked-close
      className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900"
    >
      {link.outcome === 'LINKED' ? (
        <>
          Closed automatically because {ticket} closed about the same request ({evidence}). Reopen
          it if this is wrong.
        </>
      ) : (
        <>
          Closing this case also closed {ticket} about the same request ({evidence}).
        </>
      )}
    </p>
  )
}
