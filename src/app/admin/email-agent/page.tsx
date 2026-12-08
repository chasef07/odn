import Link from 'next/link'
import { notFound } from 'next/navigation'
import { EmailAgentChat } from '@/components/admin/EmailAgentChat'
import { PlaygroundShell } from '@/components/admin/PlaygroundShell'
import { requireAdminSession } from '@/lib/admin-session'
import { env } from '@/lib/env'

export const dynamic = 'force-dynamic'

export default async function EmailAgentPlaygroundPage() {
  const admin = await requireAdminSession()
  if (!env.EMAIL_AGENT_PLAYGROUND) notFound()

  return (
    <PlaygroundShell
      adminEmail={admin.email}
      title="Email agent chat"
      intro="Write as the patient and watch what the agent does. Patient email is recorded on the case, never sent."
      nav={<Link href="/admin/email-agent/scenarios">Scenarios per tag →</Link>}
    >
      <EmailAgentChat liveAllowed={env.EMAIL_AGENT_PLAYGROUND_LIVE} />
    </PlaygroundShell>
  )
}
