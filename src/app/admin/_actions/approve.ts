'use server'

import { permit, transition } from '@/db/submission-lifecycle'
import { logger } from '@/lib/logger'
import type { ApprovalEmailChoice } from '@/lib/approval-emails'
import { adminAction } from '@/lib/admin-session'
import {
  QUEUE_PATHS,
  errorMessage,
  issueSubmissionApproval,
  refused,
  revalidate,
  settleOrderSupportCases,
  type ActionResult,
} from './shared'

export const approveSubmission = adminAction(
  async (
    { doctorId, email },
    submissionId: string,
    evaluationDate?: string,
    diagnosis?: string,
    withRestrictions: boolean = false,
    emailChoice?: ApprovalEmailChoice,
    amazonFormCondition: string | null = null
  ): Promise<ActionResult> => {
    try {
      const allowed = await permit(submissionId, 'approveManual', 'approve')
      if (!allowed.ok) return refused('approve', allowed.refusal)
      const review = { adminId: doctorId, at: new Date() }

      if (allowed.value.transition === 'approveManual') {
        const approved = await transition(allowed.value, review)
        if (!approved.ok) return refused('approve', approved.refusal)

        revalidate(QUEUE_PATHS)

        return { success: true }
      }

      const result = await issueSubmissionApproval(
        allowed.value,
        { ...review, diagnosis: diagnosis || null, withRestrictions, amazonFormCondition },
        evaluationDate,
        emailChoice
      )
      if (result.success) {
        if (!result.warning) {
          await settleOrderSupportCases(submissionId, 'approved', email, review.at)
        }
        revalidate(QUEUE_PATHS)
      }
      return result
    } catch (error) {
      logger.error('Error approving submission:', error)
      return {
        success: false,
        error: `Failed to approve submission: ${errorMessage(error)}`,
      }
    }
  }
)

export const reApproveSubmission = adminAction(
  async (
    { doctorId, email },
    submissionId: string,
    evaluationDate?: string,
    diagnosis?: string,
    withRestrictions: boolean = false,
    emailChoice?: ApprovalEmailChoice,
    amazonFormCondition: string | null = null
  ): Promise<ActionResult> => {
    try {
      const allowed = await permit(submissionId, 'reapprove')
      if (!allowed.ok) return refused('re-approve', allowed.refusal)
      const at = new Date()

      const result = await issueSubmissionApproval(
        allowed.value,
        {
          adminId: doctorId,
          at,
          diagnosis: diagnosis || null,
          withRestrictions,
          amazonFormCondition,
        },
        evaluationDate,
        emailChoice
      )
      if (result.success) {
        if (!result.warning) {
          await settleOrderSupportCases(submissionId, 'approved', email, at)
        }
        revalidate(['/admin', '/admin/search', `/admin/search/${submissionId}`, '/admin/approved'])
      }
      return result
    } catch (error) {
      logger.error('Error re-approving submission:', error)
      return {
        success: false,
        error: `Failed to re-approve submission: ${errorMessage(error)}`,
      }
    }
  }
)
