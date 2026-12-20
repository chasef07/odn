import { findSubmissionById } from '@/db/submissions'
import { listCaseMessages, listChangeRequests } from '@/db/support-cases'
import type { ChangeRequest, Submission } from '@/db/types'
import { isDoctorDecision } from '@/lib/email-agent/decisions'

export async function notesFor(requests: ChangeRequest[]): Promise<Map<string, Submission>> {
  const ids = [...new Set(requests.flatMap((request) => request.submissionId ?? []))]
  const found = await Promise.all(ids.map((id) => findSubmissionById(id)))
  return new Map(found.flatMap((submission) => (submission ? [[submission.id, submission]] : [])))
}

export async function listSupportIssues(): Promise<ChangeRequest[]> {
  return (await listChangeRequests('PENDING')).filter((request) => isDoctorDecision(request.kind))
}

export async function latestPatientMessage(caseId: string): Promise<string | null> {
  const last = (await listCaseMessages(caseId)).findLast(
    (message) => message.direction === 'INBOUND'
  )
  return last?.body ?? null
}
