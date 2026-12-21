import type { EmailAgentSubmission } from '@/db/email-agent'
import { refundState } from '@/db/submission-lifecycle'
import { SubmissionStatus } from '@/db/types'
import { isDeepStrictEqual } from 'node:util'
import { dateOnlyFromUtcDate, inclusiveDayCount, type DateOnly } from '@/lib/dates'
import type { IntentTag } from '@/lib/email-agent/classify'
import { maybeOnlyUpdatesPatient } from '@/lib/maybe-reasons'
import type { NoteStatusExtraction } from '../extract'
import { squash, type RequestDetails } from '../extract-request'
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
import { repeatMaybeQuestion, toJason, verifySender } from './note-status'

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
  const answered = await maybeAnswer(tag, email, details, deps)
  const reasoned = await refundReasonStated(tag, email, verification.submission, answered, deps)
  return {
    ...runQueueRequestFor(tag, email, verification.submission, reasoned),
    submissionId: verification.submission.id,
  }
}

export const STATES_REASON_THRESHOLD = 0.5

const DENIAL_REFUND_REASONS: readonly RequestDetails['refundReason'][] = [
  'denied_wants_changes',
  'denied_wants_money_back',
]

async function refundReasonStated(
  tag: QueueTag,
  email: InboundEmail,
  submission: EmailAgentSubmission,
  details: RequestDetails,
  deps: WorkflowDeps
): Promise<RequestDetails> {
  if (tag !== 'refund') return details
  const stated = details.refundReason
  if (submission.status === SubmissionStatus.DENIED) {
    if (DENIAL_REFUND_REASONS.includes(stated)) return details
    if (stated === null) return { ...details, refundReason: 'denied_wants_money_back' }
  }
  if (stated !== null && timesSent(email, 'ask_refund_reason') > 0) return details
  if ((await deps.statesRefundReason(email)) >= STATES_REASON_THRESHOLD) {
    return { ...details, refundReason: stated ?? 'other' }
  }
  if (reasonInThread(email, submission)) return { ...details, refundReason: stated ?? 'other' }
  return { ...details, refundReason: null }
}

