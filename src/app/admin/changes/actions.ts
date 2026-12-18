'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { decideChangeRequest, describeRefusal } from '@/db/support-case-lifecycle'
import { findChangeRequest, listCaseMessages } from '@/db/support-cases'
import { adminAction } from '@/lib/admin-session'
import { now } from '@/lib/dates'
import { replySubject } from '@/lib/email-agent/cases'
import { decisionReply } from '@/lib/email-agent/decisions'

const decisionSchema = z.enum(['approve', 'decline', 'needInfo'])
const questionSchema = z
  .string()
  .trim()
  .min(1, 'Write what the doctor needs to know')
  .max(2000, 'Keep the question under 2000 characters')

export type ChangeDecision = z.infer<typeof decisionSchema>

export type DecisionResult = { ok: true; drafted: boolean } | { ok: false; error: string }

export const decideChange = adminAction(
  async (
    admin,
    requestId: string,
    decision: ChangeDecision,
    question = ''
  ): Promise<DecisionResult> => {
    const parsed = decisionSchema.safeParse(decision)
    if (!parsed.success) return { ok: false, error: 'Unknown decision' }
    const asked = parsed.data === 'needInfo' ? questionSchema.safeParse(question) : null
    if (asked && !asked.success) return { ok: false, error: asked.error.issues[0].message }
    const request = await findChangeRequest(requestId)
    if (!request) return { ok: false, error: 'Not updated: the row was not found' }
    const reply = decisionReply(request.kind, parsed.data, asked?.data ?? null)
    const firstSubject = (await listCaseMessages(request.caseId))[0]?.subject ?? ''
    const decided = await decideChangeRequest(
      parsed.data,
      requestId,
      { at: now(), decidedBy: admin.email },
      reply && {
        subject: replySubject(firstSubject),
        body: reply.text,
        templateId: reply.templateId,
      }
    )
    if (!decided.ok) {
      return { ok: false, error: `Not updated: ${describeRefusal(decided.refusal)}` }
    }
    revalidatePath('/admin/changes')
    revalidatePath('/admin/inbox')
    revalidatePath(`/admin/cases/${request.caseId}`)
    return { ok: true, drafted: reply !== null }
  }
)
