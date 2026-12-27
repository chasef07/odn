import type { EmailAgentSubmission } from '@/db/email-agent'
import { refundState } from '@/db/submission-lifecycle'
import { SubmissionStatus } from '@/db/types'
import { isDeepStrictEqual } from 'node:util'
import { dateOnlyFromUtcDate, formatDateOnly, inclusiveDayCount, type DateOnly } from '@/lib/dates'
import type { IntentTag } from '@/lib/email-agent/classify'
import { maybeOnlyUpdatesPatient } from '@/lib/maybe-reasons'
import type { NoteStatusExtraction } from '../extract'
import { squash, type RefundReason, type RequestDetails } from '../extract-request'
import { refundReasonLabel } from '../labels'
import { renderTemplate, type TemplateId } from '../templates'
import type {
  CaseRequest,
  EmailAttachment,
  InboundEmail,
  QueueRequest,
  WorkflowDeps,
  WorkflowResult,
} from '../types'
import { hasSent } from '../communicate'
import { answerWhileReviewing, repeatMaybeQuestion, toJason, verifySender } from './note-status'

export const QUEUE_TAGS = [
  'extension',
  'dates_wrong',
  'diagnosis_change',
  'refund',
  'maybe_reply',
  'employer_declined',
  'form',
  'under_18',
] as const satisfies readonly IntentTag[]

export type QueueTag = (typeof QUEUE_TAGS)[number]

export const QUEUE_ASKS = [
  'ask_extension_reason',
  'ask_symptoms_continue',
  'ask_extension_day',
  'ask_extension_dates',
  'ask_correct_dates',
  'diagnosis_privacy',
  'ask_diagnosis',
  'ask_refund_reason',
  'employer_feedback',
  'school_feedback',
  'refund_confirm_void',
  'ask_employer_change',
  'ask_form_pdf',
] as const satisfies readonly TemplateId[]

type AskId = (typeof QUEUE_ASKS)[number]

type QueuedId =
  | 'queued_extension'
  | 'queued_dates'
  | 'queued_diagnosis'
  | 'queued_refund'
  | 'queued_refund_duplicate'
  | 'queued_maybe_reply'
  | 'queued_maybe_over_limit'
  | 'queued_form'
  | 'queued_review'
  | 'queued_while_reviewing'

type Request = {
  tag: QueueTag
  email: InboundEmail
  submission: EmailAgentSubmission
  details: RequestDetails
}

export function isQueueTag(tag: IntentTag): tag is QueueTag {
  return (QUEUE_TAGS as readonly IntentTag[]).includes(tag)
}

export async function runQueueRequest(
  tag: QueueTag,
  email: InboundEmail,
  identity: NoteStatusExtraction,
  details: RequestDetails,
  deps: WorkflowDeps
): Promise<WorkflowResult> {
  const verification = await verifySender(email, identity, deps, tag)
  if (!verification.verified) return verification.result
  const { submission } = verification
  const answered = withDeclinedRefund(email, await maybeAnswer(tag, email, details, deps))
  if (asksWhereItIs(tag, submission, answered)) {
    return { ...(await answerWhileReviewing(email, submission, deps)), submissionId: submission.id }
  }
  return { ...runQueueRequestFor(tag, email, submission, answered), submissionId: submission.id }
}

export function withDeclinedRefund(email: InboundEmail, details: RequestDetails): RequestDetails {
  return declinesRefund(email) ? { ...details, refundRequest: 'not_asking' } : details
}

function asksWhereItIs(
  tag: QueueTag,
  submission: EmailAgentSubmission,
  details: RequestDetails
): boolean {
  return (
    tag === 'employer_declined' &&
    underReview(submission) &&
    !wantsRefund(details) &&
    details.employerFeedback === null &&
    details.requestedChange === null &&
    details.firstDay === null &&
    details.lastDay === null
  )
}

export const EMPTY_REPLY_THRESHOLD = 0.5

