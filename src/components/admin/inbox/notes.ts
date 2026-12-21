import { findSubmissionById } from '@/db/submissions'
import { findSupportCase, listCaseMessages, listChangeRequests } from '@/db/support-cases'
import type { ChangeRequest, Submission } from '@/db/types'

export async function notesFor(requests: ChangeRequest[]): Promise<Map<string, Submission>> {
  const ids = [...new Set(requests.flatMap((request) => request.submissionId ?? []))]
  const found = await Promise.all(ids.map((id) => findSubmissionById(id)))
  return new Map(found.flatMap((submission) => (submission ? [[submission.id, submission]] : [])))
}

export async function listSupportIssues(): Promise<ChangeRequest[]> {
  return listChangeRequests('PENDING')
}

export const PREVIEW_LENGTH = 140

export type IssueWriter = { patientEmail: string | null; preview: string | null }

function previewOf(body: string | undefined): string | null {
  const text = (body ?? '').replace(/\s+/g, ' ').trim()
  if (text === '') return null
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH)}…` : text
}

export async function writersFor(requests: ChangeRequest[]): Promise<Map<string, IssueWriter>> {
  const caseIds = [...new Set(requests.map((request) => request.caseId))]
  const found = await Promise.all(
    caseIds.map(async (caseId) => {
      const [supportCase, messages] = await Promise.all([
        findSupportCase(caseId),
        listCaseMessages(caseId),
      ])
      const inbound = messages.findLast((message) => message.direction === 'INBOUND')
      const writer = {
        patientEmail: supportCase?.patientEmail ?? null,
        preview: previewOf(inbound?.body),
      }
      return [caseId, writer] as const
    })
  )
  return new Map(found)
}
