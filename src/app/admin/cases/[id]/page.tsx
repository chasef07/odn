import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'

export const dynamic = 'force-dynamic'

export default async function SupportCasePage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminSession()
  const { id } = await params
  const supportCase = await findSupportCase(id)
  if (!supportCase) notFound()
  const [messages, requests] = await Promise.all([listCaseMessages(id), listCaseChangeRequests(id)])

  return (
    <AdminPageShell
      email={admin.email}
      back={{ href: '/admin/changes', label: 'Back to Changes for Review' }}
    >
      <h1 className="text-foreground mb-1 text-2xl font-bold">Support case</h1>
      <p className="text-muted-foreground mb-6 text-sm">
        {supportCase.patientEmail} · {supportCase.channel} · {supportCase.status} · opened{' '}
        {formatInstantET(instantOf(supportCase.createdAt))}
        {supportCase.submissionId && (
          <>
            {' · '}
            <Link href={`/admin/search/${supportCase.submissionId}`} className="underline">
              Submission
            </Link>
          </>
        )}
      </p>

      <ol className="mb-8 flex flex-col gap-3">
        {messages.map((message) => (
          <li
            key={message.id}
            className={`rounded-lg border p-4 shadow-sm ${
              message.direction === 'INBOUND' ? 'bg-white' : 'bg-blue-50'
            }`}
          >
            <div className="text-muted-foreground mb-1 flex flex-wrap gap-2 text-xs">
              <span className="font-medium">
                {message.direction === 'INBOUND' ? 'Patient' : 'Agent'}
              </span>
              <span>{message.from}</span>
              <span>{formatInstantET(instantOf(message.sentAt))}</span>
            </div>
            <p className="mb-1 text-sm font-medium">{message.subject}</p>
            <p className="text-sm whitespace-pre-wrap">{message.body}</p>
            {message.outcome !== null && (
              <details className="mt-3">
                <summary className="cursor-pointer text-xs font-medium">Turn outcome</summary>
                <pre className="mt-2 overflow-x-auto rounded bg-gray-50 p-2 text-xs">
                  {JSON.stringify(message.outcome, null, 2)}
                </pre>
              </details>
            )}
          </li>
        ))}
      </ol>

      <h2 className="mb-3 text-lg font-semibold">Change requests ({requests.length})</h2>
      <ul className="flex flex-col gap-2 text-sm">
        {requests.map((request) => (
          <li key={request.id} className="rounded border bg-white p-3">
            <span className="font-medium">{request.kind}</span> · {request.status} ·{' '}
            {request.summary} · {request.reason}
            {request.decidedBy && ` · decided by ${request.decidedBy}`}
          </li>
        ))}
      </ul>
    </AdminPageShell>
  )
}