async function maybeAnswer(
  tag: QueueTag,
  email: InboundEmail,
  details: RequestDetails,
  deps: WorkflowDeps
): Promise<RequestDetails> {
  if (tag !== 'maybe_reply') return details
  if ((await deps.emptyReply(email)) >= EMPTY_REPLY_THRESHOLD) {
    return { ...details, maybeAnswerSummary: null }
  }
  return { ...details, maybeAnswerSummary: details.maybeAnswerSummary ?? quotedAnswer(email) }
}

function quotedAnswer(email: InboundEmail): string | null {
  const words = patientWordsSinceUs(email).slice(0, MAX_ANSWER_QUOTE)
  return words === '' ? null : `Patient replied: ${words}`
}

function patientWordsSinceUs(email: InboundEmail): string {
  const history = email.history ?? []
  const since = history.findLastIndex((message) => message.from !== 'patient') + 1
  return [
    ...history.slice(since).map((message) => message.text.replace(/^Subject: .*\n\n/, '')),
    email.bodyText,
  ]
    .map((text) => text.trim())
    .filter((text) => text !== '')
    .join('\n\n')
}

export function underReview(submission: EmailAgentSubmission): boolean {
  if (submission.status === SubmissionStatus.PENDING_REVIEW) return true
  return (
    submission.status === SubmissionStatus.MAYBE && maybeOnlyUpdatesPatient(submission.maybeReason)
  )
}

export function runWhileReviewing(
  tag: IntentTag,
  email: InboundEmail,
  submission: EmailAgentSubmission,
  details: RequestDetails
): WorkflowResult {
  const request = { tag: 'dates_wrong' as const, email, submission, details }
  const reason = 'patient asked for a change while the doctor is still reviewing the request'
  const days = newDays(request)
  if (days) {
    return queue(request, 'queued_while_reviewing', {
      kind: 'DATES',
      proposed: { firstDay: days.first, lastDay: days.last },
      summary: `Change the dates ${daysChange(noteDays(submission), days)} (still under review)`,
      reason,
    })
  }
  return queue(request, 'queued_while_reviewing', {
    kind: 'REVIEW',
    proposed: given(details),
    summary: `${tag} while the request is under review`,
    reason,
  })
}

export function runQueueRequestFor(
  tag: QueueTag,
  email: InboundEmail,
  submission: EmailAgentSubmission,
  details: RequestDetails
): WorkflowResult {
  const request = { tag, email, submission, details }
  const result = runTag(request)
  return statusFollowUp(request, result) ?? result
}

function runTag(request: Request): WorkflowResult {
  if (answersVoidWarning(request)) return afterVoidWarning(request)
  switch (request.tag) {
    case 'extension':
      return extension(request)
    case 'dates_wrong':
      return datesWrong(request)
    case 'diagnosis_change':
      return diagnosisChange(request)
    case 'refund':
      return refund(request)
    case 'maybe_reply':
      return maybeReply(request)
    case 'employer_declined':
      return employerDeclined(request)
    case 'form':
      return form(request)
    case 'under_18':
      return review(request, 'patient is under 18')
  }
}

function extension(request: Request): WorkflowResult {
  const notApproved = requireStatus(request, SubmissionStatus.APPROVED)
  if (notApproved) return notApproved
  const { symptomsContinue, firstDay, lastDay } = request.details
  const extensionReason =
    request.details.extensionReason ?? (symptomsContinue ? 'symptoms continue' : null)
  const current = noteDays(request.submission)
  const dayToChange = extensionDay(firstDay, lastDay, current, request.details.dayToChange)

  if (extensionReason === null) return ask(request, 'ask_extension_reason')
  if (symptomsContinue === null) return ask(request, 'ask_symptoms_continue')
  if (!symptomsContinue) return review(request, 'extension asked, but symptoms have stopped')
  if (dayToChange === null) return ask(request, 'ask_extension_day')

  const needsFirst = dayToChange !== 'last'
  const needsLast = dayToChange !== 'first'
  if (needsFirst && (firstDay === null || firstDay === current.first)) {
    return ask(request, 'ask_extension_dates', { which: 'start' })
  }
  if (needsLast && (lastDay === null || lastDay === current.last)) {
    return ask(request, 'ask_extension_dates', { which: 'end' })
  }
  if (!inOrder(needsFirst ? firstDay : current.first, needsLast ? lastDay : current.last)) {
    const which =
      dayToChange === 'both' ? 'start and end' : dayToChange === 'first' ? 'start' : 'end'
    return ask(request, 'ask_extension_dates', { which })
  }

  return queue(request, 'queued_extension', {
    kind: 'EXTENSION',
    proposed: {
      reason: extensionReason,
      symptomsContinue: true,
      dayToChange,
      ...(needsFirst && { firstDay }),
      ...(needsLast && { lastDay }),
    },
    summary: `Extend the note ${daysChange(current, {
      first: (needsFirst ? firstDay : null) ?? current.first,
      last: (needsLast ? lastDay : null) ?? current.last,
    })}`,
    reason: 'patient asked to extend the note',
  })
}

