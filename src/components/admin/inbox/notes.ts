import { findSubmissionById } from '@/db/submissions'
import { listChangeRequests } from '@/db/support-cases'
import type { ChangeRequest, Submission } from '@/db/types'

export async function notesFor(requests: ChangeRequest[]): Promise<Map<string, Submission>> {
  const ids = [...new Set(requests.flatMap((request) => request.submissionId ?? []))]
  const found = await Promise.all(ids.map((id) => findSubmissionById(id)))
  return new Map(found.flatMap((submission) => (submission ? [[submission.id, submission]] : [])))
}

export async function listSupportIssues(): Promise<ChangeRequest[]> {
  return listChangeRequests('PENDING')
}
