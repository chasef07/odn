import { SMS_SUPPORT_STATUS } from '@/lib/sms-support-types'
import { db } from './pool'
import { and, array, or, sql } from './sql'
import { select } from './table'
import { smsSupportTickets, submissions, supportCases } from './tables'
import { decisions } from './support-inbox'
import {
  SUPPORT_CASE_STATUS,
  type SmsSupportTicket,
  type Submission,
  type SupportCase,
} from './types'

export const PANEL_ORDERS = 10

export const POSSIBLE_MATCH_ORDERS = 3

export const PLACEHOLDER_NAMES = ['', 'unknown', 'patient', 'test', 'none', 'n/a', 'na'] as const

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
export type PanelCase = Pick<SupportCase, 'id' | 'patientEmail' | 'status' | 'createdAt'> & {
  decisions: number
}
export type PanelSmsTicket = Pick<
  SmsSupportTicket,
  'id' | 'phoneE164' | 'status' | 'category' | 'createdAt'
>

export type PossibleMatch = { emails: string[]; orders: PanelOrder[] }

export type PatientPanel = {
  email: string
  phones: string[]
  orders: PanelOrder[]
  openCases: PanelCase[]
  openSmsTickets: PanelSmsTicket[]
  possibleMatch: PossibleMatch
}

export async function loadPatientPanel(
  email: string,
  submissionId: string | null
): Promise<PatientPanel> {
  const orders: PanelOrder[] = await db.rows(
    sql`SELECT ${select(submissions, ORDER_COLUMNS)} FROM submissions WHERE ${or(
      sql`lower(email) = lower(${email})`,
      sql`id = ${submissionId}`
    )} ORDER BY created_at DESC LIMIT ${PANEL_ORDERS}`
  )
  const ids = orders.map((order) => order.id)
  const phones = unique(orders.flatMap((order) => (order.smsPhoneE164 ? [order.smsPhoneE164] : [])))
  const openCases: PanelCase[] = await db.rows(
    sql`SELECT ${select(supportCases, ['id', 'patientEmail', 'status', 'createdAt'], { alias: 'c' })}, ${decisions} FROM support_cases c WHERE ${and(
      sql`lower(c.patient_email) = lower(${email})`,
      sql`c.status <> ${SUPPORT_CASE_STATUS.CLOSED}`
    )} ORDER BY c.created_at DESC`
  )
  const openSmsTickets: PanelSmsTicket[] = await db.rows(
    sql`SELECT ${select(smsSupportTickets, ['id', 'phoneE164', 'status', 'category', 'createdAt'])} FROM sms_support_tickets WHERE ${and(
      or(sql`phone_e164 = ANY(${array(phones)})`, sql`submission_id = ANY(${array(ids)})`),
      sql`status <> ${SMS_SUPPORT_STATUS.CLOSED}`
    )} ORDER BY created_at DESC`
  )
  const matched: PanelOrder[] = await db.rows(
    sql`SELECT ${select(submissions, ORDER_COLUMNS)} FROM submissions WHERE ${and(
      sql`(lower(trim(patient_first_name)), lower(trim(patient_last_name)), patient_date_of_birth) IN (SELECT lower(trim(o.patient_first_name)), lower(trim(o.patient_last_name)), o.patient_date_of_birth FROM submissions o WHERE ${and(
        sql`o.id = ANY(${array(ids)})`,
        sql`lower(trim(o.patient_first_name)) <> ALL(${array([...PLACEHOLDER_NAMES])})`,
        sql`lower(trim(o.patient_last_name)) <> ALL(${array([...PLACEHOLDER_NAMES])})`
      )})`,
      sql`lower(email) <> lower(${email})`,
      sql`id <> ALL(${array(ids)})`
    )} ORDER BY created_at DESC LIMIT ${POSSIBLE_MATCH_ORDERS}`
  )
  return {
    email,
    phones,
    orders,
    openCases,
    openSmsTickets,
    possibleMatch: {
      emails: unique(matched.map((order) => order.email.toLowerCase())),
      orders: matched,
    },
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}