function reasonInThread(email: InboundEmail, submission: EmailAgentSubmission): boolean {
  return (
    submission.status === SubmissionStatus.MAYBE ||
    (email.history ?? []).some((message) => message.from === 'team')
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
  if (details.maybeAnswerSummary !== null) return details
  const words = patientWordsSinceUs(email).slice(0, MAX_ANSWER_QUOTE)
  return words === '' ? details : { ...details, maybeAnswerSummary: `Patient replied: ${words}` }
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
  const { firstDay, lastDay } = details
  const reason = 'patient asked for a change while the doctor is still reviewing the request'
  if (firstDay !== null && lastDay !== null && inOrder(firstDay, lastDay)) {
    return queue(request, 'queued_while_reviewing', {
      kind: 'DATES',
      proposed: { firstDay, lastDay },
      summary: `Change the dates to ${firstDay} through ${lastDay} (still under review)`,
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
  const { extensionReason, symptomsContinue, firstDay, lastDay } = request.details
  const current = noteDays(request.submission)
  const dayToChange = impliedDay(firstDay, lastDay, current) ?? request.details.dayToChange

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
    summary: `Extend the note: ${[needsFirst && `first day ${firstDay}`, needsLast && `last day ${lastDay}`].filter(Boolean).join(', ')}`,
    reason: 'patient asked to extend the note',
  })
}

function datesWrong(request: Request): WorkflowResult {
  return dates(request, 'patient says the dates on the note are wrong', {})
}

function dates(request: Request, reason: string, extra: Record<string, unknown>): WorkflowResult {
  const notApproved = requireStatus(request, SubmissionStatus.APPROVED)
  if (notApproved) return notApproved
  const { firstDay, lastDay } = request.details
  const current = noteDays(request.submission)
  if (firstDay === current.first && lastDay === current.last) {
    return review(request, 'patient gave the dates the note already has')
  }
  if (firstDay === null || lastDay === null || !inOrder(firstDay, lastDay)) {
    return ask(request, 'ask_correct_dates')
  }
  return queue(request, 'queued_dates', {
    kind: 'DATES',
    proposed: { firstDay, lastDay, ...extra },
    summary: `Change the dates to ${firstDay} through ${lastDay}`,
    reason,
  })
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

function refund(request: Request): WorkflowResult {
  if (refundState(request.submission.stripeRefundId) !== 'none') {
    return reply('refund_already_started')
  }
  const { refundReason, refundDetails } = request.details
  if (refundReason === null) return ask(request, 'ask_refund_reason')
  if (refundReason === 'duplicate_charge') {
    return queue(request, 'queued_refund_duplicate', {
      kind: 'REVIEW',
      proposed: { reason: refundReason, details: refundDetails },
      summary: 'Patient says they were charged twice',
      reason: 'duplicate charge: check the payments before refunding anything',
    })
  }
  return queue(request, 'queued_refund', {
    kind: 'REFUND',
    proposed: { reason: refundReason, details: refundDetails },
    summary: `Refund request: ${refundReasonLabel(refundReason)}`,
    reason: 'patient asked for a refund',
  })
}

function maybeReply(request: Request): WorkflowResult {
  const notMaybe = requireStatus(request, SubmissionStatus.MAYBE)
  if (notMaybe) return notMaybe
  if (asksForRefund(request.email.bodyText)) {
    return refund({
      ...request,
      details: { ...request.details, refundReason: request.details.refundReason ?? 'other' },
    })
  }
  const summary = request.details.maybeAnswerSummary
  if (summary === null) return repeatMaybeQuestion(request.submission)
  return queue(request, 'queued_maybe_reply', {
    kind: 'MAYBE_REPLY',
    proposed: { summary },
    summary,
    reason: "patient answered the doctor's question",
  })
}

const MAX_ANSWER_QUOTE = 2000

export const ASKS_REFUND = /\b(refund|money back|reimburse)/i

const WANTS_REFUND = /\b(refund|money back)\b/i

const DECLINES_REFUND =
  /\b(no|don'?t|do not|never)\s+(want|need)?\s*(a|the|my)?\s*(refund|money back)\b|\bno refund\b/i

const CONFIRMS = /\b(yes|yeah|yep|ok(ay)?|sure|confirm(ed)?|go ahead|proceed|that'?s fine)\b/i

const DECLINES = /\b(no(?! problem)|nope|keep|don'?t|do not|never ?mind|cancel|wait)\b/i

function asksForRefund(text: string): boolean {
  return WANTS_REFUND.test(text) && !DECLINES_REFUND.test(text)
}

function confirms(text: string): boolean {
  return CONFIRMS.test(text) && !DECLINES.test(text)
}

const STATES_CONDITION =
  /\b(diagnos[ie]s|condition|reason for (my|the) absence|why i was (absent|out))\b/i

function patientSaid(email: InboundEmail, words: RegExp): boolean {
  const earlier = (email.history ?? []).filter((m) => m.from === 'patient').map((m) => m.text)
  return [...earlier, email.bodyText].some((text) => words.test(text))
}

function notAcceptedRefund(
  request: Request,
  feedback: 'employer_feedback' | 'school_feedback'
): WorkflowResult {
  if (request.details.employerFeedback === null && timesSent(request.email, feedback) === 0) {
    return ask(request, feedback)
  }
  if (timesSent(request.email, 'refund_confirm_void') === 0) {
    return ask(request, 'refund_confirm_void')
  }
  if (!confirms(request.email.bodyText)) return toJason('refund not confirmed')
  return refund({
    ...request,
    details: {
      ...request.details,
      refundReason: 'not_accepted',
      refundDetails: request.details.employerFeedback ?? request.details.refundDetails,
    },
  })
}

function employerDeclined(request: Request): WorkflowResult {
  const notApproved = requireStatus(request, SubmissionStatus.APPROVED)
  if (notApproved) return notApproved
  const { employerFeedback, firstDay, lastDay, requestedChange } = request.details
  const current = noteDays(request.submission)
  const noteDatesRepeated = firstDay === current.first && lastDay === current.last
  const statedStep = request.details.employerNextStep
  const unsupported =
    (statedStep === 'change_dates' && noteDatesRepeated) ||
    (statedStep === 'refund' && !patientSaid(request.email, ASKS_REFUND)) ||
    (statedStep === 'add_diagnosis' && !patientSaid(request.email, STATES_CONDITION))
  const employerNextStep =
    (unsupported ? null : statedStep) ??
    (firstDay && lastDay && !noteDatesRepeated
      ? 'change_dates'
      : requestedChange
        ? 'other_change'
        : null)

  const undecided = employerNextStep === null || employerNextStep === 'other_change'
  const wantsCondition =
    undecided &&
    (STATES_CONDITION.test(request.email.bodyText) ||
      timesSent(request.email, 'diagnosis_privacy') > 0)
  if (wantsCondition) return diagnosisChange(request)
  const feedback =
    request.submission.notePurpose === 'school' ? 'school_feedback' : 'employer_feedback'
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
    case 'refund':
      return notAcceptedRefund(request, feedback)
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
  item: Omit<QueueRequest, 'submissionId'>
): WorkflowResult {
  const existing = (request.email.requests ?? []).find(
    (earlier) =>
      earlier.kind === item.kind && sameRequest(item.kind, earlier.proposed, item.proposed)
  )
  if (existing) return statusOf(existing)
  return {
    ...reply(templateId),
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

function impliedDay(
  firstDay: DateOnly | null,
  lastDay: DateOnly | null,
  current: NoteDays
): RequestDetails['dayToChange'] {
  const firstChanged = firstDay !== null && firstDay !== current.first
  const lastChanged = lastDay !== null && lastDay !== current.last
  if (lastChanged && !firstChanged) return 'last'
  if (firstChanged && !lastChanged) return 'first'
  return null
}

type NoteDays = { first: DateOnly; last: DateOnly }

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
  const earlier = (request.email.requests ?? []).filter((r) => r.kind === kind).at(-1)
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
