import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { CaseConversation } from '@/components/admin/inbox/CaseConversation'
import { ChangeRequestCallout } from '@/components/admin/inbox/ChangeRequestCallout'
import { listSupportIssues, notesFor } from '@/components/admin/inbox/notes'
import { PatientChartSection } from '@/components/admin/inbox/PatientChartSection'
import { PatientPanel } from '@/components/admin/inbox/PatientPanel'
import { UnsentDecisionReply } from '@/components/admin/inbox/UnsentDecisionReply'
import { Button } from '@/components/ui/button'
import { loadPatientPanel } from '@/db/patient-panel'
import { isUndecided } from '@/db/support-case-lifecycle'
import {
  findChangeRequest,
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
} from '@/db/support-cases'
import { requireAdminSession } from '@/lib/admin-session'
import { REQUEST_KIND_LABELS } from '@/lib/email-agent/labels'

export const dynamic = 'force-dynamic'

const REVIEW_PATH = '/admin/changes/review'

export default async function ReviewSupportIssuePage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>
}) {
  const admin = await requireAdminSession()
  const { id } = await searchParams
  const issues = await listSupportIssues()
  const found = issues.findIndex((issue) => issue.id === id)
  if (id && found === -1) return decidedIssue(id, issues[0] ?? null, admin.email)
  const index = Math.max(0, found)
  const issue = issues.at(index)

  if (!issue) {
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

  const next = issues.at(index + 1) ?? (index > 0 ? issues[0] : null)
  const [notes, messages, supportCase, onCase] = await Promise.all([
    notesFor([issue]),
    listCaseMessages(issue.caseId),
    findSupportCase(issue.caseId),
    listCaseChangeRequests(issue.caseId),
  ])
  const note = notes.get(issue.submissionId ?? '') ?? null
  const latest = messages.findLast((message) => message.direction === 'INBOUND') ?? null
  const panel = supportCase
    ? await loadPatientPanel(supportCase.patientEmail, supportCase.submissionId)
    : null
  const decided = onCase.filter((other) => !isUndecided(other.status))

  return (
    <AdminPageShell
      email={admin.email}
      back={{ href: '/admin/changes', label: 'Back to Customer support issues' }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-blue-600">
          Customer support issue {index + 1} of {issues.length}
        </h1>
        {next && (
          <Link href={`${REVIEW_PATH}?id=${next.id}`} className="text-sm underline">
            Skip to next
          </Link>
        )}
      </div>
      <div className="mb-6">
        <ChangeRequestCallout
          request={issue}
          note={note}
          message={latest}
          nextHref={next ? `${REVIEW_PATH}?id=${next.id}` : REVIEW_PATH}
        />
      </div>
      {supportCase && <UnsentDecisionReply supportCase={supportCase} />}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {note && <PatientChartSection submission={note} />}
          <CaseConversation
            title="Rest of the conversation"
            messages={messages.filter((message) => message !== latest)}
          />
        </div>
        {(panel || decided.length > 0) && (
          <aside className="flex flex-col gap-4">
            {panel && <PatientPanel panel={panel} caseId={issue.caseId} chartEmail={note?.email} />}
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
        )}
      </div>
    </AdminPageShell>
  )
}

async function decidedIssue(id: string, next: { id: string } | null, email: string) {
  const request = await findChangeRequest(id)
  const [supportCase, onCase, messages, notes] = request
    ? await Promise.all([
        findSupportCase(request.caseId),
        listCaseChangeRequests(request.caseId),
        listCaseMessages(request.caseId),
        notesFor([request]),
      ])
    : [null, [], [], new Map()]
  const note = request?.submissionId ? (notes.get(request.submissionId) ?? null) : null
  const stillOpen = onCase.filter((other) => other.id !== id && isUndecided(other.status))
  return (
    <AdminPageShell
      email={email}
      back={{ href: '/admin/changes', label: 'Back to Customer support issues' }}
    >
      <h1 className="mb-2 text-2xl font-bold">
        {request ? 'This issue is decided' : 'This issue was not found'}
      </h1>
      {request && (
        <p className="text-muted-foreground mb-4 text-sm">
          {request.summary}: {request.status.toLowerCase().replace('_', ' ')}
          {request.decidedBy && ` by ${request.decidedBy}`}
        </p>
      )}
      {supportCase && <UnsentDecisionReply supportCase={supportCase} />}
      {stillOpen.length > 0 && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm"
        >
          <p className="font-medium">Still open on this case</p>
          <ul className="mt-1 list-disc pl-5">
            {stillOpen.map((other) => (
              <li key={other.id}>
                <Link href={`${REVIEW_PATH}?id=${other.id}`} className="underline">
                  {other.summary}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mb-6 flex flex-wrap gap-4 text-sm">
        {next ? (
          <Link href={`${REVIEW_PATH}?id=${next.id}`} className="underline">
            Next issue
          </Link>
        ) : (
          <span className="text-muted-foreground">No issues left to decide</span>
        )}
      </div>
      <div className="flex flex-col gap-6">
        {note && <PatientChartSection submission={note} />}
        <CaseConversation messages={messages} />
      </div>
    </AdminPageShell>
  )
}
