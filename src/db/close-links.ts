import { db } from './pool'
import { and, array, or, sql } from './sql'
import { insert, select, selectAll } from './table'
import {
  changeRequests,
  closeLinks,
  smsMessages,
  smsSupportTickets,
  submissions,
  supportCaseMessages,
  supportCases,
} from './tables'
import { CONVERSING, transition } from './sms-support-lifecycle'
import { closeLinkedCase } from './support-case-lifecycle'
import { SMS_SUPPORT_STATUS, type SmsSupportCategory } from '@/lib/sms-support-types'
import {
  CLOSE_CHANNEL,
  CLOSE_LINK_OUTCOME,
  SUPPORT_CASE_CHANNEL,
  SUPPORT_CASE_STATUS,
  SUPPORT_MESSAGE_DIRECTION,
  type CloseChannel,
  type CloseLink,
  type CloseMatch,
  type SmsSupportTicket,
  type Submission,
} from './types'

export type SupportRequest = {
  readonly channel: CloseChannel
  readonly id: string
  readonly email: string | null
  readonly phone: string | null
  readonly submissionId: string | null
  readonly topic: string | null
  readonly category: SmsSupportCategory | null
}

export type ClosedRequest = SupportRequest & { readonly closedAt: Date }

export type OpenRequest = SupportRequest

function ticketTopic(row: Pick<SmsSupportTicket, 'category' | 'adminSummary'>): string | null {
  return [row.category, row.adminSummary].filter(Boolean).join(': ') || null
}

export type PatientSubmission = Pick<
  Submission,
  'id' | 'email' | 'phone' | 'smsPhoneE164' | 'patientFirstName' | 'patientLastName'
>

export async function listUncheckedCloses(since: Date): Promise<ClosedRequest[]> {
  const cases = await db.rows(
    sql`SELECT ${select(supportCases, ['id', 'patientEmail', 'submissionId', 'closedAt'], { alias: 'c' })} FROM support_cases c WHERE ${and(
      sql`c.channel = ${SUPPORT_CASE_CHANNEL.EMAIL}`,
      sql`c.closed_at >= ${since}`,
      sql`NOT EXISTS (SELECT 1 FROM close_links l WHERE l.source_channel = ${CLOSE_CHANNEL.EMAIL} AND l.source_id = c.id AND l.source_closed_at = c.closed_at)`
    )}`
  )
  const tickets = await db.rows(
    sql`SELECT ${select(smsSupportTickets, ['id', 'phoneE164', 'submissionId', 'closedAt', 'category', 'adminSummary'], { alias: 't' })} FROM sms_support_tickets t WHERE ${and(
      sql`t.status = ${SMS_SUPPORT_STATUS.CLOSED}`,
      sql`t.closed_at >= ${since}`,
      sql`NOT EXISTS (SELECT 1 FROM close_links l WHERE l.source_channel = ${CLOSE_CHANNEL.SMS} AND l.source_id = t.id AND l.source_closed_at = t.closed_at)`
    )}`
  )
  const closed: ClosedRequest[] = [
    ...cases.flatMap((row) =>
      row.closedAt
        ? [
            {
              channel: CLOSE_CHANNEL.EMAIL,
              id: row.id,
              email: row.patientEmail,
              phone: null,
              submissionId: row.submissionId,
              topic: null,
              category: null,
              closedAt: row.closedAt,
            },
          ]
        : []
    ),
    ...tickets.flatMap((row) =>
      row.closedAt
        ? [
            {
              channel: CLOSE_CHANNEL.SMS,
              id: row.id,
              email: null,
              phone: row.phoneE164,
              submissionId: row.submissionId,
              topic: ticketTopic(row),
              category: row.category,
              closedAt: row.closedAt,
            },
          ]
        : []
    ),
  ]
  return closed.sort((a, b) => a.closedAt.getTime() - b.closedAt.getTime())
}

export type OpenWindow = { readonly openedBy: Date; readonly activeSince: Date }

export async function listOpenTickets(window: OpenWindow): Promise<OpenRequest[]> {
  const rows = await db.rows(
    sql`SELECT ${select(smsSupportTickets, ['id', 'phoneE164', 'submissionId', 'category', 'adminSummary'])} FROM sms_support_tickets WHERE ${and(
      sql`status = ANY(${array(CONVERSING)})`,
      sql`created_at <= ${window.openedBy}`,
      sql`updated_at >= ${window.activeSince}`
    )} ORDER BY created_at`
  )
  return rows.map((row) => ({
    channel: CLOSE_CHANNEL.SMS,
    id: row.id,
    email: null,
    phone: row.phoneE164,
    submissionId: row.submissionId,
    topic: ticketTopic(row),
    category: row.category,
  }))
}

export async function listOpenEmailCases(window: OpenWindow): Promise<OpenRequest[]> {
  const rows = await db.rows(
    sql`SELECT ${select(supportCases, ['id', 'patientEmail', 'submissionId'])} FROM support_cases WHERE ${and(
      sql`channel = ${SUPPORT_CASE_CHANNEL.EMAIL}`,
      sql`status <> ${SUPPORT_CASE_STATUS.CLOSED}`,
      sql`created_at <= ${window.openedBy}`,
      sql`updated_at >= ${window.activeSince}`
    )} ORDER BY created_at`
  )
  return rows.map((row) => ({
    channel: CLOSE_CHANNEL.EMAIL,
    id: row.id,
    email: row.patientEmail,
    phone: null,
    submissionId: row.submissionId,
    topic: null,
    category: null,
  }))
}

