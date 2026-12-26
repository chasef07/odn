import { db } from './pool'
import { and, array, sql } from './sql'
import { select, set } from './table'
import { UNDECIDED_REQUEST_STATUSES } from './support-case-lifecycle'
import { changeRequests } from './tables'
import type { ChangeRequest } from './types'

export async function linkRequestOrder(
  requestIds: readonly string[],
  { from, to }: { from: string | null; to: string }
): Promise<string[]> {
  const linked = await db.rows(
    sql`UPDATE change_requests SET ${set<ChangeRequest>(changeRequests, {
      submissionId: to,
      proposed: sql`proposed - 'orderGuess'`,
    })} WHERE ${and(
      sql`id = ANY(${array(requestIds)})`,
      sql`submission_id IS NOT DISTINCT FROM ${from}`,
      sql`status = ANY(${array(UNDECIDED_REQUEST_STATUSES)})`
    )} RETURNING ${select(changeRequests, ['id'])}`
  )
  return linked.map((request) => request.id)
}
