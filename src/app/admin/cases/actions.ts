'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { addAgentReplyFlag } from '@/db/agent-reply-flags'
import { setAutoSend } from '@/db/email-agent-auto-send'
import { answerKnowledgeGap, updateKnowledgeEntry } from '@/db/knowledge-entries'
import { resolveKnowledgeGap } from '@/db/knowledge-gaps'
import { findSupportCase, listCaseChangeRequests, listCaseMessages } from '@/db/support-cases'
import { setAgentPause } from '@/db/email-agent-pause'
import { loadPatientPanel } from '@/db/patient-panel'
import { takeOver as takeOverSmsTicket } from '@/db/sms-support-lifecycle'
import {
  UNDECIDED_REQUEST_STATUSES,
  closeCase,
  decideChangeRequest,
  describeRefusal,
  discardDraft,
  transitionCase,
  type Refusal,
} from '@/db/support-case-lifecycle'
import { adminAction } from '@/lib/admin-session'
import { mailCaseDraft, mailTeamReply } from '@/lib/email-agent/gmail/send'
import { now, parseInstant } from '@/lib/dates'
import { INTENT_TAGS } from '@/lib/email-agent/classify'
import { AGENT_SENDER, TEAM_SENDER, stepAfterDraft } from '@/lib/email-agent/cases'
import { caseTag, flaggedReply } from '@/lib/email-agent/inbox'
import { ADMIN_FLAG_REASONS } from '@/db/types'

export type CaseActionResult = { ok: true } | { ok: false; error: string }

const moveSchema = z.enum(['takeOver', 'handBack', 'reopenClosed'])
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

const SMS_CLOSED_FROM_EMAIL = 'Closed from an email case'

const closeSchema = z.object({
  cases: z.array(z.string()).max(50),
  smsTickets: z.array(z.string()).max(50),
})

export const closeSupportCase = adminAction(
  async (
    admin,
    caseId: string,
    others: { cases: string[]; smsTickets: string[] } = { cases: [], smsTickets: [] }
  ): Promise<CaseActionResult> => {
    const picked = closeSchema.safeParse(others)
    if (!picked.success) return { ok: false, error: 'Unknown tickets' }
    const supportCase = await findSupportCase(caseId)
    if (!supportCase) return { ok: false, error: 'Not updated: the row was not found' }
    const panel = await loadPatientPanel(supportCase.patientEmail)
    const caseIds = new Set(panel.openCases.map((found) => found.id))
    const ticketIds = new Set(panel.openSmsTickets.map((ticket) => ticket.id))
    if (
      picked.data.cases.some((id) => id === caseId || !caseIds.has(id)) ||
      picked.data.smsTickets.some((id) => !ticketIds.has(id))
    ) {
      return { ok: false, error: "Not updated: a ticket is not this patient's open ticket" }
    }
    const at = now()
    const closed = await closeCase(caseId, { at, by: admin.email })
    if (!closed.ok) return refused(closed.refusal)
    const failed: string[] = []
    for (const id of picked.data.cases) {
      const other = await closeCase(id, { at, by: admin.email })
      if (!other.ok) failed.push(`email case ${id.slice(0, 8)}: ${describeRefusal(other.refusal)}`)
      else revalidatePath(`/admin/cases/${id}`)
    }
    for (const id of picked.data.smsTickets) {
      const ticket = await takeOverSmsTicket('closeByAdmin', id, {
        at,
        lastError: SMS_CLOSED_FROM_EMAIL,
      })
      if (!ticket.ok) failed.push(`text ticket ${id.slice(0, 8)}: ${ticket.refusal.reason}`)
      else revalidatePath(`/admin/support/${id}`)
    }
    revalidatePath('/admin/support')
    changed(caseId)
    return failed.length === 0
      ? { ok: true }
      : { ok: false, error: `Case closed, but not: ${failed.join('; ')}` }
  }
)

export const sendCaseDraft = adminAction(
  async (admin, caseId: string, draftedAt: string, body: string): Promise<CaseActionResult> => {
    const at = parseInstant(draftedAt)
    if (!at) return { ok: false, error: 'Unknown draft' }
    const text = bodySchema.safeParse(body)
    if (!text.success) return { ok: false, error: text.error.issues[0].message }
    const [supportCase, messages, requests] = await Promise.all([
      findSupportCase(caseId),
      listCaseMessages(caseId),
      listCaseChangeRequests(caseId),
    ])
    if (!supportCase) return { ok: false, error: 'Not updated: the row was not found' }
    const lastTurn = messages.findLast((message) => message.outcome !== null)
    const sent = await mailCaseDraft(caseId, {
      at: now(),
      draftedAt: at,
      from: AGENT_SENDER,
      body: text.data,
      sentBy: admin.email,
      tag: caseTag({ lastOutcome: lastTurn?.outcome ?? null }),
      step: stepAfterDraft(supportCase.draftTemplateId, requests),
    })
    return sent.ok ? changed(caseId) : sent
  }
)

export const discardCaseDraft = adminAction(
  async (admin, caseId: string, draftedAt: string): Promise<CaseActionResult> => {
    const at = parseInstant(draftedAt)
    if (!at) return { ok: false, error: 'Unknown draft' }
    const discarded = await discardDraft(caseId, { at: now(), draftedAt: at, by: admin.email })
    return discarded.ok ? changed(caseId) : refused(discarded.refusal)
  }
)

export const setAgentPaused = adminAction(
  async (admin, paused: boolean): Promise<CaseActionResult> => {
    await setAgentPause(paused === true, { by: admin.email, at: now() })
    revalidatePath('/admin/inbox')
    return { ok: true }
  }
)

export const sendTeamReply = adminAction(
  async (admin, caseId: string, subject: string, body: string): Promise<CaseActionResult> => {
    const parsedSubject = subjectSchema.safeParse(subject)
    if (!parsedSubject.success) return { ok: false, error: parsedSubject.error.issues[0].message }
    const text = bodySchema.safeParse(body)
    if (!text.success) return { ok: false, error: text.error.issues[0].message }
    const sent = await mailTeamReply(caseId, {
      at: now(),
      from: TEAM_SENDER,
      subject: parsedSubject.data,
      body: text.data,
      writtenBy: admin.email,
    })
    return sent.ok ? changed(caseId) : sent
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
  reason: z.enum(ADMIN_FLAG_REASONS),
  note: z.string().trim().max(2000),
})

const wordingSchema = z.object({
  text: z.string().trim().min(1, 'Write the wording you suggest').max(5000),
  note: z.string().trim().max(2000),
})

export const suggestWording = adminAction(
  async (
    admin,
    caseId: string,
    messageId: string | null,
    text: string,
    note: string
  ): Promise<CaseActionResult> => {
    const parsed = wordingSchema.safeParse({ text, note })
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
    const supportCase = await findSupportCase(caseId)
    if (!supportCase) return { ok: false, error: 'Not saved: the case was not found' }
    const reply = flaggedReply(supportCase, await listCaseMessages(caseId), messageId)
    if (!reply) return { ok: false, error: 'Not saved: that agent reply was not found' }
    if (reply.replyBody.trim() === parsed.data.text) {
      return { ok: false, error: 'Not saved: the wording is unchanged' }
    }
    await addAgentReplyFlag({
      caseId,
      ...reply,
      reason: 'WORDING',
      note: parsed.data.note,
      suggestedBody: parsed.data.text,
      flaggedBy: admin.email,
      at: now(),
    })
    return changed(caseId)
  }
)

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
      suggestedBody: null,
      flaggedBy: admin.email,
      at: now(),
    })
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
