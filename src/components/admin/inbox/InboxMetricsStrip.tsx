import Link from 'next/link'
import type { ClosedMetrics, TagVolume } from '@/db/support-inbox'
import { formatSeconds } from '@/lib/dates'
import { tagLabel } from '@/lib/email-agent/labels'

export type InboxWindow = 'today' | '7d'

const WINDOW_LABELS: Record<InboxWindow, string> = { today: 'Today', '7d': 'Last 7 days' }

const WINDOW_PHRASES: Record<InboxWindow, string> = { today: 'today', '7d': 'in the last 7 days' }

function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-lg border bg-white p-3">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      {detail && <p className="text-muted-foreground text-xs">{detail}</p>}
    </div>
  )
}

export function InboxMetricsStrip({
  window,
  windowHrefs,
  closed,
  open,
  waitingOnJason,
  oldestWait,
  volume,
}: {
  window: InboxWindow
  windowHrefs: Record<InboxWindow, string>
  closed: ClosedMetrics
  open: number
  waitingOnJason: number
  oldestWait: string | null
  volume: TagVolume[]
}) {
  return (
    <section aria-label="Inbox metrics" className="mb-6">
      <div className="mb-2 flex gap-3 text-sm">
        {(Object.keys(WINDOW_LABELS) as InboxWindow[]).map((value) => (
          <Link
            key={value}
            href={windowHrefs[value]}
            aria-current={value === window ? 'true' : undefined}
            className={value === window ? 'font-semibold underline' : 'text-muted-foreground'}
          >
            {WINDOW_LABELS[value]}
          </Link>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile
          label="Closed by the agent alone"
          value={`${closed.closedByAgent} of ${closed.closed}`}
          detail={`cases closed ${WINDOW_PHRASES[window]} with no decision or team reply`}
        />
        <Tile label="Open cases" value={String(open)} />
        <Tile
          label="Waiting on Jason"
          value={String(waitingOnJason)}
          detail={oldestWait ? `oldest ${oldestWait}` : 'none waiting'}
        />
        <Tile
          label="Median time to close"
          value={
            closed.medianCloseSeconds === null ? '–' : formatSeconds(closed.medianCloseSeconds)
          }
        />
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        Emails by topic:{' '}
        {volume.length === 0
          ? 'none'
          : volume.map((entry) => `${tagLabel(entry.tag) ?? 'Other'} ${entry.turns}`).join(' · ')}
      </p>
    </section>
  )
}
