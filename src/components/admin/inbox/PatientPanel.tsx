import Link from 'next/link'
import { StatusBadge } from '@/components/admin/StatusBadge'
import type { PatientPanel as Panel } from '@/db/patient-panel'
import { dateOnlyFromUtcDate, formatDateOnlyRange, formatInstantET, instantOf } from '@/lib/dates'
import { CASE_STATUS_LABELS, SMS_STATUS_LABELS } from '@/lib/email-agent/labels'

export function PatientPanel({ panel, caseId }: { panel: Panel; caseId: string }) {
  const otherCases = panel.openCases.filter((found) => found.id !== caseId)
  return (
    <section aria-label="Patient" className="flex flex-col gap-4 rounded-xl border bg-white p-4">
      <div>
        <h2 className="mb-1 text-sm font-semibold">Patient</h2>
        <p className="text-sm break-all">{panel.email}</p>
        {panel.otherEmails.map((email) => (
          <p key={email} className="text-muted-foreground text-xs break-all">
            Also: {email}
          </p>
        ))}
        {panel.phones.map((phone) => (
          <p key={phone} className="text-muted-foreground text-xs">
            Phone: {phone}
          </p>
        ))}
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
                  Email · {CASE_STATUS_LABELS[found.status]}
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

      <div>
        <h3 className="mb-1 text-sm font-semibold">Orders</h3>
        {panel.orders.length === 0 ? (
          <p className="text-muted-foreground text-xs">No orders under this patient.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-xs">
            {panel.orders.map((order) => (
              <li key={order.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/admin/search/${order.id}`} className="font-mono underline">
                  #{order.id.slice(0, 8).toUpperCase()}
                </Link>
                <StatusBadge status={order.status} size="sm" />
                <span className="text-muted-foreground">
                  {formatDateOnlyRange(
                    dateOnlyFromUtcDate(order.firstDayOff),
                    dateOnlyFromUtcDate(order.lastDayOff)
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
