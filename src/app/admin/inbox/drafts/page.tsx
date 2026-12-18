import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { AutoSendToggle } from '@/components/admin/inbox/AutoSendToggle'
import { listAutoSendOverrides } from '@/db/email-agent-auto-send'
import { requireAdminSession } from '@/lib/admin-session'
import { autoSendDefault } from '@/lib/email-agent/auto-send'
import { INTENT_TAGS } from '@/lib/email-agent/classify'
import { TAG_LABELS } from '@/lib/email-agent/labels'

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
        For each kind of email, choose whether the agent sends its reply on its own or saves a draft
        for you to Send. When a kind is in draft mode the agent also makes no change on its own (no
        resent or updated notes). Hand-offs, replies on a case you took over, and replies after
        someone on the team has written to the patient are always drafts. The safety message for an
        emergency always goes out at once, unless the agent is paused.
      </p>
      <ul className="divide-y rounded-lg border bg-white">
        {INTENT_TAGS.map((tag) => {
          const fallback = autoSendDefault(tag)
          return (
            <li key={tag} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span className="text-sm">
                {TAG_LABELS[tag]}
                <span className="text-muted-foreground ml-2 text-xs">
                  default: {fallback ? 'sends on its own' : 'draft'}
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
