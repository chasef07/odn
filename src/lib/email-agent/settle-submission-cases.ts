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
  listOpenCasesForSubmission,
  listOpenChangeRequestsForSubmission,
} from '@/db/support-cases'
import type { ChangeRequestKind } from '@/db/types'
import { markCaseThreadRead } from './gmail/send'

export type SubmissionSettlementOutcome = 'approved' | 'denied'

const NOTE_SETTLE_KINDS: ReadonlySet<ChangeRequestKind> = new Set([
  'DATES',
  'EXTENSION',
  'DIAGNOSIS',
  'MAYBE_REPLY',
  'REVIEW',
])

export async function closeCaseIfSettled(caseId: string, by: string, at: Date): Promise<boolean> {
  const [supportCase, requests] = await Promise.all([
    findSupportCase(caseId),
    listCaseChangeRequests(caseId),
  ])
  if (!supportCase || supportCase.status === 'CLOSED') return false
  if (holdsDecisionReply(supportCase)) return false
  if (requests.some((open) => isUndecided(open.status))) return false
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

  const hasConfirmedRefund =
    outcome === 'denied' && openRequests.some((request) => request.kind === 'REFUND')
      ? refundState((await findSubmissionById(submissionId))?.stripeRefundId ?? null) === 'refunded'
      : false
  const candidateCaseIds = new Set<string>(openCases.map((supportCase) => supportCase.id))

  for (const request of openRequests) {
    if (outcome === 'approved') {
      if (!NOTE_SETTLE_KINDS.has(request.kind)) continue
      const decided = await decideChangeRequest('approve', request.id, { at, decidedBy: by })
      if (decided.ok) candidateCaseIds.add(request.caseId)
      continue
    }

    if (request.kind === 'REFUND') {
      if (!hasConfirmedRefund) continue
      const decided = await decideChangeRequest('approve', request.id, { at, decidedBy: by })
      if (decided.ok) candidateCaseIds.add(request.caseId)
      continue
    }

    if (NOTE_SETTLE_KINDS.has(request.kind)) {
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