function datesWrong(request: Request): WorkflowResult {
  const { firstDay, lastDay, dateChange, dayToChange, requestedChange } = request.details
  const namesNoDays = firstDay === null && lastDay === null
  if (namesNoDays && dateChange === null && dayToChange === null && requestedChange !== null) {
    return review(request, 'patient asks for a change that is not about the excused days')
  }
  return dates(request, 'patient says the dates on the note are wrong', {})
}

function stillSick({ extensionReason, symptomsContinue }: RequestDetails): boolean {
  return extensionReason !== null || symptomsContinue === true
}

function askForMoreDays(request: Request): WorkflowResult {
  const details = {
    ...request.details,
    dayToChange: 'last' as const,
    firstDay: null,
    lastDay: null,
  }
  return extension({ ...request, details })
}

function dates(request: Request, reason: string, extra: Record<string, unknown>): WorkflowResult {
  const notApproved = requireStatus(request, SubmissionStatus.APPROVED)
  if (notApproved) return notApproved
  const days = newDays(request)
  if (days === null) return ask(request, 'ask_correct_dates')
  const { firstDay, lastDay } = request.details
  const named = firstDay === null ? 'last' : lastDay === null ? 'first' : null
  const current = noteDays(request.submission)
  if (days.first === current.first && days.last === current.last) {
    if (stillSick(request.details)) return askForMoreDays(request)
    return named === null
      ? reply('already_covered', {
          firstDay: formatDateOnly(current.first),
          lastDay: formatDateOnly(current.last),
        })
      : ask(request, 'ask_correct_dates')
  }
  return queue(request, 'queued_dates', {
    kind: 'DATES',
    proposed: { firstDay: days.first, lastDay: days.last, ...extra },
    summary: `Change the dates ${daysChange(current, days)}${named ? `; patient named only the ${named} day` : ''}`,
    reason,
  })
}

function newDays({ submission, details }: Request): NoteDays | null {
  const { firstDay, lastDay } = details
  if (firstDay === null && lastDay === null) return null
  const current = noteDays(submission)
  const days = { first: firstDay ?? current.first, last: lastDay ?? current.last }
  return inOrder(days.first, days.last) ? days : null
}

function daysChange(from: NoteDays, to: NoteDays): string {
  const before = inclusiveDayCount(from.first, from.last)
  const after = inclusiveDayCount(to.first, to.last)
  const difference =
    after === before
      ? ''
      : `, ${dayCount(Math.abs(after - before))} ${after > before ? 'longer' : 'shorter'}`
  return `from ${from.first} through ${from.last} (${dayCount(before)}) to ${to.first} through ${to.last} (${dayCount(after)})${difference}`
}

