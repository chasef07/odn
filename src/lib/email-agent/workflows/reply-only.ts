import type { EmailAgentSubmission } from '@/db/email-agent'
import { SubmissionStatus, type DenialReason } from '@/db/types'
import { formatDateOnly, inclusiveDayCount, instantOf, todayET } from '@/lib/dates'
import { checkFaqGrounding } from '../faq'
import { renderTemplate } from '../templates'
import type { InboundEmail, WorkflowDeps, WorkflowResult } from '../types'
import type { ReplyDetails } from '../extract-reply'
import { listSubmissions, senderAddress, verifiedSubmission } from './note-status'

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
  Legal: "Our doctors aren't able to provide notes for legal matters.",
  '7+ days':
    'Our doctors can only excuse absences within the 7 days before a request is submitted.',
  Duplicate: 'It matched another request you had already submitted.',
  Accommodations:
    "Our doctors aren't able to include accommodations, restrictions or limits on duties on a note.",
  Other: 'This request falls outside what our doctors can provide through our service.',
}

type ReplyOnlyResult = WorkflowResult & { extracted: Record<string, unknown> }

export async function runReplyOnly(
  tag: ReplyOnlyTag,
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
      return answerFromFaq(email, deps)
    case 'date_over_7_days':
      return withSubmission(email, deps, details, (submission) => excuseWindow(details, submission))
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
  const verified = await verifiedSubmission(email, identity, deps)
  if (!verified.ok) return { extracted, ...verified.result }
  return { extracted, ...run(verified.submission) }
}

function excuseWindow(details: ReplyDetails, submission: EmailAgentSubmission): WorkflowResult {
  if (details.firstDay === null) return toJason('first day not given')
  const submittedOn = todayET(instantOf(submission.createdAt))
  const daysBefore = inclusiveDayCount(details.firstDay, submittedOn) - 1
  if (daysBefore <= PAST_DAYS_LIMIT) return toJason(`first day within ${PAST_DAYS_LIMIT} days`)
  return replyOnly('cannot_excuse', {
    submittedOn: formatDateOnly(submittedOn),
    firstDay: formatDateOnly(details.firstDay),
  })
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

async function answerFromFaq(email: InboundEmail, deps: WorkflowDeps): Promise<ReplyOnlyResult> {
  const draft = await deps.writeFaqAnswer(email)
  const grounding = checkFaqGrounding(draft)
  if (!grounding.ok) {
    return { extracted: { ...draft, problem: grounding.problem }, ...toJason('faq not grounded') }
  }
  return { extracted: { ...draft }, ...replyOnly('faq_answer', { answer: draft.answer }) }
}

function replyOnly(...args: Parameters<typeof renderTemplate>): WorkflowResult {
  return { actions: [], reply: renderTemplate(...args), toJason: null }
}

function toJason(reason: string): WorkflowResult {
  return { actions: [], reply: null, toJason: { reason } }
}
