import { db } from './pool'
import { and, expression, likeContains, likeStartsWith, or, sql, type Sql } from './sql'
import { select, selectAll } from './table'
import { supportCaseMessages, supportCases } from './tables'
import {
  CHANGE_REQUEST_STATUS,
  PASSED_TO_TEAM,
  SUPPORT_CASE_STATUS,
  type JsonValue,
  type SupportCase,
  type SupportCaseMessage,
} from './types'

export const CLOSED_LIMIT = 100

export type InboxCase = SupportCase & {
  lastFrom: SupportCaseMessage['from'] | null
  lastDirection: SupportCaseMessage['direction'] | null
  lastBody: SupportCaseMessage['body'] | null
  lastSentAt: SupportCaseMessage['sentAt'] | null
  lastOutcome: JsonValue | null
  decisions: number
  oldestDecisionAt: Date | null
  handOffs: number
  reviewReason: string | null
}

const openDecision = and(
  sql`r.case_id = c.id`,
  sql`r.status = ${CHANGE_REQUEST_STATUS.PENDING}`,
  sql`r.kind <> ${'REVIEW'}`
)

export const decisions = expression<number>()(
  'decisions',
  sql`SELECT count(*)::int FROM change_requests r WHERE ${openDecision}`
)

const openReview = and(
  sql`r.case_id = c.id`,
  sql`r.status = ${CHANGE_REQUEST_STATUS.PENDING}`,
  sql`r.kind = ${'REVIEW'}`
)

const handOffs = expression<number>()(
  'handOffs',
  sql`SELECT count(*)::int FROM change_requests r WHERE ${openReview}`
)

const reviewReason = expression<string | null>()(
  'reviewReason',
  sql`SELECT r.reason FROM change_requests r WHERE ${openReview} ORDER BY r.created_at DESC LIMIT 1`
)

const oldestDecisionAt = expression<Date | null>()(
  'oldestDecisionAt',
  sql`SELECT min(r.created_at) FROM change_requests r WHERE ${openDecision}`
)

function matching(search: string): Sql | null {
  const term = search.trim()
  if (term === '') return null
  const reference = term.replace(/^(ref\b[\s:#.]*|#)/i, '').toLowerCase()
  return or(
    sql`c.patient_email ILIKE ${likeContains(term)}`,
    sql`c.id LIKE ${likeStartsWith(reference)}`,
    sql`EXISTS (SELECT 1 FROM submissions s WHERE ${and(sql`lower(s.email) = lower(c.patient_email)`, sql`s.id LIKE ${likeStartsWith(reference)}`)})`
  )
}

async function listCases(where: Sql, order: Sql, limit: number | null): Promise<InboxCase[]> {
  return db.rows(
    sql`SELECT ${selectAll(supportCases, { alias: 'c' })}, ${select(supportCaseMessages, ['from', 'direction', 'body', 'sentAt'], { alias: 'last', prefix: 'last' })}, ${select(supportCaseMessages, ['outcome'], { alias: 'turn', prefix: 'last' })}, ${decisions}, ${oldestDecisionAt}, ${handOffs}, ${reviewReason} FROM support_cases c LEFT JOIN LATERAL (SELECT * FROM support_case_messages m WHERE ${and(sql`m.case_id = c.id`, sql`m.template_id IS DISTINCT FROM ${PASSED_TO_TEAM}`)} ORDER BY m.sent_at DESC, m.created_at DESC LIMIT 1) last ON TRUE LEFT JOIN LATERAL (SELECT * FROM support_case_messages m WHERE ${and(sql`m.case_id = c.id`, sql`m.outcome IS NOT NULL`)} ORDER BY m.sent_at DESC, m.created_at DESC LIMIT 1) turn ON TRUE WHERE ${where} ORDER BY ${order}${limit === null ? sql`` : sql` LIMIT ${limit}`}`
  )
}

export async function listActiveCases(search = ''): Promise<InboxCase[]> {
  return listCases(
    and(
      or(sql`c.status <> ${SUPPORT_CASE_STATUS.CLOSED}`, sql`c.drafted_at IS NOT NULL`),
      matching(search)
    ),
    sql`c.updated_at DESC`,
    null
  )
}

export async function listClosedCases(search = ''): Promise<InboxCase[]> {
  return listCases(
    and(sql`c.status = ${SUPPORT_CASE_STATUS.CLOSED}`, matching(search)),
    sql`c.closed_at DESC`,
    CLOSED_LIMIT
  )
}

export async function countClosedCases(search = ''): Promise<number> {
  const [row] = await db.rows(
    sql`SELECT count(*)::int AS n FROM support_cases c WHERE ${and(sql`c.status = ${SUPPORT_CASE_STATUS.CLOSED}`, matching(search))}`
  )
  return (row as { n: number }).n
}

export type ClosedMetrics = {
  closed: number
  closedByAgent: number
  medianCloseSeconds: number | null
}

export async function closedMetrics(since: Date): Promise<ClosedMetrics> {
  const [row] = await db.rows(
    sql`SELECT count(*)::int AS closed, (count(*) FILTER (WHERE ${and(
      sql`NOT EXISTS (SELECT 1 FROM change_requests r WHERE r.case_id = c.id)`,
      sql`NOT EXISTS (SELECT 1 FROM support_case_messages m WHERE ${and(sql`m.case_id = c.id`, sql`m.written_by IS NOT NULL`)})`
    )}))::int AS "closedByAgent", (percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM c.closed_at - c.created_at)))::float8 AS "medianCloseSeconds" FROM support_cases c WHERE c.closed_at >= ${since}`
  )
  return row as ClosedMetrics
}

export type TagVolume = { tag: string; turns: number }

export async function tagVolume(since: Date): Promise<TagVolume[]> {
  const rows = await db.rows(
    sql`SELECT COALESCE(m.outcome -> 'workflow' ->> 'tag', m.outcome -> 'intent' ->> 'tag', 'none') AS tag, count(*)::int AS turns FROM support_case_messages m WHERE ${and(sql`m.outcome IS NOT NULL`, sql`m.sent_at >= ${since}`)} GROUP BY 1 ORDER BY turns DESC, tag`
  )
  return rows as TagVolume[]
}
