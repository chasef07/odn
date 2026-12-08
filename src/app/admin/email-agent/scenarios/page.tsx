import Link from 'next/link'
import { notFound } from 'next/navigation'
import { EmailAgentScenarios } from '@/components/admin/EmailAgentScenarios'
import { PlaygroundShell } from '@/components/admin/PlaygroundShell'
import { requireAdminSession } from '@/lib/admin-session'
import { env } from '@/lib/env'

export const dynamic = 'force-dynamic'

export default async function EmailAgentScenariosPage() {
  const admin = await requireAdminSession()
  if (!env.EMAIL_AGENT_PLAYGROUND) notFound()

  return (
    <PlaygroundShell
      adminEmail={admin.email}
      title="Email agent scenarios"
      intro="Scripted patient conversations per tag. Each run re-seeds the test patients, then plays every turn live with the real models and the recording mailer."
      nav={<Link href="/admin/email-agent">← Chat</Link>}
    >
      <EmailAgentScenarios liveAllowed={env.EMAIL_AGENT_PLAYGROUND_LIVE} />
    </PlaygroundShell>
  )
}
