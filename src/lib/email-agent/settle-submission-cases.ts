import { refundState } from '@/db/submission-lifecycle'
import { findSubmissionById } from '@/db/submissions'
import {
  closeCase,
  decideChangeRequest,
  holdsDecisionReply,
  isUndecided,
} from '@/db/support-case-lifecycle'
import {
  findSupportCase,
  listCaseChangeRequests,
  listCaseMessages,
  listOpenCasesForSubmission,
  listOpenChangeRequestsForSubmission,
} from '@/db/support-cases'
import {
  type ChangeRequest,
  type ChangeRequestKind,
  type Submission,
  type SupportCase,
} from '@/db/types'
import { dateOnlyFromUtcDate } from '@/lib/dates'
import { isNoReplyRefund } from './decisions'
import { markCaseThreadRead } from './gmail/send'

export type SubmissionSettlementOutcome = 'approved' | 'denied'

const ENDED_BY_DENIAL: ReadonlySet<ChangeRequestKind> = new Set([
  'DATES',
  'EXTENSION',
  'DIAGNOSIS',
  'MAYBE_REPLY',
])

type ApprovedNote = Pick<Submission, 'firstDayOff' | 'lastDayOff' | 'approvalDiagnosis'>

function noteAnswers(
  request: Pick<ChangeRequest, 'kind' | 'proposed'>,
  note: ApprovedNote
): boolean {
  const asked = (key: string): string | null => {
    const { proposed } = request
    if (typeof proposed !== 'object' || proposed === null || Array.isArray(proposed)) return null
    const value = proposed[key]
    return typeof value === 'string' ? value.trim().toLowerCase() : null
  }
  switch (request.kind) {
    case 'MAYBE_REPLY':
      return true
    case 'DATES':
    case 'EXTENSION': {
      const firstDay = asked('firstDay')
      const lastDay = asked('lastDay')
      if (firstDay === null && lastDay === null) return false
      return (
        (firstDay ?? dateOnlyFromUtcDate(note.firstDayOff)) ===
          dateOnlyFromUtcDate(note.firstDayOff) &&
        (lastDay ?? dateOnlyFromUtcDate(note.lastDayOff)) === dateOnlyFromUtcDate(note.lastDayOff)
      )
    }
    case 'DIAGNOSIS': {
      const diagnosis = asked('diagnosis')
      return diagnosis !== null && diagnosis === note.approvalDiagnosis?.trim().toLowerCase()
    }
    case 'REFUND':
      return isNoReplyRefund(request)
    case 'FORM':
    case 'REVIEW':
      return false
  }
}

function closesWithOrder(found: SupportCase): boolean {
  return found.status !== 'NEEDS_HUMAN' && found.draftedAt === null
}

async function waitsForForm(caseId: string, requests: ChangeRequest[]): Promise<boolean> {
  if (requests.some((request) => request.kind === 'FORM')) return false
  const messages = await listCaseMessages(caseId)
  return messages.some((message) => message.templateId === 'ask_form_pdf')
}

export async function closeCaseIfSettled(
  caseId: string,
  by: string,
  at: Date,
  { evenWithoutForm = false }: { evenWithoutForm?: boolean } = {}
): Promise<boolean> {
  const [supportCase, requests] = await Promise.all([
    findSupportCase(caseId),
    listCaseChangeRequests(caseId),
  ])
  if (!supportCase || supportCase.status === 'CLOSED') return false
  if (holdsDecisionReply(supportCase)) return false
  if (requests.some((open) => isUndecided(open.status))) return false
  if (!evenWithoutForm && (await waitsForForm(caseId, requests))) return false
  const closed = await closeCase(caseId, { at, by })
  if (!closed.ok) return false
  await markCaseThreadRead(caseId)
  return true
}

export async function settleSupportCasesForSubmission({
  submissionId,
  outcome,
  by,
  at,
}: {
  submissionId: string
  outcome: SubmissionSettlementOutcome
  by: string
  at: Date
}): Promise<string[]> {
  const [openRequests, openCases] = await Promise.all([
    listOpenChangeRequestsForSubmission(submissionId),
    listOpenCasesForSubmission(submissionId),
  ])
  if (openRequests.length === 0 && openCases.length === 0) return []

  const order = await findSubmissionById(submissionId)
  if (!order) throw new Error(`Submission ${submissionId} does not exist`)
  const hasConfirmedRefund =
    outcome === 'denied' && refundState(order.stripeRefundId) === 'refunded'
  const candidateCaseIds = new Set<string>(
    openCases.filter(closesWithOrder).map((supportCase) => supportCase.id)
  )

  for (const request of openRequests) {
    if (outcome === 'approved') {
      if (!noteAnswers(request, order)) continue
      const step = request.kind === 'REFUND' ? 'handle' : 'approve'
      const decided = await decideChangeRequest(step, request.id, { at, decidedBy: by })
      if (decided.ok) candidateCaseIds.add(request.caseId)
      continue
    }

    if (request.kind === 'REFUND') {
      if (!hasConfirmedRefund) continue
      const decided = await decideChangeRequest('approve', request.id, { at, decidedBy: by })
      if (decided.ok) candidateCaseIds.add(request.caseId)
      continue
    }

    if (ENDED_BY_DENIAL.has(request.kind)) {
      const decided = await decideChangeRequest('decline', request.id, { at, decidedBy: by })
      if (decided.ok) candidateCaseIds.add(request.caseId)
    }
  }

  const closedCaseIds: string[] = []
  for (const caseId of candidateCaseIds) {
    if (await closeCaseIfSettled(caseId, by, at)) {
      closedCaseIds.push(caseId)
    }
  }
  return closedCaseIds
}
