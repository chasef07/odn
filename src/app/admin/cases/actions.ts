'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { setAutoSend } from '@/db/email-agent-auto-send'
import { resolveKnowledgeGap } from '@/db/knowledge-gaps'
import {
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
import { AGENT_SENDER, TEAM_SENDER } from '@/lib/email-agent/cases'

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
