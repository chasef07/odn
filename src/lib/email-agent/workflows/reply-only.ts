import type { EmailAgentSubmission } from '@/db/email-agent'
import { SubmissionStatus, type DenialReason } from '@/db/types'
import { inclusiveDayCount, instantOf, todayET, type DateOnly } from '@/lib/dates'
import { ANSWERED_THRESHOLD, chartSummary, chosenEntries, refuseAnswer } from '../knowledge'
import { renderTemplate } from '../templates'
import type { InboundEmail, KnowledgeGap, WorkflowDeps, WorkflowResult } from '../types'
import type { ReplyDetails } from '../extract-reply'
import { listSubmissions, replyOnly, senderAddress, toJason, verifySender } from './note-status'
import { ASKS_REFUND } from './queue'

export const NO_RESTRICTIONS =
  /\b(no|without|free of|not have|n't have)( any)?( (work|work-related|physical|medical|activity|duty))? (restrictions?|limitations?|limits)\b|\bunrestricted\b|\brestriction[- ]free\b|\bfull duty\b|\bsin restricciones\b/i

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
  const isTheChange = tag === 'accommodations' && NO_RESTRICTIONS.test(email.bodyText)
  if (details.followUp !== null && !(isTheChange && details.followUp === 'change')) {
    return { extracted: { ...details }, ...toJason(`also asks for a ${details.followUp}`) }
  }

  switch (tag) {
    case 'issue_or_eval_date':
      return { extracted: { ...details }, ...replyOnly('cannot_modify') }
    case 'accommodations':
      if (NO_RESTRICTIONS.test(email.bodyText)) {
        return withSubmission(tag, email, deps, details, askNoRestrictions)
      }
      if (email.caseState?.lastReply === 'not_able_to_include') {
        return { extracted: { ...details }, ...answerNotAbleToInclude(email.bodyText) }
      }
      return { extracted: { ...details }, ...replyOnly('not_able_to_include') }
    case 'general_question':
      return writeFromKnowledge(email, deps)
    case 'denied_followup':
      return withSubmission(tag, email, deps, details, restateDenial)
    case 'duplicate_submission':
      return checkDuplicate(email, deps, details)
  }
}

const WANTS_NOTE =
  /\b(still|just|keep|take|want|like|need)\b[^.!?]*\bnote\b|\b(that'?s|it'?s|that is|it is) (fine|ok(ay)?)\b|\bquiero la nota\b/i

const ASKS_ACCOMMODATION = /\b(restrict|accommodat|limit|lift|dut(y|ies)|work from home|remote)/i

function answerNotAbleToInclude(text: string): WorkflowResult {
  if (ASKS_REFUND.test(text))
    return toJason('asks about a refund after we could not include accommodations')
  if (WANTS_NOTE.test(text) && !ASKS_ACCOMMODATION.test(text)) return replyOnly('note_kept')
  return toJason('unclear answer after we could not include accommodations')
}

function askNoRestrictions(submission: EmailAgentSubmission): WorkflowResult {
  return {
    actions: [],
    reply: renderTemplate('queued_review'),
    toJason: null,
    queue: {
      kind: 'REVIEW',
      submissionId: submission.id,
      proposed: { noRestrictions: true },
      summary: 'Note should state no restrictions',
      reason: 'patient asks the note to state there are no restrictions',
    },
  }
}

async function withSubmission(
  tag: ReplyOnlyTag,
  email: InboundEmail,
  deps: WorkflowDeps,
  details: ReplyDetails,
  run: (submission: EmailAgentSubmission) => WorkflowResult
): Promise<ReplyOnlyResult> {
  const identity = await deps.extract(email)
  const extracted = { ...identity, ...details }
  const verification = await verifySender(email, identity, deps, tag)
  if (!verification.verified) return { extracted, ...verification.result }
  return { extracted, ...run(verification.submission), submissionId: verification.submission.id }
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
  if (byEmail.length === 0) {
    return withSubmission('duplicate_submission', email, deps, details, notOnRecord)
  }
  if (byEmail.length === 1) return { extracted, ...notOnRecord() }
  return { extracted, ...replyOnly('duplicate_check', { submissions: listSubmissions(byEmail) }) }
}

function notOnRecord(): WorkflowResult {
  return toJason('duplicate not on record')
}

const MAX_GAP_LENGTH = 2000

function gapOf(email: InboundEmail): KnowledgeGap {
  return { question: email.bodyText.trim().slice(0, MAX_GAP_LENGTH) }
}

export async function writeFromKnowledge(
  email: InboundEmail,
  deps: WorkflowDeps
): Promise<ReplyOnlyResult> {
  const chart = email.snapshot ? chartSummary(email.snapshot) : null
  const known = await deps.knowledgeEntries()
  const answer = await deps.answerFromKnowledge(email, chart, known)
  const entries = answer.answerable ? chosenEntries(answer.entryIds, known) : null
  const extracted = { answerable: answer.answerable, entryIds: answer.entryIds }
  if (entries === null) {
    return { extracted, ...toJason('knowledge base cannot answer'), knowledgeGap: gapOf(email) }
  }
  const answered = await deps.judgeKnowledge(email, { entries, chart })
  if (answered < ANSWERED_THRESHOLD) {
    return {
      extracted: { ...extracted, answered, draft: answer.reply },
      ...toJason('knowledge gap'),
      knowledgeGap: gapOf(email),
    }
  }
  const refused = refuseAnswer(answer.reply, chart, entries)
  if (refused) {
    return {
      extracted: { ...extracted, answered },
      ...toJason(`generated reply refused: ${refused}`),
    }
  }
  return {
    extracted: { ...extracted, answered },
    actions: [],
    reply: renderTemplate('kb_answer', { answer: answer.reply.trim() }, answer.language),
    toJason: null,
  }
}
