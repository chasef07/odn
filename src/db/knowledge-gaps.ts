import { db } from './pool'
import { and, sql } from './sql'
import { insert, selectAll, set } from './table'
import { knowledgeGaps } from './tables'
import type { KnowledgeGap } from './types'

export async function recordKnowledgeGap(input: {
  caseId: string
  question: string
  at: Date
}): Promise<KnowledgeGap> {
  const [row] = await db.rows(
    sql`${insert(knowledgeGaps, { caseId: input.caseId, question: input.question, createdAt: input.at })} RETURNING ${selectAll(knowledgeGaps)}`
  )
  return row
}

export async function listKnowledgeGaps(): Promise<KnowledgeGap[]> {
  return db.rows(
    sql`SELECT ${selectAll(knowledgeGaps)} FROM knowledge_gaps WHERE resolved_at IS NULL ORDER BY created_at DESC`
  )
}

export async function resolveKnowledgeGap(
  gapId: string,
  input: { by: string; at: Date }
): Promise<KnowledgeGap | null> {
  return db.one(
    sql`UPDATE knowledge_gaps SET ${set(knowledgeGaps, { resolvedBy: input.by, resolvedAt: input.at })} WHERE ${and(sql`id = ${gapId}`, sql`resolved_at IS NULL`)} RETURNING ${selectAll(knowledgeGaps)}`
  )
}
