'use server'

import { z } from 'zod'
import { flagView, isAgentReply, type FlagView } from '@/components/admin/inbox/agent-flags'
import {
  addAgentReplyFlag,
  editOwnFlag,
  listCaseFlags,
  removeOwnFlag,
} from '@/db/agent-reply-flags'
import { findSupportCase, listCaseMessages } from '@/db/support-cases'
import { ADMIN_FLAG_REASONS } from '@/db/types'
import { adminAction } from '@/lib/admin-session'
import { now } from '@/lib/dates'

export type FlagResult = { ok: true; flag: FlagView | null } | { ok: false; error: string }

export type FlagInput = { reason: string; text: string }

const inputSchema = z
  .object({
    reason: z.enum(ADMIN_FLAG_REASONS, 'Pick one of the two'),
    text: z.string().trim().max(5000, 'Keep it to 5000 characters or fewer'),
  })
  .refine(({ reason, text }) => reason !== 'WORDING' || text !== '', 'Write what you would say')
  .transform(({ reason, text }) =>
    reason === 'WORDING'
      ? { reason, note: '', suggestedBody: text }
      : { reason, note: text, suggestedBody: null }
  )

const NOT_YOURS: FlagResult = {
  ok: false,
  error: 'Not changed: the flag is gone or someone else wrote it',
}

async function flaggedText(caseId: string, messageId: string | null) {
  if (messageId === null) {
    return (await findSupportCase(caseId)) ? { replyBody: null, templateId: null } : null
  }
  const reply = (await listCaseMessages(caseId)).find((message) => message.id === messageId)
  return reply && isAgentReply(reply)
    ? { replyBody: reply.body, templateId: reply.templateId }
    : null
}

export const flagAgent = adminAction(
  async (
    admin,
    caseId: string,
    messageId: string | null,
    input: FlagInput
  ): Promise<FlagResult> => {
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
    const flagged = await flaggedText(caseId, messageId)
    if (!flagged) return { ok: false, error: 'Not flagged: it was not found' }
    const saved = (await listCaseFlags(caseId)).find(
      (flag) =>
        flag.flaggedBy === admin.email &&
        flag.messageId === messageId &&
        flag.reason === parsed.data.reason &&
        flag.note === parsed.data.note &&
        flag.suggestedBody === parsed.data.suggestedBody
    )
    if (saved) return { ok: true, flag: flagView(saved, admin.email) }
    const added = await addAgentReplyFlag({
      caseId,
      messageId,
      ...flagged,
      tag: null,
      ...parsed.data,
      flaggedBy: admin.email,
      at: now(),
    })
    return { ok: true, flag: flagView({ ...added, reason: parsed.data.reason }, admin.email) }
  }
)

export const editFlag = adminAction(
  async (admin, flagId: string, input: FlagInput): Promise<FlagResult> => {
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
    const edited = await editOwnFlag(flagId, admin.email, parsed.data)
    return edited ? { ok: true, flag: flagView(edited, admin.email) } : NOT_YOURS
  }
)

export const removeFlag = adminAction(async (admin, flagId: string): Promise<FlagResult> =>
  (await removeOwnFlag(flagId, admin.email)) ? { ok: true, flag: null } : NOT_YOURS
)
