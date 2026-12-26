import type { EmailAgentSubmission } from '@/db/email-agent'
import { SubmissionStatus } from '@/db/types'
import { formatDateOnly, inclusiveDayCount, instantOf, todayET } from '@/lib/dates'
import type { DATE_TAGS } from '@/lib/email-agent/classify'
import type { RequestDetails } from '../extract-request'
import type { InboundEmail, Workflow, WorkflowDeps, WorkflowResult } from '../types'
import { replyOnly, verifySender } from './note-status'
import { KNOWLEDGE_BASE } from '../knowledge-base'
import {
  handToTeam,
  noteDays,
  runQueueRequestFor,
  runWhileReviewing,
  underReview,
  type NoteDays,
} from './queue'
import { PAST_DAYS_LIMIT, daysBeforeSubmission, runReplyOnly } from './reply-only'

export type DateTag = (typeof DATE_TAGS)[number]

type DatesResult = WorkflowResult & { workflow: Workflow; extracted: Record<string, unknown> }

const NAMES_ISSUE_DATE =
  /(?<![-\w])(issue date|date of issue|issued on|date issued|evaluation|evaluated|eval date)\b/i

export async function runDates(
  tag: DateTag,
  email: InboundEmail,
  deps: WorkflowDeps,
  by: Workflow['by']
): Promise<DatesResult> {
  const details = await deps.extractRequest(email)
  const asked = details.firstDay !== null || details.lastDay !== null
  const issueDate =
    details.aboutIssueDate === true ||
    (details.aboutIssueDate === null &&
      NAMES_ISSUE_DATE.test(`${email.subject}\n${email.bodyText}`))
  if (issueDate && (tag === 'issue_or_eval_date' || !asked)) {
    const result = await runReplyOnly('issue_or_eval_date', email, deps)
    return {
      ...result,
      workflow: { tag: 'issue_or_eval_date', by: tag === 'issue_or_eval_date' ? by : 'dates' },
      extracted: { ...details, ...result.extracted },
    }
  }
  const identity = await deps.extract(email)
  const extracted = { ...identity, ...details }
  const verification = await verifySender(email, identity, deps, tag)
  if (!verification.verified) {
    return { ...verification.result, workflow: { tag, by }, extracted }
  }
  const { submission } = verification
  const submissionId = submission.id
  if (tag === 'issue_or_eval_date' && details.aboutIssueDate === null && !asked) {
    const reason = 'issue_or_eval_date, but the message names neither that date nor new dates'
    const handed = handToTeam('dates_wrong', email, submission, details, reason)
    return { ...handed, workflow: { tag, by }, extracted, submissionId }
  }
  const { firstDay } = details
  if (firstDay !== null && daysBeforeSubmission(firstDay, submission) > PAST_DAYS_LIMIT) {
    const reply = replyOnly('cannot_excuse', {
      submittedOn: formatDateOnly(todayET(instantOf(submission.createdAt))),
      firstDay: formatDateOnly(firstDay),
    })
    const over: Workflow = {
      tag: 'date_over_7_days',
      by: tag === 'date_over_7_days' ? by : 'dates',
    }
    return { ...reply, workflow: over, extracted, submissionId }
  }
  if (underReview(submission)) {
    return {
      ...runWhileReviewing(tag, email, submission, details),
      workflow: { tag: 'dates_wrong', by: tag === 'dates_wrong' ? by : 'dates' },
      extracted,
      submissionId,
    }
  }
  if (newAbsence(details, submission)) {
    return {
      ...replyOnly('kb_answer', { answer: newRequestAnswer() }),
      workflow: { tag: 'general_question', by: 'dates' },
      extracted,
      submissionId,
    }
  }
  const dated = dateTag(tag, details, submission)
  const workflow: Workflow = { tag: dated, by: dated === tag ? by : 'dates' }
  return {
    ...runQueueRequestFor(dated, email, submission, details),
    workflow,
    extracted,
    submissionId,
  }
}

function newRequestAnswer(): string {
  const entry = KNOWLEDGE_BASE.find((found) => found.id === 'new_request')
  if (!entry) throw new Error('the knowledge base has no new_request entry')
  return entry.answer
}

function newAbsence(
  { firstDay, lastDay, dateChange }: Pick<RequestDetails, 'firstDay' | 'lastDay' | 'dateChange'>,
  submission: EmailAgentSubmission
): boolean {
  if (dateChange === 'correction') return false
  if (firstDay === null || submission.status !== SubmissionStatus.APPROVED) return false
  if (lastDay !== null && inclusiveDayCount(firstDay, lastDay) < 1) return false
  return inclusiveDayCount(noteDays(submission).last, firstDay) > 2
}

function onlyLonger(
  { firstDay, lastDay }: Pick<RequestDetails, 'firstDay' | 'lastDay'>,
  note: NoteDays
): boolean {
  return (
    lastDay !== null &&
    (firstDay === null || firstDay === note.first) &&
    inclusiveDayCount(note.last, lastDay) > 1
  )
}

function dateTag(
  tag: DateTag,
  details: Pick<
    RequestDetails,
    'firstDay' | 'lastDay' | 'dateChange' | 'extensionReason' | 'symptomsContinue'
  >,
  submission: EmailAgentSubmission
): 'extension' | 'dates_wrong' {
  const { firstDay, lastDay, dateChange } = details
  const startOnly = firstDay !== null && lastDay === null
  if (dateChange === 'correction' || startOnly) return 'dates_wrong'
  const note = noteDays(submission)
  if (dateChange === 'more_time' || onlyLonger(details, note)) return 'extension'
  const bothDays = firstDay !== null && lastDay !== null
  const startsAfterNote = firstDay !== null && inclusiveDayCount(note.last, firstDay) > 1
  const stillSick = details.extensionReason !== null || details.symptomsContinue === true
  if (tag === 'extension') {
    return bothDays && !stillSick && !startsAfterNote ? 'dates_wrong' : 'extension'
  }
  if (tag === 'dates_wrong' || bothDays || lastDay === null) return 'dates_wrong'
  return inclusiveDayCount(note.last, lastDay) > 1 ? 'extension' : 'dates_wrong'
}
