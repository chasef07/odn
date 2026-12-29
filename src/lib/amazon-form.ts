import { SubmissionStatus, type Submission } from '@/db/types'
import { isWorkPurpose } from '@/lib/form-constants'

type AmazonFormOrder = Pick<Submission, 'status' | 'amazonFormRequested' | 'notePurpose'>

export const AMAZON_ANSWER_MISSING =
  'This patient asked for the Amazon form. Answer its question A2 before you approve'

export function wantsAmazonForm(
  order: Pick<Submission, 'amazonFormRequested' | 'notePurpose'>
): boolean {
  return order.amazonFormRequested && isWorkPurpose(order.notePurpose)
}

export function approvalSendsAmazonForm(order: AmazonFormOrder): boolean {
  return order.status !== SubmissionStatus.MANUAL && wantsAmazonForm(order)
}

export function needsAmazonAnswer(
  order: AmazonFormOrder,
  answer: string | null | undefined
): boolean {
  return approvalSendsAmazonForm(order) && !answer?.trim()
}