function dayCount(days: number): string {
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

function diagnosisChange(request: Request): WorkflowResult {
  const notApproved = requireStatus(request, SubmissionStatus.APPROVED)
  if (notApproved) return notApproved
  const { diagnosis, diagnosisAuthorized } = request.details

  const answers = patientMessagesAfter(request.email, 'diagnosis_privacy')
  if (answers === null) return ask(request, 'diagnosis_privacy')
  if (diagnosisAuthorized === false) return reply('diagnosis_not_added')
  if (diagnosis === null) return ask(request, 'ask_diagnosis')
  const authorization = consent(answers, request.details)
  if (!authorization) return ask(request, 'diagnosis_privacy')

  return queue(request, 'queued_diagnosis', {
    kind: 'DIAGNOSIS',
    proposed: { diagnosis, authorization },
    summary: `Add the diagnosis: ${diagnosis}`,
    reason: 'patient authorized a diagnosis on the note after the privacy recommendation',
  })
}

export function wantsRefund({ refundRequest, newestAsksRefund }: RequestDetails): boolean {
  if (newestAsksRefund === false) return false
  return refundRequest === 'asks' || refundRequest === 'insists'
}

function refund(request: Request): WorkflowResult {
  const { refundRequest, refundDetails } = request.details
  if (refundRequest === 'not_asking') {
    const step = declinedNextStep(request)
    if (step !== null && helpOffered(request.email)) return employerDeclined(request)
    if (step === 'change_dates' && request.submission.status === SubmissionStatus.APPROVED) {
      return dates(request, 'patient keeps the note and asks for other dates', {})
    }
    return notAskingForRefund(request)
  }
  if (refundState(request.submission.stripeRefundId) !== 'none') {
    return reply('refund_already_started')
  }
  const refundReason = refundReasonOf(request)
  if (refundReason === null) return ask(request, 'ask_refund_reason')
  if (refundReason === 'duplicate_charge') {
    return queue(request, 'queued_refund_duplicate', {
      kind: 'REVIEW',
      proposed: { reason: refundReason, details: refundDetails },
      summary: 'Patient says they were charged twice',
      reason: 'duplicate charge: check the payments before refunding anything',
    })
  }
  if (
    refundReason === 'not_accepted' &&
    request.submission.status === SubmissionStatus.APPROVED &&
    refundRequest !== 'insists'
  ) {
    const { employerFeedback } = request.details
    const offered = helpOffered(request.email)
    if (!offered && employerFeedback === null) return reply(feedbackQuestion(request))
    if (!offered && !hasSent(request.email, 'ask_refund_reason')) {
      return reply('refund_confirm_void')
    }
    const change = changeFirst(request)
    if (change) return change
    if (offered && employerFeedback !== null && !wantsRefund(request.details)) {
      return employerDeclined(request)
    }
  }
  return queueRefund(request, refundReason, refundDetails)
}

function answersVoidWarning({ tag, email, submission }: Request): boolean {
  return (
    (tag === 'refund' || tag === 'employer_declined') &&
    email.caseState?.lastReply === 'refund_confirm_void' &&
    refundState(submission.stripeRefundId) === 'none'
  )
}

function afterVoidWarning(request: Request): WorkflowResult {
  const { details, email } = request
  const saysYes = bareYes(email.bodyText)
  const moneyOnly = saysYes || details.refundRequest === 'insists'
  const change = moneyOnly ? null : changeFirst(request)
  if (change) return change
  if (saysYes || wantsRefund(details)) {
    const refundReason = details.refundReason ?? 'not_accepted'
    return refund({ ...request, details: { ...details, refundRequest: 'insists', refundReason } })
  }
  if (details.refundRequest === 'not_asking') {
    return review(request, 'patient no longer asks for the refund')
  }
  return review(request, 'patient has not said yes to a refund that voids the note')
}

function queueRefund(
  request: Request,
  reason: RefundReason,
  details: string | null
): WorkflowResult {
  return queue(request, 'queued_refund', {
    kind: 'REFUND',
    proposed: { reason, details },
    summary: `Refund request: ${refundReasonLabel(reason)}`,
    reason: 'patient asked for a refund',
  })
}

function refundReasonOf({ email, submission, details }: Request): RefundReason | null {
  const stated = details.refundReason ?? (details.refundDetails === null ? null : 'other')
  if (stated !== null) return stated
  if (submission.status === SubmissionStatus.DENIED) return 'denied_wants_money_back'
  const needsNoReason =
    submission.status === SubmissionStatus.MAYBE ||
    hasSent(email, 'ask_refund_reason') ||
    helpOffered(email)
  return needsNoReason ? 'other' : null
}

function teamWrote(email: InboundEmail): boolean {
  return (email.history ?? []).some((message) => message.from === 'team')
}

function notAskingForRefund(request: Request): WorkflowResult {
  const answer = request.details.maybeAnswerSummary ?? quotedAnswer(request.email)
  if (request.submission.status === SubmissionStatus.MAYBE && answer !== null) {
    return queueMaybeAnswer(request, answer)
  }
  return review(request, 'patient mentions a refund but is not asking for one')
}

function maybeReply(request: Request): WorkflowResult {
  const notMaybe = requireStatus(request, SubmissionStatus.MAYBE)
  if (notMaybe) return notMaybe
  if (wantsRefund(request.details)) return refund(request)
  const summary = request.details.maybeAnswerSummary
  if (summary === null) return repeatMaybeQuestion(request.submission)
  return queueMaybeAnswer(request, summary)
}

function queueMaybeAnswer(request: Request, summary: string): WorkflowResult {
  const { firstDay, lastDay } = request.details
  const item = {
    kind: 'MAYBE_REPLY' as const,
    proposed: { summary, ...(firstDay && { firstDay }), ...(lastDay && { lastDay }) },
    summary,
    reason: "patient answered the doctor's question",
  }
  const limit = request.submission.maybeApprovedDays
  const bothDays = firstDay !== null && lastDay !== null && inOrder(firstDay, lastDay)
  const asked = bothDays ? inclusiveDayCount(firstDay, lastDay) : 0
  if (limit === null || asked <= limit) return queue(request, 'queued_maybe_reply', item)
  return queue(
    request,
    'queued_maybe_over_limit',
    { ...item, summary: `${summary} (${dayCount(asked)}, the limit is ${limit})` },
    { limit: dayCount(limit), asked: dayCount(asked) }
  )
}

const MAX_ANSWER_QUOTE = 2000

export const ASKS_REFUND =
  /\b(refund|money back|reimburse|reembols|return my money|devolv\w*\s+(?:(?:mi|el)\s+)?dinero|devuelv\w*\s+(?:(?:mi|el)\s+)?dinero)/i

const MAY_ASK_REFUND = /\bmy money\b|\bcancel|\bdinero\b/i

const DECLINES_REFUND =
  /(?:\bnot|n['’]?t|\bnever|\bno longer)\s+(?:ask|want|need|request|look)(?:ing)?(?:\s+for)?(?:\s+(?:a|an|the|my|any))?\s+(?:refund|money back)\b|\bno\s+(?:quiero|necesito|pido|estoy pidiendo)\s+(?:(?:un|el|mi|ning[uú]n)\s+)?reembolso\b/i

const STATES_CONDITION =
  /\b(diagnos[ie]s|condition|reason for (my|the) absence|why i was (absent|out))\b/i

function patientSaid(email: InboundEmail, words: RegExp): boolean {
  const earlier = (email.history ?? []).filter((m) => m.from === 'patient').map((m) => m.text)
  return [...earlier, email.bodyText].some((text) => words.test(text))
}

const HELP_OFFERS = [
  'employer_feedback',
  'school_feedback',
  'refund_confirm_void',
] as const satisfies readonly TemplateId[]

function helpOffered(email: InboundEmail): boolean {
  return HELP_OFFERS.some((id) => hasSent(email, id)) || teamWrote(email)
}

function feedbackQuestion({ submission }: Request): 'school_feedback' | 'employer_feedback' {
  return submission.notePurpose === 'school' ? 'school_feedback' : 'employer_feedback'
}

function changeAsked({ requestedChange }: RequestDetails): string | null {
  return requestedChange !== null && ASKS_REFUND.test(requestedChange) ? null : requestedChange
}

type ChangeStep = Exclude<RequestDetails['employerNextStep'], 'refund' | null>

function declinedNextStep(request: Request): ChangeStep | null {
  const { details, email } = request
  const { firstDay, lastDay, employerNextStep } = details
  const current = noteDays(request.submission)
  const namesNewDays =
    (firstDay !== null && firstDay !== current.first) ||
    (lastDay !== null && lastDay !== current.last)
  const repeatsNoteDays = firstDay === current.first && lastDay === current.last
  const unsupported =
    employerNextStep === 'refund' ||
    (employerNextStep === 'change_dates' && repeatsNoteDays) ||
    (employerNextStep === 'other_change' &&
      details.requestedChange !== null &&
      changeAsked(details) === null) ||
    (employerNextStep === 'add_diagnosis' && !patientSaid(email, STATES_CONDITION))
  if (employerNextStep !== null && employerNextStep !== 'refund' && !unsupported) {
    return employerNextStep
  }
  const bothDays = firstDay !== null && lastDay !== null
  if (namesNewDays && bothDays && !wantsRefund(details)) return 'change_dates'
  return changeAsked(details) === null ? null : 'other_change'
}

function changeFirst(request: Request): WorkflowResult | null {
  const step = declinedNextStep(request)
  if (!wantsRefund(request.details)) return step === null ? null : employerDeclined(request)
  const complete =
    (step === 'change_dates' && newDays(request) !== null) ||
    (step === 'other_change' && changeAsked(request.details) !== null)
  const change = complete ? changeNote(request) : null
  return change?.queue ? change : null
}

export function declinesRefund(email: InboundEmail): boolean {
  return DECLINES_REFUND.test(email.bodyText) && !mayAskRefund(email)
}

export function mayAskRefund(email: InboundEmail): boolean {
  const firstMessage = (email.history ?? []).every((message) => message.from !== 'patient')
  return (
    mentionsRefund(email) ||
    MAY_ASK_REFUND.test(email.bodyText) ||
    (firstMessage && ASKS_REFUND.test(email.subject))
  )
}

export function mentionedRefundBefore(email: InboundEmail): boolean {
  return (email.history ?? []).some(
    ({ from, text }) => from === 'patient' && ASKS_REFUND.test(text.replace(DECLINES_REFUND, ''))
  )
}

export function mentionsRefund(email: InboundEmail): boolean {
  return ASKS_REFUND.test(email.bodyText.replace(DECLINES_REFUND, ''))
}

function employerDeclined(request: Request): WorkflowResult {
  const { details } = request
  if (!wantsRefund(details)) return changeNote(request)
  const change = details.refundRequest === 'insists' ? null : changeFirst(request)
  return (
    change ??
    refund({
      ...request,
      details: {
        ...details,
        refundReason:
          details.refundReason === 'no_longer_needed' ? 'no_longer_needed' : 'not_accepted',
        refundDetails: details.employerFeedback ?? details.refundDetails,
      },
    })
  )
}

function changeNote(request: Request): WorkflowResult {
  const { details } = request
  const employerNextStep = declinedNextStep(request)
  const notApproved = requireStatus(request, SubmissionStatus.APPROVED)
  if (notApproved) return notApproved
  const { employerFeedback } = details
  const requestedChange = changeAsked(details)

  const undecided = employerNextStep === null || employerNextStep === 'other_change'
  const wantsCondition =
    undecided &&
    (STATES_CONDITION.test(request.email.bodyText) ||
      timesSent(request.email, 'diagnosis_privacy') > 0)
  if (wantsCondition) return diagnosisChange(request)
  if (details.refundRequest === 'not_asking' && employerNextStep === null) {
    return review(request, 'patient no longer asks for the refund')
  }
  const feedback = feedbackQuestion(request)
  if (employerNextStep === null && timesSent(request.email, feedback) === 0) {
    return ask(request, feedback)
  }
  switch (employerNextStep) {
    case 'add_diagnosis':
      return diagnosisChange(request)
    case 'change_dates':
      return dates(request, 'the note was not accepted; patient asks for new dates', {
        employerFeedback,
      })
    case 'other_change':
      if (requestedChange === null) return ask(request, 'ask_employer_change')
      return queue(request, 'queued_review', {
        kind: 'REVIEW',
        proposed: { employerFeedback, requestedChange },
        summary: `Note not accepted; patient asks: ${requestedChange}`,
        reason: 'the note was not accepted; patient asks for a change',
      })
    case null:
      return ask(request, 'ask_employer_change')
  }
}

function form(request: Request): WorkflowResult {
  const pdf = (request.email.attachments ?? []).find(isPdf)
  if (!pdf) return ask(request, 'ask_form_pdf')
  return queue(request, 'queued_form', {
    kind: 'FORM',
    proposed: { attachmentId: pdf.id, filename: pdf.filename, formType: request.details.formType },
    summary: `Complete a form: ${request.details.formType ?? pdf.filename}`,
    reason: 'patient sent a form for the doctor',
  })
}

export function handToTeam(
  tag: QueueTag,
  email: InboundEmail,
  submission: EmailAgentSubmission,
  details: RequestDetails,
  reason: string
): WorkflowResult {
  return review({ tag, email, submission, details }, reason)
}

function review(request: Request, reason: string): WorkflowResult {
  return queue(request, 'queued_review', {
    kind: 'REVIEW',
    proposed: given(request.details),
    summary: `${request.tag}: ${reason}`,
    reason,
  })
}

function ask(
  request: Request,
  templateId: AskId,
  slots: Record<string, string> = {}
): WorkflowResult {
  if (timesSent(request.email, templateId, slots) > 0) {
    return review(request, `already asked ${templateId} and the answer is still missing`)
  }
  return reply(templateId, slots)
}

function reply(templateId: TemplateId, slots: Record<string, string> = {}): WorkflowResult {
  return { actions: [], reply: renderTemplate(templateId, slots), toJason: null }
}

function queue(
  request: Request,
  templateId: QueuedId,
  item: Omit<QueueRequest, 'submissionId'>,
  slots: Record<string, string> = {}
): WorkflowResult {
  const existing = (request.email.requests ?? []).find(
    (earlier) =>
      earlier.kind === item.kind &&
      forOrder(earlier, request.submission) &&
      sameRequest(item.kind, earlier.proposed, item.proposed)
  )
  if (existing) return statusOf(existing)
  return {
    ...reply(templateId, slots),
    queue: { ...item, submissionId: request.submission.id },
  }
}

function requireStatus(request: Request, status: string): WorkflowResult | null {
  const actual = request.submission.status
  return actual === status ? null : toJason(`${request.tag} on a ${actual} submission`)
}

export function timesSent(
  email: InboundEmail,
  templateId: TemplateId,
  slots: Record<string, string> = {}
): number {
  const sent = renderTemplate(templateId, slots).text
  return (email.history ?? []).filter((m) => m.from === 'us' && m.text.includes(sent)).length
}

function extensionDay(
  firstDay: DateOnly | null,
  lastDay: DateOnly | null,
  current: NoteDays,
  stated: RequestDetails['dayToChange']
): RequestDetails['dayToChange'] {
  const firstChanged = firstDay !== null && firstDay !== current.first
  const lastChanged = lastDay !== null && lastDay !== current.last
  if (firstChanged && lastChanged) {
    return stated ?? (inclusiveDayCount(current.last, firstDay) > 1 ? 'last' : 'both')
  }
  if (lastChanged) return 'last'
  if (firstChanged) return 'first'
  return stated
}

export type NoteDays = { first: DateOnly; last: DateOnly }

export function noteDays(submission: EmailAgentSubmission): NoteDays {
  return {
    first: dateOnlyFromUtcDate(submission.firstDayOff),
    last: dateOnlyFromUtcDate(submission.lastDayOff),
  }
}

type PatientMessage = { text: string; sentAt: string }

export function patientMessagesAfter(
  email: InboundEmail,
  templateId: TemplateId
): PatientMessage[] | null {
  const history = email.history ?? []
  const sent = renderTemplate(templateId).text
  const at = history.findLastIndex((m) => m.from === 'us' && m.text.includes(sent))
  if (at === -1) return null
  const later = history
    .slice(at + 1)
    .filter((m) => m.from === 'patient')
    .map((m) => ({ text: m.text.replace(/^Subject: .*\n\n/, ''), sentAt: m.sentAt }))
  return [...later, { text: email.bodyText, sentAt: email.receivedAt }]
}

const BARE_YES = new Set([
  'ok',
  'okay',
  'yes',
  'yes please',
  'yeah',
  'yep',
  'sure',
  'y',
  'i agree',
  'agreed',
  'i confirm',
  'confirmed',
])

function bareYes(text: string): boolean {
  const own = text
    .split('\n')
    .filter((line) => !line.trim().startsWith('>'))
    .join(' ')
  return BARE_YES.has(
    own
      .toLowerCase()
      .replace(/[^a-z ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

function consent(
  answers: PatientMessage[],
  details: RequestDetails
): { quote: string; sentAt: string } | null {
  const [direct] = answers
  if (bareYes(direct.text)) return { quote: direct.text.trim(), sentAt: direct.sentAt }
  const quote = details.authorizationQuote
  if (details.diagnosisAuthorized !== true || quote === null || bareYes(quote)) return null
  const said = answers.find((m) => squash(m.text).includes(squash(quote)))
  return said ? { quote, sentAt: said.sentAt } : null
}

const DECISIVE: Partial<Record<QueueRequest['kind'], string[]>> = {
  EXTENSION: ['dayToChange', 'firstDay', 'lastDay'],
  DATES: ['firstDay', 'lastDay'],
  DIAGNOSIS: ['diagnosis'],
  REFUND: ['reason'],
  FORM: ['attachmentId'],
}

function forOrder({ submissionId }: CaseRequest, order: EmailAgentSubmission): boolean {
  return submissionId == null || submissionId === order.id
}

function sameRequest(kind: QueueRequest['kind'], earlier: unknown, proposed: unknown): boolean {
  const keys = DECISIVE[kind]
  const comparable = (value: unknown) => {
    const plain: unknown = JSON.parse(JSON.stringify(value ?? null))
    if (!keys || typeof plain !== 'object' || plain === null) return plain
    const record = plain as Record<string, unknown>
    return keys.map((key) => {
      const field = record[key]
      return typeof field === 'string' ? squash(field) : (field ?? null)
    })
  }
  return isDeepStrictEqual(comparable(earlier), comparable(proposed))
}

const REQUEST_KIND: Partial<Record<QueueTag, QueueRequest['kind']>> = {
  extension: 'EXTENSION',
  dates_wrong: 'DATES',
  diagnosis_change: 'DIAGNOSIS',
  refund: 'REFUND',
  maybe_reply: 'MAYBE_REPLY',
  form: 'FORM',
}

function isAsk(templateId: TemplateId | undefined): boolean {
  return (QUEUE_ASKS as readonly string[]).includes(templateId ?? '')
}

function statusFollowUp(request: Request, result: WorkflowResult): WorkflowResult | null {
  if (result.queue || !isAsk(result.reply?.templateId)) return null
  if (isAsk(request.email.caseState?.lastReply ?? undefined)) return null
  const kind = REQUEST_KIND[request.tag]
  const earlier = (request.email.requests ?? []).findLast(
    (made) => made.kind === kind && forOrder(made, request.submission)
  )
  return earlier ? statusOf(earlier) : null
}

export const DOCTOR_WAITS_REASON = 'patient wrote while the doctor waits on their answer'

function statusOf(request: CaseRequest): WorkflowResult {
  return request.status === 'NEEDS_INFO'
    ? toJason(DOCTOR_WAITS_REASON)
    : reply(STATUS_REPLY[request.status])
}

const STATUS_REPLY: Record<Exclude<CaseRequest['status'], 'NEEDS_INFO'>, TemplateId> = {
  PENDING: 'request_pending',
  APPROVED: 'request_approved',
  DECLINED: 'request_declined',
}

function inOrder(first: DateOnly | null, last: DateOnly | null): boolean {
  return first !== null && last !== null && inclusiveDayCount(first, last) >= 1
}

function isPdf(attachment: EmailAttachment): boolean {
  return (
    attachment.contentType.toLowerCase() === 'application/pdf' ||
    attachment.filename.toLowerCase().endsWith('.pdf')
  )
}

function given(details: RequestDetails): Record<string, unknown> {
  return Object.fromEntries(Object.entries(details).filter(([, value]) => value !== null))
}
