'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { decideChangeRequest, describeRefusal } from '@/db/support-case-lifecycle'
import { adminAction } from '@/lib/admin-session'
import { now } from '@/lib/dates'

const decisionSchema = z.enum(['approve', 'decline', 'needInfo'])

export type ChangeDecision = z.infer<typeof decisionSchema>

export type DecisionResult = { ok: true } | { ok: false; error: string }

export const decideChange = adminAction(
  async (admin, requestId: string, decision: ChangeDecision): Promise<DecisionResult> => {
    const parsed = decisionSchema.safeParse(decision)
    if (!parsed.success) return { ok: false, error: 'Unknown decision' }
    const decided = await decideChangeRequest(parsed.data, requestId, {
      at: now(),
      decidedBy: admin.email,
    })
    if (!decided.ok) {
      return { ok: false, error: `Not updated: ${describeRefusal(decided.refusal)}` }
    }
    revalidatePath('/admin/changes')
    return { ok: true }
  }
)
