import { db } from './pool'
import { sql } from './sql'
import { insert, selectAll } from './table'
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
    sql`SELECT ${selectAll(knowledgeGaps)} FROM knowledge_gaps ORDER BY created_at DESC`
  )
}
