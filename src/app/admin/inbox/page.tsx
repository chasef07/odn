import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { ActionButton } from '@/components/admin/inbox/ActionButton'
import { InboxMetricsStrip, type InboxWindow } from '@/components/admin/inbox/InboxMetricsStrip'
import { listKnowledgeGaps } from '@/db/knowledge-gaps'
import {
  closedMetrics,
  countClosedCases,
  listActiveCases,
  listClosedCases,
  tagVolume,
  type InboxCase,
} from '@/db/support-inbox'
import type { KnowledgeGap } from '@/db/types'
import { resolveGap } from '@/app/admin/cases/actions'
import { requireAdminSession } from '@/lib/admin-session'
import {
  addDays,
  atHourET,
  formatElapsed,
  formatInstantET,
  instantOf,
  now,
  todayET,
} from '@/lib/dates'
import {
  bucketActive,
  caseTag,
  handOffReason,
  INBOX_TABS,
  isUrgent,
  lastAgentAction,
  parseTab,
  TAB_LABELS,
  waitingSince,
  type InboxTab,
} from '@/lib/email-agent/inbox'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<{ tab?: string; q?: string; window?: string }>

export default async function InboxPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requireAdminSession()
  const params = await searchParams
  const tab = parseTab(params.tab)
  const search = params.q?.trim() ?? ''
  const window: InboxWindow = params.window === '7d' ? '7d' : 'today'
  const at = now()
  const today = todayET(at)
  const since = atHourET(window === '7d' ? addDays(today, -6) : today, 0)

  const [active, everyActive, closed, closedCount, gaps, closedStats, volume] = await Promise.all([
    listActiveCases(search),
    search ? listActiveCases('') : null,
    tab === 'closed' ? listClosedCases(search) : Promise.resolve([]),
    countClosedCases(search),
    listKnowledgeGaps(),
    closedMetrics(since),
    tagVolume(since),
  ])
  const buckets = bucketActive(active)
  const counts: Record<InboxTab, number> = {
    jason: buckets.jason.length,
    flagged: buckets.flagged.length,
    patient: buckets.patient.length,
    open: buckets.open.length,
    closed: closedCount,
    gaps: gaps.length,
  }
  const overall = everyActive ? bucketActive(everyActive) : buckets
  const oldest = overall.jason.map(waitingSince).sort((a, b) => a.getTime() - b.getTime())[0]
  const hrefFor = (change: Record<string, string>) =>
    `/admin/inbox?${new URLSearchParams({ tab, window, ...(search && { q: search }), ...change })}`

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin', label: 'Back to Dashboard' }}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-foreground text-2xl font-bold">Inbox</h1>
        <div className="flex gap-4 text-sm">
          <Link href="/admin/changes" className="underline">
            Changes for Review
          </Link>
          <Link href="/admin/inbox/drafts" className="underline">
            Draft mode
          </Link>
        </div>
      </div>

      <InboxMetricsStrip
        window={window}
        windowHrefs={{ today: hrefFor({ window: 'today' }), '7d': hrefFor({ window: '7d' }) }}
        closed={closedStats}
        open={(everyActive ?? active).length}
        waitingOnJason={overall.jason.length}
        oldestWait={oldest ? formatElapsed(oldest, at) : null}
        volume={volume}
      />

      <form action="/admin/inbox" className="mb-4 flex gap-2">
        <input type="hidden" name="tab" value={tab} />
        <input type="hidden" name="window" value={window} />
        <input
          name="q"
          defaultValue={search}
          aria-label="Search by email or reference"
          placeholder="Search by email or reference"
          className="w-full rounded-md border bg-white px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-md border bg-white px-3 py-2 text-sm">
          Search
        </button>
      </form>

      <nav aria-label="Inbox tabs" className="mb-4 flex gap-1 overflow-x-auto border-b">
        {INBOX_TABS.map((value) => (
          <Link
            key={value}
            href={hrefFor({ tab: value })}
            aria-current={value === tab ? 'page' : undefined}
            className={`shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
              value === tab
                ? 'border-primary text-foreground font-semibold'
                : 'text-muted-foreground border-transparent'
            }`}
          >
            {TAB_LABELS[value]} <span className="text-xs">({counts[value]})</span>
          </Link>
        ))}
      </nav>

      {tab === 'gaps' ? (
        <GapList gaps={gaps} />
      ) : (
        <CaseList
          cases={tab === 'closed' ? closed : buckets[tab]}
          at={at}
          showReason={tab === 'jason' || tab === 'flagged'}
        />
      )}
      {tab === 'closed' && closedCount > closed.length && (
        <p className="text-muted-foreground mt-3 text-sm">
          Showing the latest {closed.length} of {closedCount}. Search to find older cases.
        </p>
      )}
    </AdminPageShell>
  )
}

function CaseList({
  cases,
  at,
  showReason,
}: {
  cases: InboxCase[]
  at: Date
  showReason: boolean
}) {
  if (cases.length === 0) return <p className="text-muted-foreground text-sm">Nothing here.</p>
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-white">
      {cases.map((found) => {
        const reason = handOffReason(found)
        return (
          <li key={found.id}>
            <Link
              href={`/admin/cases/${found.id}`}
              className="flex flex-col gap-1 p-3 hover:bg-gray-50 sm:flex-row sm:items-start sm:gap-4"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {isUrgent(found) && (
                    <span className="rounded bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white">
                      URGENT
                    </span>
                  )}
                  <span className="truncate font-medium">{found.patientEmail}</span>
                  {caseTag(found) && (
                    <span className="bg-primary/10 text-primary rounded px-1.5 py-0.5 text-xs">
                      {caseTag(found)}
                    </span>
                  )}
                  {found.draftedAt && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
                      Draft to send
                    </span>
                  )}
                  {found.undecided > 0 && (
                    <span className="rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-900">
                      {found.undecided} open request{found.undecided === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
                <p className="text-muted-foreground truncate text-sm">
                  {found.lastDirection === 'INBOUND' ? 'Patient: ' : 'Us: '}
                  {found.lastBody ?? 'No messages'}
                </p>
                <p className="text-xs text-gray-600">
                  {lastAgentAction(found)}
                  {showReason && reason && !lastAgentAction(found).includes(reason)
                    ? ` · ${reason}`
                    : ''}
                </p>
              </div>
              <div className="text-muted-foreground shrink-0 text-xs sm:text-right">
                {found.status === 'CLOSED' && found.closedAt ? (
                  <p>closed {formatInstantET(instantOf(found.closedAt), { includeYear: false })}</p>
                ) : (
                  <p>waiting {formatElapsed(waitingSince(found), at)}</p>
                )}
                <p>opened {formatElapsed(found.createdAt, at)} ago</p>
              </div>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function GapList({ gaps }: { gaps: KnowledgeGap[] }) {
  return (
    <section>
      <p className="text-muted-foreground mb-3 text-sm">
        Questions the knowledge base could not answer. Add the answer to the knowledge base, then
        mark the gap resolved.
      </p>
      {gaps.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing here.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {gaps.map((gap) => (
            <li key={gap.id} className="rounded-lg border bg-white p-4 shadow-sm">
              <p className="text-muted-foreground mb-1 text-xs">
                {formatInstantET(instantOf(gap.createdAt))}
              </p>
              <p className="mb-2 whitespace-pre-wrap">{gap.question}</p>
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <Link href={`/admin/cases/${gap.caseId}`} className="underline">
                  Case
                </Link>
                <ActionButton label="Mark resolved" action={resolveGap.bind(null, gap.id)} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
