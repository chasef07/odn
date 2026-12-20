import Link from 'next/link'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { ChangeRequestCallout } from '@/components/admin/inbox/ChangeRequestCallout'
import { latestPatientMessage, listSupportIssues, notesFor } from '@/components/admin/inbox/notes'
import { Button } from '@/components/ui/button'
import { requireAdminSession } from '@/lib/admin-session'

export const dynamic = 'force-dynamic'

const REVIEW_PATH = '/admin/changes/review'

export default async function ReviewSupportIssuePage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>
}) {
  const admin = await requireAdminSession()
  const { id } = await searchParams
  const issues = await listSupportIssues()
  const index = Math.max(
    0,
    issues.findIndex((issue) => issue.id === id)
  )
  const issue = issues.at(index)

  if (!issue) {
    return (
      <AdminPageShell email={admin.email} back={{ href: '/admin', label: 'Back to Dashboard' }}>
        <div className="rounded-lg border border-gray-200 bg-white py-16 text-center">
          <h1 className="mb-2 text-2xl font-bold">All customer support issues are decided</h1>
          <p className="text-muted-foreground mb-6">New ones will appear here as patients write</p>
          <Link href="/admin">
            <Button>Back to Dashboard</Button>
          </Link>
        </div>
      </AdminPageShell>
    )
  }

  const next = issues.at(index + 1) ?? (index > 0 ? issues[0] : null)
  const [notes, patientMessage] = await Promise.all([
    notesFor([issue]),
    latestPatientMessage(issue.caseId),
  ])

  return (
    <AdminPageShell
      email={admin.email}
      back={{ href: '/admin/changes', label: 'Back to Customer support issues' }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-blue-600">
          Customer support issue {index + 1} of {issues.length}
        </h1>
        {next && (
          <Link href={`${REVIEW_PATH}?id=${next.id}`} className="text-sm underline">
            Skip to next
          </Link>
        )}
      </div>
      <ChangeRequestCallout
        request={issue}
        note={notes.get(issue.submissionId ?? '') ?? null}
        patientMessage={patientMessage}
        showCaseLink
        nextHref={next ? `${REVIEW_PATH}?id=${next.id}` : REVIEW_PATH}
      />
    </AdminPageShell>
  )
}
