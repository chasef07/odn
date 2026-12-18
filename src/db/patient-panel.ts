import { SMS_SUPPORT_STATUS } from '@/lib/sms-support-types'
import { db } from './pool'
import { and, array, or, sql } from './sql'
import { select } from './table'
import { smsSupportTickets, submissions, supportCases } from './tables'
import {
  SUPPORT_CASE_STATUS,
  type SmsSupportTicket,
  type Submission,
  type SupportCase,
} from './types'

export const PANEL_ORDERS = 10

const ORDER_COLUMNS = [
  'id',
  'email',
  'status',
  'createdAt',
  'notePurpose',
  'firstDayOff',
  'lastDayOff',
  'smsPhoneE164',
] as const satisfies readonly (keyof Submission)[]

export type PanelOrder = Pick<Submission, (typeof ORDER_COLUMNS)[number]>
export type PanelCase = Pick<SupportCase, 'id' | 'patientEmail' | 'status' | 'createdAt'>
export type PanelSmsTicket = Pick<
  SmsSupportTicket,
  'id' | 'phoneE164' | 'status' | 'category' | 'createdAt'
>

export type PatientPanel = {
  email: string
  otherEmails: string[]
  phones: string[]
  orders: PanelOrder[]
  openCases: PanelCase[]
  openSmsTickets: PanelSmsTicket[]
}

export async function loadPatientPanel(email: string): Promise<PatientPanel> {
  const orders: PanelOrder[] = await db.rows(
    sql`SELECT ${select(submissions, ORDER_COLUMNS)} FROM submissions WHERE (lower(patient_first_name), lower(patient_last_name), patient_date_of_birth) IN (SELECT lower(s.patient_first_name), lower(s.patient_last_name), s.patient_date_of_birth FROM submissions s WHERE lower(s.email) = lower(${email})) ORDER BY created_at DESC LIMIT ${PANEL_ORDERS}`
  )
  const emails = unique([email, ...orders.map((order) => order.email)], (value) =>
    value.toLowerCase()
  )
  const phones = unique(
    orders.flatMap((order) => (order.smsPhoneE164 ? [order.smsPhoneE164] : [])),
    (value) => value
  )
  const openCases: PanelCase[] = await db.rows(
    sql`SELECT ${select(supportCases, ['id', 'patientEmail', 'status', 'createdAt'])} FROM support_cases WHERE ${and(
      sql`lower(patient_email) = ANY(${array(emails.map((value) => value.toLowerCase()))})`,
      sql`status <> ${SUPPORT_CASE_STATUS.CLOSED}`
    )} ORDER BY created_at DESC`
  )
  const openSmsTickets: PanelSmsTicket[] = await db.rows(
    sql`SELECT ${select(smsSupportTickets, ['id', 'phoneE164', 'status', 'category', 'createdAt'])} FROM sms_support_tickets WHERE ${and(
      or(
        sql`phone_e164 = ANY(${array(phones)})`,
        sql`submission_id = ANY(${array(orders.map((order) => order.id))})`
      ),
      sql`status <> ${SMS_SUPPORT_STATUS.CLOSED}`
    )} ORDER BY created_at DESC`
  )
  return {
    email,
    otherEmails: emails.slice(1),
    phones,
    orders,
    openCases,
    openSmsTickets,
  }
}

function unique(values: string[], key: (value: string) => string): string[] {
  const seen = new Set<string>()
  return values.filter((value) => {
    const k = key(value)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}
