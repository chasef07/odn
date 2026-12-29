import { agentPause } from '@/db/email-agent-pause'
import { linkGmailSendMessage } from '@/db/gmail-sends'
import {
  answeredSince,
  claimReminder,
  findCaseQuestions,
  findMaybeQuestions,
  findMaybesRemindedBefore,
  listReminders,
  remindersSince,
  type AskedPatient,
  type CaseQuestion,
  type MaybeQuestion,
} from '@/db/patient-reminders'
import { findSubmissionById } from '@/db/submissions'
import { addCaseMessage } from '@/db/support-cases'
import { queueNoReplyRefund } from '@/db/support-case-lifecycle'
import { findCaseThread, findOpenEmailCaseId } from '@/db/support-email'
import { PATIENT_REMINDER, SUPPORT_MESSAGE_DIRECTION } from '@/db/types'
import { maybeThreadReference, sendMaybeReminderEmail } from '@/lib/email'
import { mailCase, type MailDeps } from '@/lib/email-agent/gmail/send'
import { AGENT_SENDER } from '@/lib/email-agent/senders'
import { wrapEmailBody } from '@/lib/email-agent/templates'
import { logger } from '@/lib/logger'
import { REMINDED_MAYBE_REASONS } from '@/lib/maybe-reasons'

const HOUR_MS = 60 * 60 * 1000

type Reminder = {
  readonly step: number
  readonly afterMs: number
  readonly text: string
  readonly caseText?: string
}

export const REMINDERS = [
  {
    step: 1,
    afterMs: 3 * HOUR_MS,
    text: 'We are following up on our previous email. Please respond so the doctor can proceed with your request.',
  },
  {
    step: 2,
    afterMs: 24 * HOUR_MS,
    text: 'We have not yet received a response to our previous email. Please note that your request will remain pending until we hear back from you.',
  },
  {
    step: 3,
    afterMs: 72 * HOUR_MS,
    text: 'We are following up once more regarding your pending request. Please let us know how you would like to proceed. If we do not receive a response, we will issue a refund.',
    caseText:
      'We are following up once more regarding your pending request. Please let us know how you would like to proceed.',
  },
] as const satisfies readonly Reminder[]

const TOO_LATE_MS = 7 * 24 * HOUR_MS
export const REFUND_LIST_AFTER_MS = 24 * HOUR_MS
const MIN_GAP_MS = 12 * HOUR_MS
const SEND_BATCH = 10

export type ReminderSummary = { sent: number; failed: number; refundsToDecide: number }

type Question = {
  id: string
  askedAt: Date
  readAgain: () => Promise<{
    asked: AskedPatient
    send: (reminder: Reminder) => Promise<void>
  } | null>
}

export async function sendDueReminders({
  mail,
  now,
}: {
  mail: MailDeps | null
  now: () => Date
}): Promise<ReminderSummary> {
  const summary: ReminderSummary = { sent: 0, failed: 0, refundsToDecide: 0 }
  const start = now()
  const since = await remindersSince(start)
  const oldest = new Date(Math.max(since.getTime(), start.getTime() - TOO_LATE_MS))
  const asked = { from: oldest, to: new Date(start.getTime() - REMINDERS[0].afterMs) }
  const paused = (await agentPause())?.paused === true

  const questions = [
    ...(await findMaybeQuestions(REMINDED_MAYBE_REASONS, asked)).flatMap(maybeQuestion),
    ...(mail && !paused
      ? (await findCaseQuestions(asked)).map((found) => caseQuestion(found, mail))
      : []),
  ]
  for (const question of questions) {
    if (summary.sent + summary.failed >= SEND_BATCH) break
    const sent = await remind(question, now)
    if (sent === true) summary.sent += 1
    if (sent === false) summary.failed += 1
  }
  summary.refundsToDecide = await listUnansweredForRefund(now)
  return summary
}

