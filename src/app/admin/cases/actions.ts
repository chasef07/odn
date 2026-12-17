'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { addAgentReplyFlag } from '@/db/agent-reply-flags'
import { setAutoSend } from '@/db/email-agent-auto-send'
import { answerKnowledgeGap, updateKnowledgeEntry } from '@/db/knowledge-entries'
import { resolveKnowledgeGap } from '@/db/knowledge-gaps'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import {
  UNDECIDED_REQUEST_STATUSES,
  decideChangeRequest,
  describeRefusal,
  discardDraft,
  recordTeamReply,
  sendDraft,
  transitionCase,
  type Refusal,
} from '@/db/support-case-lifecycle'
import { adminAction } from '@/lib/admin-session'
import { now, parseInstant } from '@/lib/dates'
import { INTENT_TAGS } from '@/lib/email-agent/classify'
import { AGENT_SENDER, TEAM_SENDER, stepAfterDraft } from '@/lib/email-agent/cases'
import { flaggedReply } from '@/lib/email-agent/inbox'
import { AGENT_REPLY_FLAG_REASONS } from '@/db/types'

export type CaseActionResult = { ok: true } | { ok: false; error: string }

const moveSchema = z.enum(['takeOver', 'handBack', 'close', 'reopenClosed'])
const bodySchema = z.string().trim().min(1, 'Write a message first')
const subjectSchema = z.string().trim().min(1, 'Subject is required')

export type CaseMove = z.infer<typeof moveSchema>

function refused(refusal: Refusal<string>): CaseActionResult {
  return { ok: false, error: `Not updated: ${describeRefusal(refusal)}` }
}

function changed(caseId: string): CaseActionResult {
  revalidatePath(`/admin/cases/${caseId}`)
  revalidatePath('/admin/inbox')
  return { ok: true }
}

export const moveCase = adminAction(
  async (_admin, caseId: string, move: CaseMove): Promise<CaseActionResult> => {
    const parsed = moveSchema.safeParse(move)
    if (!parsed.success) return { ok: false, error: 'Unknown action' }
    const moved = await transitionCase(parsed.data, caseId, { at: now() })
    return moved.ok ? changed(caseId) : refused(moved.refusal)
  }
)

export const sendCaseDraft = adminAction(
  async (admin, caseId: string, draftedAt: string, body: string): Promise<CaseActionResult> => {
    const at = parseInstant(draftedAt)
    if (!at) return { ok: false, error: 'Unknown draft' }
    const text = bodySchema.safeParse(body)
    if (!text.success) return { ok: false, error: text.error.issues[0].message }
    const sent = await sendDraft(caseId, {
      at: now(),
      draftedAt: at,
      from: AGENT_SENDER,
      body: text.data,
      sentBy: admin.email,
      step: stepAfterDraft(await listCaseMessages(caseId)),
    })
    return sent.ok ? changed(caseId) : refused(sent.refusal)
  }
)

export const discardCaseDraft = adminAction(
  async (_admin, caseId: string, draftedAt: string): Promise<CaseActionResult> => {
    const at = parseInstant(draftedAt)
    if (!at) return { ok: false, error: 'Unknown draft' }
    const discarded = await discardDraft(caseId, { at: now(), draftedAt: at })
    return discarded.ok ? changed(caseId) : refused(discarded.refusal)
  }
)

export const sendTeamReply = adminAction(
  async (admin, caseId: string, subject: string, body: string): Promise<CaseActionResult> => {
    const parsedSubject = subjectSchema.safeParse(subject)
    if (!parsedSubject.success) return { ok: false, error: parsedSubject.error.issues[0].message }
    const text = bodySchema.safeParse(body)
    if (!text.success) return { ok: false, error: text.error.issues[0].message }
    const sent = await recordTeamReply(caseId, {
      at: now(),
      from: TEAM_SENDER,
      subject: parsedSubject.data,
      body: text.data,
      writtenBy: admin.email,
    })
    return sent.ok ? changed(caseId) : refused(sent.refusal)
  }
)

