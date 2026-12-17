import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { AutoSendToggle } from '@/components/admin/inbox/AutoSendToggle'
import { listAutoSendOverrides } from '@/db/email-agent-auto-send'
import { requireAdminSession } from '@/lib/admin-session'
import { autoSendDefault } from '@/lib/email-agent/auto-send'
import { INTENT_TAGS } from '@/lib/email-agent/classify'

export const dynamic = 'force-dynamic'

export default async function DraftModePage() {
  const admin = await requireAdminSession()
  const overrides = new Map(
    (await listAutoSendOverrides()).map((override) => [override.tag, override.autoSend])
  )

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin/inbox', label: 'Back to Inbox' }}>
      <h1 className="text-foreground mb-1 text-2xl font-bold">Draft mode</h1>
      <p className="text-muted-foreground mb-6 text-sm">
        Replies that answer or ask the patient go out at once for most tags. Tags in draft mode wait
        for you to Send. Replies queued for you, hand-offs and replies on a case you took over are
        always drafts; the emergency reply always goes out at once.
      </p>
      <ul className="divide-y rounded-lg border bg-white">
        {INTENT_TAGS.map((tag) => {
          const fallback = autoSendDefault(tag)
          return (
            <li key={tag} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span className="font-mono text-sm">
                {tag}
                <span className="text-muted-foreground ml-2 font-sans text-xs">
                  default: {fallback ? 'sends at once' : 'draft'}
                </span>
              </span>
              <AutoSendToggle tag={tag} autoSend={overrides.get(tag) ?? fallback} />
            </li>
          )
        })}
      </ul>
    </AdminPageShell>
  )
}