async function listUnansweredForRefund(now: () => Date): Promise<number> {
  let listed = 0
  const unanswered = await findMaybesRemindedBefore(REMINDED_MAYBE_REASONS, {
    step: REMINDERS[2].step,
    before: new Date(now().getTime() - REFUND_LIST_AFTER_MS),
  })
  for (const order of unanswered) {
    const askedAt = order.maybeEmailSentAt
    if (!askedAt || (await answeredSince(askedAbout(order, askedAt)))) continue
    const patientEmail = order.email.trim().toLowerCase()
    const caseId = await findOpenEmailCaseId(patientEmail)
    const added = await queueNoReplyRefund(
      caseId ? { caseId } : { open: { channel: 'EMAIL', patientEmail, submissionId: order.id } },
      { submissionId: order.id, askedAt, at: now() }
    )
    if (added) listed += 1
  }
  return listed
}

function askedAbout(order: MaybeQuestion, askedAt: Date): AskedPatient {
  return {
    askedAt,
    email: order.email,
    phone: order.smsPhoneE164,
    submissionId: order.id,
    caseId: null,
    gmailThreadId: null,
    threadReference: maybeThreadReference(order.id),
  }
}

async function remind(question: Question, now: () => Date): Promise<boolean | null> {
  const at = now()
  const elapsed = at.getTime() - question.askedAt.getTime()
  const reminder: Reminder | undefined = REMINDERS.findLast(({ afterMs }) => elapsed >= afterMs)
  if (!reminder) return null
  const earlier = await listReminders(question.id, question.askedAt)
  const alreadyDone = earlier.some(
    ({ step, claimedAt }) =>
      step >= reminder.step || at.getTime() - claimedAt.getTime() < MIN_GAP_MS
  )
  if (alreadyDone) return null

  const current = await question.readAgain()
  if (!current || (await answeredSince(current.asked))) return null
  const key = { questionId: question.id, askedAt: question.askedAt, step: reminder.step }
  if (!(await claimReminder(key, at))) return null
  try {
    await current.send(reminder)
  } catch (error) {
    logger.error(`Reminder ${reminder.step} for ${question.id} was not sent:`, error)
    return false
  }
  return true
}

function maybeQuestion(found: MaybeQuestion): Question[] {
  const askedAt = found.maybeEmailSentAt
  if (!askedAt) return []
  return [
    {
      id: found.id,
      askedAt,
      async readAgain() {
        const [order] = await findMaybeQuestions(REMINDED_MAYBE_REASONS, {
          from: askedAt,
          to: askedAt,
          id: found.id,
        })
        if (!order) return null
        return {
          asked: askedAbout(order, askedAt),
          async send({ text }) {
            await sendMaybeReminderEmail({
              to: order.email,
              patientName: `${order.patientFirstName} ${order.patientLastName}`,
              reason: order.maybeReason,
              submissionId: order.id,
              text,
            })
          },
        }
      },
    },
  ]
}

function caseQuestion({ id, askedAt }: CaseQuestion, mail: MailDeps): Question {
  return {
    id,
    askedAt,
    async readAgain() {
      const [[found], thread] = await Promise.all([
        findCaseQuestions({ from: askedAt, to: askedAt, id }),
        findCaseThread(id),
      ])
      if (!found || !thread) return null
      const order = found.submissionId ? await findSubmissionById(found.submissionId) : null
      return {
        asked: {
          askedAt,
          email: found.patientEmail,
          phone: order?.smsPhoneE164 ?? null,
          submissionId: found.submissionId,
          caseId: id,
          gmailThreadId: thread.gmailThreadId,
          threadReference: null,
        },
        send: ({ step, text, caseText = text }) =>
          mailCaseReminder(mail, id, `reminder:${id}:${askedAt.toISOString()}:${step}`, caseText),
      }
    },
  }
}

async function mailCaseReminder(
  mail: MailDeps,
  caseId: string,
  sendKey: string,
  text: string
): Promise<void> {
  const body = wrapEmailBody(text)
  const mailed = await mailCase(mail, {
    caseId,
    sendKey,
    fromName: AGENT_SENDER,
    subject: '',
    body,
  })
  if (!mailed.ok) throw new Error(mailed.error)
  const message = await addCaseMessage({
    caseId,
    direction: SUPPORT_MESSAGE_DIRECTION.OUTBOUND,
    from: AGENT_SENDER,
    subject: mailed.subject,
    body,
    sentAt: mail.now(),
    outcome: null,
    writtenBy: null,
    templateId: PATIENT_REMINDER,
  })
  await linkGmailSendMessage(sendKey, message.id)
}