export const resolveGap = adminAction(async (admin, gapId: string): Promise<CaseActionResult> => {
  const resolved = await resolveKnowledgeGap(gapId, { by: admin.email, at: now() })
  if (!resolved) return { ok: false, error: 'Not updated: the gap is missing or already resolved' }
  revalidatePath('/admin/inbox')
  return { ok: true }
})

const tagSchema = z.enum(INTENT_TAGS)

export const setTagAutoSend = adminAction(
  async (admin, tag: string, on: boolean): Promise<CaseActionResult> => {
    const parsed = tagSchema.safeParse(tag)
    if (!parsed.success) return { ok: false, error: 'Unknown tag' }
    await setAutoSend(parsed.data, on === true, { by: admin.email, at: now() })
    revalidatePath('/admin/inbox/drafts')
    return { ok: true }
  }
)

const flagSchema = z.object({
  reason: z.enum(AGENT_REPLY_FLAG_REASONS),
  note: z.string().trim().max(2000),
})

export const flagAgentReply = adminAction(
  async (
    admin,
    caseId: string,
    messageId: string | null,
    reason: string,
    note: string
  ): Promise<CaseActionResult> => {
    const parsed = flagSchema.safeParse({ reason, note })
    if (!parsed.success) return { ok: false, error: 'Pick a reason' }
    if (parsed.data.reason === 'OTHER' && parsed.data.note === '') {
      return { ok: false, error: 'Say what was wrong' }
    }
    const supportCase = await findSupportCase(caseId)
    if (!supportCase) return { ok: false, error: 'Not flagged: the case was not found' }
    const reply = flaggedReply(supportCase, await listCaseMessages(caseId), messageId)
    if (!reply) return { ok: false, error: 'Not flagged: that agent reply was not found' }
    await addAgentReplyFlag({
      caseId,
      ...reply,
      reason: parsed.data.reason,
      note: parsed.data.note,
      flaggedBy: admin.email,
      at: now(),
    })
    revalidatePath('/admin/inbox')
    return changed(caseId)
  }
)

const entrySchema = z.object({
  question: z.string().trim().min(1, 'Write the question').max(1000),
  answer: z.string().trim().min(1, 'Write the answer').max(2000),
})

function entryError(error: z.ZodError): CaseActionResult {
  return { ok: false, error: error.issues[0].message }
}

export const answerGap = adminAction(
  async (admin, gapId: string, question: string, answer: string): Promise<CaseActionResult> => {
    const parsed = entrySchema.safeParse({ question, answer })
    if (!parsed.success) return entryError(parsed.error)
    const answered = await answerKnowledgeGap(gapId, { ...parsed.data, by: admin.email, at: now() })
    if (!answered.ok) {
      return {
        ok: false,
        error:
          answered.reason === 'missing'
            ? 'Not saved: the gap was not found'
            : 'Not saved: the gap is already resolved',
      }
    }
    const handOffs = (await listCaseChangeRequests(answered.caseId)).filter(
      (request) =>
        request.kind === 'REVIEW' &&
        (UNDECIDED_REQUEST_STATUSES as readonly string[]).includes(request.status)
    )
    for (const request of handOffs) {
      const decided = await decideChangeRequest('approve', request.id, {
        at: now(),
        decidedBy: admin.email,
      })
      if (!decided.ok) {
        return {
          ok: false,
          error: `Saved, but the hand-off is still open: ${describeRefusal(decided.refusal)}`,
        }
      }
    }
    revalidatePath(`/admin/cases/${answered.caseId}`)
    revalidatePath('/admin/inbox')
    revalidatePath('/admin/inbox/knowledge')
    return { ok: true }
  }
)

export const saveKnowledgeEntry = adminAction(
  async (
    _admin,
    entryId: string,
    question: string,
    answer: string,
    enabled: boolean
  ): Promise<CaseActionResult> => {
    const parsed = entrySchema.safeParse({ question, answer })
    if (!parsed.success) return entryError(parsed.error)
    const saved = await updateKnowledgeEntry(entryId, {
      ...parsed.data,
      enabled: enabled === true,
      at: now(),
    })
    if (!saved) return { ok: false, error: 'Not saved: the entry was not found' }
    revalidatePath('/admin/inbox/knowledge')
    return { ok: true }
  }
)
