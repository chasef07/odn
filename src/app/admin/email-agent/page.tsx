import Link from 'next/link'
import { notFound } from 'next/navigation'
import { EmailAgentPlayground } from '@/components/admin/EmailAgentPlayground'
import { LogoutButton } from '@/components/admin/LogoutButton'
import { requireAdminSession } from '@/lib/admin-session'
import { env } from '@/lib/env'

export const dynamic = 'force-dynamic'

export default async function EmailAgentPlaygroundPage() {
  const admin = await requireAdminSession()
  if (!env.EMAIL_AGENT_PLAYGROUND) notFound()

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b bg-white shadow-sm">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between">
            <Link href="/admin" className="flex items-center gap-2">
              <span className="bg-primary/10 text-primary rounded px-2 py-1 text-sm font-medium">
                Admin Portal
              </span>
            </Link>
            <div className="flex items-center gap-4">
              <span className="hidden text-sm text-gray-600 sm:block">{admin.email}</span>
              <LogoutButton />
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6">
          <Link href="/admin" className="text-sm text-gray-500 hover:text-gray-700">
            ← Back to Dashboard
          </Link>
        </div>
        <h1 className="text-foreground mb-1 text-2xl font-bold">Email agent playground</h1>
        <p className="text-muted-foreground mb-6 text-sm">
          Paste a made-up email to see what the agent would do. The reply is shown, never sent.
        </p>
        <EmailAgentPlayground liveAllowed={env.EMAIL_AGENT_PLAYGROUND_LIVE} />
      </main>
    </div>
  )
}
