import { db } from './pool'
import { expression, or, sql } from './sql'
import { select } from './table'
import { supportCases } from './tables'
import type { SupportCase } from './types'

export const HISTORY_CASES = 20

export type HistoryCase = Pick<SupportCase, 'id' | 'patientEmail' | 'status' | 'createdAt'> & {
  aboutOrder: boolean
}

export async function listOrderEmailCases(order: {
  id: string
  email: string
}): Promise<HistoryCase[]> {
  const linked = sql`c.submission_id IS NOT DISTINCT FROM ${order.id} OR EXISTS (SELECT 1 FROM change_requests r WHERE r.case_id = c.id AND r.submission_id = ${order.id})`
  return db.rows(
    sql`SELECT ${select(supportCases, ['id', 'patientEmail', 'status', 'createdAt'], { alias: 'c' })}, ${expression<boolean>()('aboutOrder', linked)} FROM support_cases c WHERE ${or(
      linked,
      sql`lower(c.patient_email) = lower(${order.email})`
    )} ORDER BY "aboutOrder" DESC, c.created_at DESC LIMIT ${HISTORY_CASES}`
  )
}
