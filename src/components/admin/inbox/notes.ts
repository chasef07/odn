import { findSubmissionById } from '@/db/submissions'
import { findSupportCase, listCaseMessages, listChangeRequests } from '@/db/support-cases'
import { PATIENT_WROTE_AGAIN_REASON } from '@/db/support-case-lifecycle'
import type { PatientPanel } from '@/db/patient-panel'
import type { ChangeRequest, Submission, SupportCase } from '@/db/types'

export async function ordersOf(
  supportCase: Pick<SupportCase, 'submissionId'>,
  requests: ChangeRequest[],
  panel: PatientPanel
): Promise<Submission[]> {
  const linked = [supportCase, ...requests].flatMap((found) => found.submissionId ?? [])
  const ids = linked.length > 0 ? linked : panel.orders.map((order) => order.id)
  return [...(await ordersById(ids)).values()]
}

export function notesFor(requests: ChangeRequest[]): Promise<Map<string, Submission>> {
  return ordersById(requests.flatMap((request) => request.submissionId ?? []))
}

async function ordersById(all: string[]): Promise<Map<string, Submission>> {
  const ids = [...new Set(all)]
  const found = await Promise.all(ids.map((id) => findSubmissionById(id)))
  return new Map(found.flatMap((submission) => (submission ? [[submission.id, submission]] : [])))
}

async function listSupportIssues(): Promise<ChangeRequest[]> {
  const issues = [...(await listChangeRequests('PENDING'))]
  return issues.sort((a, b) => queueRank(a) - queueRank(b))
}

export function isEmergency(issue: Pick<ChangeRequest, 'kind' | 'reason'>): boolean {
  return issue.kind === 'REVIEW' && issue.reason === 'emergency'
}

function queueRank(issue: ChangeRequest): number {
  if (isEmergency(issue)) return 0
  return issue.reason === PATIENT_WROTE_AGAIN_REASON ? 1 : 2
}

export type CaseIssues = { caseId: string; requests: ChangeRequest[] }

export async function listCaseIssues(): Promise<CaseIssues[]> {
  const cases = new Map<string, ChangeRequest[]>()
  for (const issue of await listSupportIssues()) {
    cases.set(issue.caseId, [...(cases.get(issue.caseId) ?? []), issue])
  }
  return [...cases].map(([caseId, requests]) => ({ caseId, requests }))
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

export async function writersFor(cases: CaseIssues[]): Promise<Map<string, IssueWriter>> {
  return new Map(
    await Promise.all(
      cases.map(async ({ caseId, requests }) => {
        const [supportCase, messages] = await Promise.all([
          findSupportCase(caseId),
          listCaseMessages(caseId),
        ])
        const inbound = messages.filter((message) => message.direction === 'INBOUND')
        const writer = {
          patientEmail: supportCase?.patientEmail ?? null,
          preview: previewOf(inbound.at(-1)?.body),
          followUps: Math.max(
            ...requests.map(
              (request) => inbound.filter((message) => message.sentAt > request.createdAt).length
            )
          ),
        }
        return [caseId, writer] as const
      })
    )
  )
}