export async function findPatientSubmissions(keys: {
  readonly ids: readonly string[]
  readonly emails: readonly string[]
  readonly phones: readonly string[]
}): Promise<PatientSubmission[]> {
  const digits = sql`regexp_replace(phone, '[^0-9]', '', 'g')`
  return db.rows(
    sql`SELECT ${select(submissions, ['id', 'email', 'phone', 'smsPhoneE164', 'patientFirstName', 'patientLastName'])} FROM submissions WHERE ${or(
      sql`id = ANY(${array(keys.ids, 'text')})`,
      sql`lower(email) = ANY(${array(
        keys.emails.map((email) => email.toLowerCase()),
        'text'
      )})`,
      sql`sms_phone_e164 = ANY(${array(keys.phones, 'text')})`,
      sql`'+1' || ${digits} = ANY(${array(keys.phones, 'text')})`,
      sql`'+' || ${digits} = ANY(${array(keys.phones, 'text')})`
    )}`
  )
}

export async function listTicketTexts(ticketId: string): Promise<string[]> {
  const rows = await db.rows(
    sql`SELECT ${select(smsMessages, ['body'])} FROM sms_messages WHERE ${and(
      sql`support_ticket_id = ${ticketId}`,
      sql`direction = ${'inbound'}`
    )} ORDER BY created_at`
  )
  return rows.map((row) => row.body)
}

export async function listCaseTexts(caseId: string): Promise<string[]> {
  const messages = await db.rows(
    sql`SELECT ${select(supportCaseMessages, ['body'])} FROM support_case_messages WHERE ${and(
      sql`case_id = ${caseId}`,
      sql`direction = ${SUPPORT_MESSAGE_DIRECTION.INBOUND}`
    )} ORDER BY sent_at`
  )
  const requests = await db.rows(
    sql`SELECT ${select(changeRequests, ['summary'])} FROM change_requests WHERE case_id = ${caseId} ORDER BY created_at`
  )
  return [...messages.map((row) => row.body), ...requests.map((row) => `Request: ${row.summary}`)]
}

export type CheckResult = {
  readonly targetId: string | null
  readonly outcome: typeof CLOSE_LINK_OUTCOME.NONE | typeof CLOSE_LINK_OUTCOME.DIFFERENT
  readonly matchedOn: CloseMatch | null
  readonly sameRequest: number | null
}

export async function recordCloseCheck(
  source: ClosedRequest,
  result: CheckResult,
  at: Date
): Promise<void> {
  await db.affected(
    sql`${insert(closeLinks, {
      sourceChannel: source.channel,
      sourceId: source.id,
      sourceClosedAt: source.closedAt,
      targetId: result.targetId,
      outcome: result.outcome,
      matchedOn: result.matchedOn,
      sameRequest: result.sameRequest,
      createdAt: at,
    })} ON CONFLICT DO NOTHING`
  )
}

export type LinkedClose = {
  readonly source: ClosedRequest
  readonly target: OpenRequest
  readonly matchedOn: CloseMatch
  readonly sameRequest: number | null
  readonly adminSummary: string
  readonly by: string
  readonly at: Date
}

export async function closeLinked(
  input: LinkedClose
): Promise<typeof CLOSE_LINK_OUTCOME.CLOSED | typeof CLOSE_LINK_OUTCOME.HELD> {
  const { source, target, at } = input
  const evidence = { matchedOn: input.matchedOn, sameRequest: input.sameRequest, createdAt: at }
  return db.transaction(async (tx) => {
    const closed =
      target.channel === CLOSE_CHANNEL.SMS
        ? await transition('closeLinked', target.id, { at, adminSummary: input.adminSummary }, tx)
        : await closeLinkedCase(target.id, { at, by: input.by })
    const sourceRow = {
      sourceChannel: source.channel,
      sourceId: source.id,
      sourceClosedAt: source.closedAt,
      targetId: target.id,
      ...evidence,
    }
    if (!closed.ok || !closed.value.closedAt) {
      await tx.affected(
        sql`${insert(closeLinks, { ...sourceRow, outcome: CLOSE_LINK_OUTCOME.HELD })} ON CONFLICT DO NOTHING`
      )
      return CLOSE_LINK_OUTCOME.HELD
    }
    await tx.affected(
      sql`${insert(closeLinks, { ...sourceRow, outcome: CLOSE_LINK_OUTCOME.CLOSED })}`
    )
    await tx.affected(
      sql`${insert(closeLinks, {
        sourceChannel: target.channel,
        sourceId: target.id,
        sourceClosedAt: closed.value.closedAt,
        targetId: source.id,
        outcome: CLOSE_LINK_OUTCOME.LINKED,
        ...evidence,
      })}`
    )
    return CLOSE_LINK_OUTCOME.CLOSED
  })
}

export async function listLinkedCloses(id: string): Promise<CloseLink[]> {
  return db.rows(
    sql`SELECT ${selectAll(closeLinks)} FROM close_links WHERE ${and(
      sql`source_id = ${id}`,
      sql`outcome = ANY(${array([CLOSE_LINK_OUTCOME.CLOSED, CLOSE_LINK_OUTCOME.LINKED])})`
    )} ORDER BY created_at DESC`
  )
}
