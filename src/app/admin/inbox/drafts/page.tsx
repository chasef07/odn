import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { AutoSendToggle } from '@/components/admin/inbox/AutoSendToggle'
import { listAutoSendTags } from '@/db/email-agent-auto-send'
import { requireAdminSession } from '@/lib/admin-session'
import { INTENT_TAGS } from '@/lib/email-agent/classify'

export const dynamic = 'force-dynamic'

export default async function DraftModePage() {
  const admin = await requireAdminSession()
  const autoSend = new Set(await listAutoSendTags())

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin/inbox', label: 'Back to Inbox' }}>
      <h1 className="text-foreground mb-1 text-2xl font-bold">Draft mode</h1>
      <p className="text-muted-foreground mb-6 text-sm">
        With draft mode on, the agent saves its reply on the case and waits for you to Send it. Turn
        it off for a tag once you trust the agent with it. Replies on a case you took over are
        always drafts; the emergency reply always goes out at once.
      </p>
      <ul className="divide-y rounded-lg border bg-white">
        {INTENT_TAGS.map((tag) => (
          <li key={tag} className="flex items-center justify-between gap-4 p-3">
            <span className="font-mono text-sm">{tag}</span>
            <AutoSendToggle tag={tag} autoSend={autoSend.has(tag)} />
          </li>
        ))}
      </ul>
    </AdminPageShell>
  )
}
