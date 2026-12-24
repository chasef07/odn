import Link from 'next/link'
import { ClipboardCheck, Inbox, MessageSquare, Phone, Search, Sparkles } from 'lucide-react'
import { AdminStats } from '@/components/admin/AdminStats'
import { Button } from '@/components/ui/button'
import { LogoutButton } from '@/components/admin/LogoutButton'
import { getDashboardStats } from '@/app/admin/_actions/queues'
import { listSupportIssues } from '@/components/admin/inbox/notes'
import { requireAdminSession } from '@/lib/admin-session'

export default async function AdminDashboardPage() {
  const admin = await requireAdminSession()

  const [statsResult, issues] = await Promise.all([getDashboardStats(), listSupportIssues()])
  const supportIssues = issues.length

  if (!statsResult.success || !statsResult.data) {
    return (
      <div>
        <header className="border-b bg-white shadow-sm">
          <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-muted-foreground truncate text-sm">{admin.email}</span>
              </div>
              <LogoutButton />
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="space-y-8">
            <div>
              <h1 className="text-foreground text-3xl font-bold">Dashboard</h1>
              <p className="mt-1 text-red-600">Failed to load dashboard stats. Please try again.</p>
            </div>
          </div>
        </main>
      </div>
    )
  }

  const {
    pendingCount,
    approvedToday,
    deniedToday,
    maybeCount,
    manualCount,
    needsAdminSupportCount = 0,
  } = statsResult.data

  return (
    <div>
      <header className="border-b bg-white shadow-sm">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-muted-foreground truncate text-sm">{admin.email}</span>
            </div>
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="space-y-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-foreground text-3xl font-bold">Dashboard</h1>
              <p className="text-muted-foreground mt-1">
                Manage and review patient doctor note submissions
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
              <Link href="/admin/search">
                <Button variant="outline" className="w-full gap-2 sm:w-auto">
                  <Search data-icon="inline-start" />
                  Search All Submissions
                </Button>
              </Link>
              <Link href="/admin/agent">
                <Button variant="outline" className="w-full gap-2 sm:w-auto">
                  <Sparkles data-icon="inline-start" />
                  Ask
                </Button>
              </Link>
              <Link href="/admin/inbox">
                <Button variant="outline" className="w-full gap-2 sm:w-auto">
                  <Inbox data-icon="inline-start" />
                  Email Inbox
                </Button>
              </Link>
              <Link href="/admin/changes">
                <Button variant="outline" className="relative w-full gap-2 sm:w-auto">
                  <ClipboardCheck data-icon="inline-start" />
                  Customer support issues
                  {supportIssues > 0 && (
                    <span
                      aria-label={`${supportIssues} customer support issues to decide`}
                      className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white"
                    >
                      {supportIssues > 99 ? '99+' : supportIssues}
                    </span>
                  )}
                </Button>
              </Link>
              <Link href="/admin/support">
                <Button variant="outline" className="relative w-full gap-2 sm:w-auto">
                  <MessageSquare data-icon="inline-start" />
                  SMS Support
                  {needsAdminSupportCount > 0 && (
                    <span
                      aria-label={`${needsAdminSupportCount} support tickets need admin attention`}
                      className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white"
                    >
                      {needsAdminSupportCount > 99 ? '99+' : needsAdminSupportCount}
                    </span>
                  )}
                </Button>
              </Link>
              <Link href="/admin/calls">
                <Button variant="outline" className="w-full gap-2 sm:w-auto">
                  <Phone data-icon="inline-start" />
                  Calls
                </Button>
              </Link>
            </div>
          </div>

          <AdminStats
            pendingCount={pendingCount}
            approvedToday={approvedToday}
            deniedToday={deniedToday}
            maybeCount={maybeCount}
            manualCount={manualCount}
            supportIssueCount={supportIssues}
          />

          {pendingCount > 0 && (
            <div className="flex justify-center">
              <Link href="/admin/review" className="w-full sm:w-auto">
                <Button size="lg" className="h-14 w-full px-12 text-lg sm:w-auto">
                  Start Reviewing Submissions
                </Button>
              </Link>
            </div>
          )}

          {supportIssues > 0 && (
            <div className="flex justify-center">
              <Link href="/admin/changes/review" className="w-full sm:w-auto">
                <Button size="lg" variant="outline" className="h-14 w-full px-12 text-lg sm:w-auto">
                  Review {supportIssues} Customer Support {supportIssues === 1 ? 'Issue' : 'Issues'}
                </Button>
              </Link>
            </div>
          )}

          {pendingCount === 0 && (
            <div className="py-8 text-center">
              <h2 className="mb-2 text-2xl font-bold">All Caught Up!</h2>
              <p className="text-muted-foreground">
                There are no pending submissions to review at this time.
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
