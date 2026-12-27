import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { flagViews, onWholeCase } from '@/components/admin/inbox/agent-flags'
import { CaseConversation } from '@/components/admin/inbox/CaseConversation'
import { CaseDecisions } from '@/components/admin/inbox/CaseDecisions'
import { CaseReplyBox } from '@/components/admin/inbox/CaseReplyBox'
import { DecidedRequests } from '@/components/admin/inbox/DecidedRequests'
import { DecisionNotices } from '@/components/admin/inbox/DecisionNotices'
import { FlagAgent } from '@/components/admin/inbox/FlagAgent'
import { listCaseIssues, notesFor, ordersOf, type CaseIssues } from '@/components/admin/inbox/notes'
import { MarkHandledButton } from '@/components/admin/inbox/MarkHandledButton'
import { PatientChartSection } from '@/components/admin/inbox/PatientChartSection'
import { PatientPanel } from '@/components/admin/inbox/PatientPanel'
import { UnsentDecisionReply } from '@/components/admin/inbox/UnsentDecisionReply'
import { Button } from '@/components/ui/button'
import { listCaseFlags } from '@/db/agent-reply-flags'
import { loadPatientPanel } from '@/db/patient-panel'
import { isUndecided } from '@/db/support-case-lifecycle'
import {
  findChangeRequest,
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
} from '@/db/support-cases'
import type { ChangeRequest } from '@/db/types'
import { requireAdminSession } from '@/lib/admin-session'
import { replySubject } from '@/lib/email-agent/cases'

export const dynamic = 'force-dynamic'

const REVIEW_PATH = '/admin/changes/review'

function reviewHref(id: string | undefined): string {
  return id ? `${REVIEW_PATH}?id=${id}` : REVIEW_PATH
}

function decidedText(request: ChangeRequest): string {
  return `${request.summary}: ${request.status.toLowerCase().replace('_', ' ')}${
    request.decidedBy ? ` by ${request.decidedBy}` : ''
  }`
}

async function afterDecision(cases: CaseIssues[], after: string, next: string | undefined) {
  const decided = await findChangeRequest(after)
  const same = cases.find((found) => found.caseId === decided?.caseId)
  const following = cases.find((found) => found.requests.some((request) => request.id === next))
  return reviewHref((same ?? following)?.requests[0].id)
}

