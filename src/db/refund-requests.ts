import { db } from './pool'
import { and, array, or, sql } from './sql'
import { UNDECIDED_REQUEST_STATUSES } from './support-case-lifecycle'
import { selectAll } from './table'
import { changeRequests } from './tables'
import type { ChangeRequest } from './types'

export async function listOpenRefundRequests(
  email: string,
  orderIds: readonly string[]
): Promise<ChangeRequest[]> {
  return db.rows(
    sql`SELECT ${selectAll(changeRequests)} FROM change_requests WHERE ${and(
      sql`kind = ${'REFUND'}`,
      sql`status = ANY(${array(UNDECIDED_REQUEST_STATUSES)})`,
      or(
        sql`submission_id = ANY(${array(orderIds)})`,
        sql`case_id IN (SELECT id FROM support_cases WHERE lower(patient_email) = lower(${email}))`
      )
    )} ORDER BY created_at`
  )
}
