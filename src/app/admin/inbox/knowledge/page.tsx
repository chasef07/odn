import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { KnowledgeEntryEditor } from '@/components/admin/inbox/KnowledgeEntryEditor'
import { listKnowledgeEntries } from '@/db/knowledge-entries'
import { requireAdminSession } from '@/lib/admin-session'
import { formatInstantET, instantOf } from '@/lib/dates'
import { KNOWLEDGE_BASE } from '@/lib/email-agent/knowledge-base'

export const dynamic = 'force-dynamic'

export default async function KnowledgeBasePage() {
  const admin = await requireAdminSession()
  const entries = await listKnowledgeEntries()

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin/inbox', label: 'Back to Inbox' }}>
      <h1 className="text-foreground mb-1 text-2xl font-bold">Knowledge base</h1>
      <p className="text-muted-foreground mb-6 text-sm">
        The agent answers questions only from these entries. Answering a knowledge gap adds one
        here. Turn an entry off to stop the agent using it.
      </p>
      <h2 className="mb-2 text-lg font-semibold">Added by you ({entries.length})</h2>
      {entries.length === 0 ? (
        <p className="text-muted-foreground mb-6 text-sm">
          None yet. Answer a knowledge gap in the Inbox to add one.
        </p>
      ) : (
        <ul className="mb-8 flex flex-col gap-3">
          {entries.map((entry) => (
            <li key={entry.id} className="rounded-lg border bg-white p-4 shadow-sm">
              <p className="text-muted-foreground mb-2 text-xs">
                {entry.createdBy} · added {formatInstantET(instantOf(entry.createdAt))}
                {entry.enabled ? '' : ' · off'}
              </p>
              <KnowledgeEntryEditor
                id={entry.id}
                question={entry.question}
                answer={entry.answer}
                enabled={entry.enabled}
              />
            </li>
          ))}
        </ul>
      )}
      <h2 className="mb-2 text-lg font-semibold">Built in ({KNOWLEDGE_BASE.length})</h2>
      <ul className="divide-y rounded-lg border bg-white">
        {KNOWLEDGE_BASE.map((entry) => (
          <li key={entry.id} className="p-3 text-sm">
            <p className="font-medium">{entry.question}</p>
            <p className="text-muted-foreground">{entry.answer}</p>
          </li>
        ))}
      </ul>
    </AdminPageShell>
  )
}
