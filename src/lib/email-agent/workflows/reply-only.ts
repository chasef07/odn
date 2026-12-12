import type { EmailAgentSubmission } from '@/db/email-agent'
import { SubmissionStatus, type DenialReason } from '@/db/types'
import { inclusiveDayCount, instantOf, todayET, type DateOnly } from '@/lib/dates'
import { ANSWERED_THRESHOLD, chartSummary, refuseAnswer } from '../knowledge'
import type { InboundEmail, KnowledgeGap, WorkflowDeps, WorkflowResult } from '../types'
import type { ReplyDetails } from '../extract-reply'
import { listSubmissions, replyOnly, senderAddress, toJason, verifySender } from './note-status'

export const REPLY_ONLY_TAGS = [
  'issue_or_eval_date',
  'date_over_7_days',
  'accommodations',
  'denied_followup',
  'duplicate_submission',
  'general_question',
] as const

export type ReplyOnlyTag = (typeof REPLY_ONLY_TAGS)[number]

export const PAST_DAYS_LIMIT = 7

export const DENIAL_EXPLANATIONS: Partial<Record<DenialReason, string>> = {
  Legal: "Our doctors aren't able to provide notes for jury duty, court or other legal matters.",
  '7+ days': 'Our doctors can only provide notes for absences of up to 7 days.',
  Duplicate: 'It was a duplicate of another request you had already submitted.',
  Accommodations:
    "Our doctors aren't able to include accommodations, restrictions or limits on duties on a note.",
  Other: 'This request falls outside what our doctors can provide through our service.',
}

type ReplyOnlyResult = WorkflowResult & { extracted: Record<string, unknown> }

export async function runReplyOnly(
  tag: Exclude<ReplyOnlyTag, 'date_over_7_days'>,
  email: InboundEmail,
  deps: WorkflowDeps
): Promise<ReplyOnlyResult> {
  const details = await deps.extractReplyDetails(email)
  if (details.followUp !== null) {
    return { extracted: { ...details }, ...toJason(`also asks for a ${details.followUp}`) }
  }

  switch (tag) {
    case 'issue_or_eval_date':
      return { extracted: { ...details }, ...replyOnly('cannot_modify') }
    case 'accommodations':
      return { extracted: { ...details }, ...replyOnly('not_able_to_include') }
    case 'general_question':
      return answerFromKnowledgeBase(email, deps)
    case 'denied_followup':
      return withSubmission(email, deps, details, restateDenial)
    case 'duplicate_submission':
      return checkDuplicate(email, deps, details)
  }
}

async function withSubmission(
  email: InboundEmail,
  deps: WorkflowDeps,
  details: ReplyDetails,
  run: (submission: EmailAgentSubmission) => WorkflowResult
): Promise<ReplyOnlyResult> {
  const identity = await deps.extract(email)
  const extracted = { ...identity, ...details }
  const verification = await verifySender(email, identity, deps)
  if (!verification.verified) return { extracted, ...verification.result }
  return { extracted, ...run(verification.submission) }
}

export function daysBeforeSubmission(day: DateOnly, submission: EmailAgentSubmission): number {
  return inclusiveDayCount(day, todayET(instantOf(submission.createdAt))) - 1
}

function restateDenial(submission: EmailAgentSubmission): WorkflowResult {
  if (submission.status !== SubmissionStatus.DENIED) {
    return toJason(`denied followup on ${submission.status}`)
  }
  const reason = submission.denialReason
  const explanation = reason === null ? undefined : DENIAL_EXPLANATIONS[reason]
  if (explanation === undefined) return toJason(`denial reason ${reason ?? 'missing'}`)
  return replyOnly('denied_restate', { reason: explanation })
}

async function checkDuplicate(
  email: InboundEmail,
  deps: WorkflowDeps,
  details: ReplyDetails
): Promise<ReplyOnlyResult> {
  const extracted = { ...details }
  const byEmail = await deps.findSubmissions({ by: 'email', email: senderAddress(email.from) })
  if (byEmail.length === 0) return { extracted, ...replyOnly('ask_reference') }
  if (byEmail.length === 1) return { extracted, ...toJason('duplicate not on record') }
  return { extracted, ...replyOnly('duplicate_check', { submissions: listSubmissions(byEmail) }) }
}

const MAX_GAP_LENGTH = 2000

function gapOf(email: InboundEmail): KnowledgeGap {
  return { question: email.bodyText.trim().slice(0, MAX_GAP_LENGTH) }
}

async function answerFromKnowledgeBase(
  email: InboundEmail,
  deps: WorkflowDeps
): Promise<ReplyOnlyResult> {
  const answered = await deps.judgeKnowledge(email)
  if (answered < ANSWERED_THRESHOLD) {
    return {
      extracted: { answered },
      ...toJason('knowledge gap'),
      knowledgeGap: gapOf(email),
    }
  }
  const written = await writeFromKnowledge(email, deps)
  return { ...written, extracted: { answered, ...written.extracted } }
}

export async function writeFromKnowledge(
  email: InboundEmail,
  deps: WorkflowDeps
): Promise<ReplyOnlyResult> {
  const chart = await chartFor(email, deps)
  const answer = await deps.answerFromKnowledge(email, chart)
  const extracted = { answerable: answer.answerable }
  if (!answer.answerable) {
    return { extracted, ...toJason('knowledge base cannot answer'), knowledgeGap: gapOf(email) }
  }
  const refused = refuseAnswer(answer.reply, chart)
  if (refused) return { extracted, ...toJason(`generated reply refused: ${refused}`) }
  return { extracted, ...replyOnly('kb_answer', { answer: answer.reply.trim() }) }
}

async function chartFor(email: InboundEmail, deps: WorkflowDeps): Promise<string | null> {
  const sender = senderAddress(email.from)
  const byEmail = await deps.findSubmissions({ by: 'email', email: sender })
  if (byEmail.length !== 1 || byEmail[0].email.trim().toLowerCase() !== sender) return null
  return chartSummary(byEmail[0])
}
