import type { AdminFlag } from '@/db/agent-reply-flags'
import { DECISION_REPLY_PREFIX } from '@/db/support-case-lifecycle'
import type { AdminFlagReason, SupportCaseMessage } from '@/db/types'
import { formatInstantET, instantOf } from '@/lib/dates'
import { AGENT_SENDER } from '@/lib/email-agent/senders'

export type FlagView = {
  id: string
  messageId: string | null
  reason: AdminFlagReason
  text: string
  byline: string
  mine: boolean
}

export function flagText(flag: Pick<AdminFlag, 'note' | 'suggestedBody'>): string {
  return flag.suggestedBody ?? flag.note
}

export function flagViews(flags: AdminFlag[], viewer: string): FlagView[] {
  return flags.map((flag) => flagView(flag, viewer))
}

export function flagView(flag: AdminFlag, viewer: string): FlagView {
  return {
    id: flag.id,
    messageId: flag.messageId,
    reason: flag.reason,
    text: flagText(flag),
    byline: `Flagged by ${flag.flaggedBy}, ${formatInstantET(instantOf(flag.createdAt))}`,
    mine: flag.flaggedBy === viewer,
  }
}

export function onWholeCase(flag: FlagView): boolean {
  return flag.messageId === null
}

export function isAgentReply(
  message: Pick<SupportCaseMessage, 'direction' | 'from' | 'templateId' | 'writtenBy'>
): boolean {
  return (
    message.direction === 'OUTBOUND' &&
    message.from === AGENT_SENDER &&
    message.writtenBy === null &&
    message.templateId?.startsWith(DECISION_REPLY_PREFIX) !== true
  )
}