export default async function ReviewSupportIssuePage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; after?: string; next?: string }>
}) {
  const admin = await requireAdminSession()
  const { id, after, next: planned } = await searchParams
  const cases = await listCaseIssues()
  if (after) redirect(await afterDecision(cases, after, planned))
  if (!id && cases.length > 0) redirect(reviewHref(cases[0].requests[0].id))

  const holds = (issue: string) =>
    cases.findIndex((found) => found.requests.some((request) => request.id === issue))
  const chosen = id && holds(id) === -1 ? await findChangeRequest(id) : null
  const found = !id
    ? 0
    : holds(id) !== -1
      ? holds(id)
      : cases.findIndex((other) => other.caseId === chosen?.caseId)
  if (id && found === -1) return decidedIssue(id, chosen, cases.at(0)?.requests[0].id, admin.email)
  const current = cases.at(found)

  if (!current) {
    return (
      <AdminPageShell email={admin.email} back={{ href: '/admin', label: 'Back to Dashboard' }}>
        <div className="rounded-lg border border-gray-200 bg-white py-16 text-center">
          <h1 className="mb-2 text-2xl font-bold">All customer support issues are decided</h1>
          <p className="text-muted-foreground mb-6">New ones will appear here as patients write</p>
          <Link href="/admin">
            <Button>Back to Dashboard</Button>
          </Link>
        </div>
      </AdminPageShell>
    )
  }

  const { caseId } = current
  const nextId = (cases.at(found + 1) ?? (found > 0 ? cases[0] : null))?.requests[0].id
  const [supportCase, onCase, messages, caseFlags] = await Promise.all([
    findSupportCase(caseId),
    listCaseChangeRequests(caseId),
    listCaseMessages(caseId),
    listCaseFlags(caseId),
  ])
  const flags = flagViews(caseFlags, admin.email)
  if (!supportCase) throw new Error(`Support case ${caseId} was not found`)
  const undecided = onCase.filter((request) => isUndecided(request.status))
  const [orders, panel] = await Promise.all([
    notesFor(undecided),
    loadPatientPanel(supportCase.patientEmail, supportCase.submissionId),
  ])
  const afterHref = (request: ChangeRequest) =>
    `${REVIEW_PATH}?after=${request.id}${nextId ? `&next=${nextId}` : ''}`
  const emailed = await ordersOf(supportCase, onCase, panel)

  return (
    <AdminPageShell
      wide
      email={admin.email}
      back={{ href: '/admin/changes', label: 'Back to Customer support issues' }}
    >
      <DecisionNotices key={caseId}>
        <div className="mb-4">
          <div className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="text-2xl font-bold text-blue-600">
              Case {found + 1} of {cases.length}
            </h1>
            <FlagAgent caseId={caseId} messageId={null} flags={flags.filter(onWholeCase)} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
            <p className="text-muted-foreground min-w-0 break-all">
              {supportCase.patientEmail}
              {undecided.length > 1 && ` · ${undecided.length} requests to decide`}
            </p>
            <div className="flex shrink-0 items-center gap-4">
              <MarkHandledButton
                caseId={caseId}
                seen={{
                  requests: undecided.map(({ id, status, submissionId }) => ({
                    id,
                    status,
                    submissionId,
                  })),
                  orders: [...orders.values()].map((order) => ({
                    id: order.id,
                    updatedAt: order.updatedAt.toISOString(),
                  })),
                  lastInboundId:
                    messages.findLast((message) => message.direction === 'INBOUND')?.id ?? null,
                }}
                nextHref={afterHref(undecided[0])}
              />
              {nextId && (
                <Link href={reviewHref(nextId)} className="underline">
                  Skip to next case
                </Link>
              )}
            </div>
          </div>
        </div>
        {chosen && (
          <p role="status" className="mb-4 rounded-md border bg-white p-3 text-sm">
            {isUndecided(chosen.status) ? 'Waiting on the patient' : 'Already decided'}:{' '}
            {decidedText(chosen)}. This case still has something open.
          </p>
        )}
        <UnsentDecisionReply supportCase={supportCase} />
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <div key={`thread-${caseId}`} className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-4">
            <CaseConversation messages={messages} orders={emailed} flags={flags} />
            <CaseReplyBox
              caseId={caseId}
              subject={replySubject(messages[0]?.subject ?? '')}
              keepsOpen
            />
          </div>
          <div key={caseId} className="flex min-w-0 flex-col gap-6">
            <section aria-label="Decisions">
              <CaseDecisions
                requests={undecided}
                orders={orders}
                messages={messages}
                panel={panel}
                nextHref={afterHref}
              />
            </section>
            <PatientPanel panel={panel} caseId={caseId} issueId={undecided[0].id} />
            <DecidedRequests requests={onCase} />
          </div>
        </div>
      </DecisionNotices>
    </AdminPageShell>
  )
}

async function decidedIssue(
  id: string,
  request: ChangeRequest | null,
  nextId: string | undefined,
  email: string
) {
  const [supportCase, onCase, messages, notes, caseFlags] = request
    ? await Promise.all([
        findSupportCase(request.caseId),
        listCaseChangeRequests(request.caseId),
        listCaseMessages(request.caseId),
        notesFor([request]),
        listCaseFlags(request.caseId),
      ])
    : [null, [], [], new Map(), []]
  const flags = flagViews(caseFlags, email)
  const note = request?.submissionId ? (notes.get(request.submissionId) ?? null) : null
  const waiting = onCase.filter((other) => other.id !== id && isUndecided(other.status))
  return (
    <AdminPageShell
      wide
      email={email}
      back={{ href: '/admin/changes', label: 'Back to Customer support issues' }}
    >
      <DecisionNotices key={request?.caseId}>
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="text-2xl font-bold">
            {!request
              ? 'This issue was not found'
              : request.status === 'NEEDS_INFO'
                ? 'Waiting on the patient'
                : 'This issue is decided'}
          </h1>
          {request && (
            <FlagAgent caseId={request.caseId} messageId={null} flags={flags.filter(onWholeCase)} />
          )}
        </div>
        <p className="text-muted-foreground mb-4 text-sm">
          {request
            ? decidedText(request)
            : 'If the patient corrected their request, the new one is in the list.'}
        </p>
        {supportCase && <UnsentDecisionReply supportCase={supportCase} />}
        {waiting.length > 0 && (
          <div className="mb-4 rounded-md border bg-white p-3 text-sm">
            <p className="font-medium">Waiting on the patient on this case</p>
            <ul className="mt-1 list-disc pl-5">
              {waiting.map((other) => (
                <li key={other.id}>{other.summary}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="mb-6 flex flex-wrap gap-4 text-sm">
          {nextId ? (
            <Link href={reviewHref(nextId)} className="underline">
              Next case
            </Link>
          ) : (
            <span className="text-muted-foreground">No issues left to decide</span>
          )}
        </div>
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <CaseConversation messages={messages} orders={note ? [note] : []} flags={flags} />
          {note && <PatientChartSection submission={note} issueId={id} />}
        </div>
      </DecisionNotices>
    </AdminPageShell>
  )
}
