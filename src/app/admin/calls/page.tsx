import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { Button } from '@/components/ui/button'
import { listVoiceCalls } from '@/db/voice-calls'
import { requireAdminSession } from '@/lib/admin-session'
import { formatClockDuration, formatDateOnly, formatTimeET, instantOf, todayET } from '@/lib/dates'
import { formatCallerPhone } from '@/lib/phone-utils'

export const dynamic = 'force-dynamic'

const CALLS_PER_PAGE = 25
const PAGE_NUMBER = /^[1-9]\d{0,5}$/

const HEADING =
  'px-2 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase sm:px-4'
const CELL = 'px-2 py-3 text-sm whitespace-nowrap text-gray-700 sm:px-4'

export default async function CallsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>
}) {
  const admin = await requireAdminSession()
  const requested = String((await searchParams).page)
  const page = PAGE_NUMBER.test(requested) ? Number(requested) : 1
  const { calls, total } = await listVoiceCalls({
    skip: (page - 1) * CALLS_PER_PAGE,
    take: CALLS_PER_PAGE,
  })
  const pages = Math.max(1, Math.ceil(total / CALLS_PER_PAGE))
  if (page > pages) redirect(`/admin/calls?page=${pages}`)

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin', label: 'Back to Dashboard' }}>
      <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Calls</h1>
      <p className="mt-1 mb-6 text-sm text-gray-500">
        Phone calls answered by Ava, the voice agent. {total} {total === 1 ? 'call' : 'calls'} so
        far.
      </p>

      {calls.length === 0 ? (
        <div className="rounded-lg border border-gray-200 bg-white p-8 text-center shadow-sm">
          <p className="font-medium text-gray-900">No calls yet</p>
          <p className="mt-1 text-sm text-gray-500">
            Each call appears here with its transcript after it ends.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className={HEADING}>Phone number</th>
                <th className={HEADING}>Date</th>
                <th className={`${HEADING} hidden sm:table-cell`}>Time</th>
                <th className={`${HEADING} text-right`}>Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {calls.map((call) => {
                const startedAt = instantOf(call.startedAt)
                return (
                  <tr key={call.id} className="relative hover:bg-gray-50">
                    <td className={CELL}>
                      <Link
                        href={`/admin/calls/${call.id}`}
                        className="font-medium text-gray-900 after:absolute after:inset-0"
                      >
                        {formatCallerPhone(call.callerPhone)}
                      </Link>
                    </td>
                    <td className={CELL}>
                      {formatDateOnly(todayET(startedAt), 'medium')}
                      <span className="block text-xs text-gray-500 sm:hidden">
                        {formatTimeET(startedAt)}
                      </span>
                    </td>
                    <td className={`${CELL} hidden sm:table-cell`}>{formatTimeET(startedAt)}</td>
                    <td className={`${CELL} text-right tabular-nums`}>
                      {formatClockDuration(call.startedAt, call.endedAt)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav aria-label="Call pages" className="mt-4 flex items-center justify-between">
          <PageLink page={page - 1} pages={pages} label="Previous" />
          <span className="text-sm text-gray-500">
            Page {page} of {pages}
          </span>
          <PageLink page={page + 1} pages={pages} label="Next" />
        </nav>
      )}
    </AdminPageShell>
  )
}

function PageLink({ page, pages, label }: { page: number; pages: number; label: string }) {
  if (page < 1 || page > pages) {
    return (
      <Button variant="outline" size="sm" disabled>
        {label}
      </Button>
    )
  }
  return (
    <Button variant="outline" size="sm" asChild>
      <Link href={`/admin/calls?page=${page}`}>{label}</Link>
    </Button>
  )
}
