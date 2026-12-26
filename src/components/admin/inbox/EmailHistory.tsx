import Link from 'next/link'
import { MessageItem } from '@/components/admin/inbox/CaseConversation'
import { DecidedRequests } from '@/components/admin/inbox/DecidedRequests'
import { HISTORY_CASES, listOrderEmailCases, type HistoryCase } from '@/db/email-history'
import { isDoctorDecision } from '@/lib/email-agent/decisions'
import { caseStatusLabel } from '@/lib/email-agent/labels'
import { listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import { formatInstantET, instantOf } from '@/lib/dates'

async function withContents(found: HistoryCase) {
  const [messages, requests] = await Promise.all([
    listCaseMessages(found.id),
    listCaseChangeRequests(found.id),
  ])
  return { found, messages, requests }
}

export async function EmailHistory({ order }: { order: { id: string; email: string } }) {
  const cases = await Promise.all((await listOrderEmailCases(order)).map(withContents))
  return (
    <section aria-label="Email history" className="mt-6 rounded-lg border bg-white p-4 shadow-sm">
      <h2 className="mb-2 text-lg font-semibold">Email history</h2>
      {cases.length === 0 && (
        <p className="text-muted-foreground text-sm">No support emails from this patient.</p>
      )}
      {cases.length === HISTORY_CASES && (
        <p className="text-muted-foreground mb-2 text-sm">Newest {HISTORY_CASES} cases.</p>
      )}
      <div className="flex flex-col gap-2">
        {cases.map(({ found, messages, requests }) => {
          const waiting = requests.filter(
            (request) => request.status === 'PENDING' && isDoctorDecision(request.kind)
          ).length
          return (
            <details key={found.id} className="rounded-md border p-3">
              <summary className="cursor-pointer text-sm">
                <span className="font-medium">
                  {messages[0]?.subject || 'No subject'} ·{' '}
                  {formatInstantET(instantOf(found.createdAt))}
                </span>{' '}
                <span className="text-muted-foreground">
                  {caseStatusLabel(found.status, waiting)} · {messages.length}{' '}
                  {messages.length === 1 ? 'email' : 'emails'}
                </span>
                {!found.aboutOrder && (
                  <span className="ml-1 text-amber-800">
                    Same email address, not linked to this order
                  </span>
                )}
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                <DecidedRequests requests={requests} />
                <ol className="flex flex-col gap-3">
                  {messages.map((message) => (
                    <MessageItem key={message.id} message={message} />
                  ))}
                </ol>
                <Link href={`/admin/cases/${found.id}`} className="text-sm underline">
                  Open this case
                </Link>
              </div>
            </details>
          )
        })}
      </div>
    </section>
  )
}
