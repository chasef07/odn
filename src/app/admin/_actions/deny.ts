'use server'

import { logger } from '@/lib/logger'
import { adminAction } from '@/lib/admin-session'
import type { DenialChoice } from '@/db/types'
import {
  QUEUE_PATHS,
  denyPendingOrder,
  errorMessage,
  revalidate,
  settleOrderSupportCases,
} from './shared'

const DENY_PATHS = [...QUEUE_PATHS, '/admin/denied']

export const denySubmission = adminAction(
  async ({ doctorId, email }, submissionId: string, input: DenialChoice) => {
    try {
      const at = new Date()
      const result = await denyPendingOrder({ submissionId, doctorId, input, at })
      if (result.success) {
        await settleOrderSupportCases(submissionId, 'denied', email, at)
        revalidate(DENY_PATHS)
      }
      return result
    } catch (error) {
      logger.error('Error denying submission:', error)
      return {
        success: false,
        error: `Failed to deny submission: ${errorMessage(error)}`,
      }
    }
  }
)
