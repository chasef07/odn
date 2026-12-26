import Link from 'next/link'
import { StatusBadge } from '@/components/admin/StatusBadge'
import type { PanelOrder, PatientPanel as Panel } from '@/db/patient-panel'
import { chartHref } from '@/lib/admin-utils'
import { dateOnlyFromUtcDate, formatDateOnlyRange, formatInstantET, instantOf } from '@/lib/dates'
import { caseStatusLabel, SMS_STATUS_LABELS } from '@/lib/email-agent/labels'

export function PatientPanel({
  panel,
  caseId,
  chartEmail = null,
  issueId = null,
}: {
  panel: Panel
  caseId: string
  chartEmail?: string | null
  issueId?: string | null
}) {
  const otherCases = panel.openCases.filter((found) => found.id !== caseId)
  const match = panel.possibleMatch
  return (
    <section aria-label="Patient" className="flex flex-col gap-4 rounded-xl border bg-white p-4">
      {panel.email.toLowerCase() !== chartEmail?.toLowerCase() && (
        <div>
          <h2 className="mb-1 text-sm font-semibold">Patient</h2>
          <p className="text-sm break-all">{panel.email}</p>
          {panel.phones.map((phone) => (
            <p key={phone} className="text-muted-foreground text-xs">
              Phone: {phone}
            </p>
          ))}
        </div>
      )}

      <div>
        <h3 className="mb-1 text-sm font-semibold">Orders</h3>
        {panel.orders.length === 0 ? (
          <p className="text-muted-foreground text-xs">No orders under this email.</p>
        ) : (
          <OrderList orders={panel.orders} email={panel.email} issueId={issueId} />
        )}
      </div>

      <div>
        <h3 className="mb-1 text-sm font-semibold">Other open tickets</h3>
        {otherCases.length === 0 && panel.openSmsTickets.length === 0 ? (
          <p className="text-muted-foreground text-xs">None.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-xs">
            {otherCases.map((found) => (
              <li key={found.id}>
                <Link href={`/admin/cases/${found.id}`} className="underline">
                  Email · {caseStatusLabel(found.status, found.decisions)}
                </Link>{' '}
                <span className="text-muted-foreground">
                  opened {formatInstantET(instantOf(found.createdAt), { includeYear: false })}
                </span>
              </li>
            ))}
            {panel.openSmsTickets.map((ticket) => (
              <li key={ticket.id}>
                <Link href={`/admin/support/${ticket.id}`} className="underline">
                  Text · {SMS_STATUS_LABELS[ticket.status]}
                </Link>{' '}
                <span className="text-muted-foreground">
                  opened {formatInstantET(instantOf(ticket.createdAt), { includeYear: false })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {match.orders.length > 0 && (
        <details aria-label="Possible match" className="rounded-md border border-dashed p-2">
          <summary className="text-muted-foreground cursor-pointer text-xs font-semibold">
            Possible match: same name and date of birth ({match.orders.length})
          </summary>
          <p className="text-muted-foreground mt-2 text-xs">
            Not confirmed. Orders under other emails with the same patient name and date of birth.
          </p>
          <ul className="mt-1 flex flex-col gap-0.5 text-xs">
            {match.emails.map((email) => (
              <li key={email} className="break-all">
                {email}
              </li>
            ))}
          </ul>
          <div className="mt-2">
            <OrderList orders={match.orders} email={panel.email} issueId={issueId} />
          </div>
        </details>
      )}
    </section>
  )
}

function OrderList({
  orders,
  email,
  issueId,
}: {
  orders: PanelOrder[]
  email: string
  issueId: string | null
}) {
  return (
    <ul className="flex flex-col gap-2 text-xs">
      {orders.map((order) => (
        <li key={order.id} className="flex flex-wrap items-center gap-2">
          <Link href={chartHref(order.id, issueId)} className="font-mono underline">
            #{order.id.slice(0, 8).toUpperCase()}
          </Link>
          <StatusBadge status={order.status} size="sm" />
          <span className="text-muted-foreground">
            ordered {formatInstantET(instantOf(order.createdAt), { includeYear: false })} · off{' '}
            {formatDateOnlyRange(
              dateOnlyFromUtcDate(order.firstDayOff),
              dateOnlyFromUtcDate(order.lastDayOff)
            )}
          </span>
          {order.email.toLowerCase() !== email.toLowerCase() && (
            <span className="text-muted-foreground break-all">{order.email}</span>
          )}
        </li>
      ))}
    </ul>
  )
}
