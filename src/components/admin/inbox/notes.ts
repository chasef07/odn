import { findSubmissionById } from '@/db/submissions'
import { findSupportCase, listCaseMessages, listChangeRequests } from '@/db/support-cases'
import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'
import type { ChangeRequest, Submission } from '@/db/types'

export async function notesFor(requests: ChangeRequest[]): Promise<Map<string, Submission>> {
  const ids = [...new Set(requests.flatMap((request) => request.submissionId ?? []))]
  const found = await Promise.all(ids.map((id) => findSubmissionById(id)))
  return new Map(found.flatMap((submission) => (submission ? [[submission.id, submission]] : [])))
}

export async function listSupportIssues(): Promise<ChangeRequest[]> {
  const issues = await listChangeRequests('PENDING')
  const isNew = (issue: ChangeRequest) => issue.reason === PATIENT_WROTE_AGAIN_REASON
  return [...issues.filter(isNew), ...issues.filter((issue) => !isNew(issue))]
}

export const PREVIEW_LENGTH = 140

export type IssueWriter = {
  patientEmail: string | null
  preview: string | null
  followUps: number
}

function previewOf(body: string | undefined): string | null {
  const text = (body ?? '').replace(/\s+/g, ' ').trim()
  if (text === '') return null
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH)}…` : text
}

export async function writersFor(requests: ChangeRequest[]): Promise<Map<string, IssueWriter>> {
  const caseIds = [...new Set(requests.map((request) => request.caseId))]
  const cases = new Map(
    await Promise.all(
      caseIds.map(
        async (caseId) =>
          [caseId, await Promise.all([findSupportCase(caseId), listCaseMessages(caseId)])] as const
      )
    )
  )
  return new Map(
    requests.map((request) => {
      const [supportCase, messages] = cases.get(request.caseId) ?? [null, []]
      const inbound = messages.filter((message) => message.direction === 'INBOUND')
      const writer = {
        patientEmail: supportCase?.patientEmail ?? null,
        preview: previewOf(inbound.at(-1)?.body),
        followUps: inbound.filter((message) => message.sentAt > request.createdAt).length,
      }
      return [request.id, writer] as const
    })
  )
}
