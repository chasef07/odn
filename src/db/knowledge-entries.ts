import { db } from './pool'
import { and, sql } from './sql'
import { insert, select, selectAll, set } from './table'
import { knowledgeEntries, knowledgeGaps } from './tables'
import type { KnowledgeEntryRow } from './types'

export async function listKnowledgeEntries(): Promise<KnowledgeEntryRow[]> {
  return db.rows(
    sql`SELECT ${selectAll(knowledgeEntries)} FROM knowledge_entries ORDER BY created_at`
  )
}

export async function listEnabledKnowledgeEntries(): Promise<KnowledgeEntryRow[]> {
  return db.rows(
    sql`SELECT ${selectAll(knowledgeEntries)} FROM knowledge_entries WHERE enabled ORDER BY created_at`
  )
}

export type EntryText = { question: string; answer: string }

export async function updateKnowledgeEntry(
  entryId: string,
  input: EntryText & { enabled: boolean; at: Date }
): Promise<KnowledgeEntryRow | null> {
  return db.one(
    sql`UPDATE knowledge_entries SET ${set(knowledgeEntries, {
      question: input.question,
      answer: input.answer,
      enabled: input.enabled,
      updatedAt: input.at,
    })} WHERE id = ${entryId} RETURNING ${selectAll(knowledgeEntries)}`
  )
}

export type AnsweredGap =
  | { ok: true; entry: KnowledgeEntryRow; caseId: string }
  | { ok: false; reason: 'missing' | 'resolved' }

class GapNotOpen extends Error {}

export async function answerKnowledgeGap(
  gapId: string,
  input: EntryText & { by: string; at: Date }
): Promise<AnsweredGap> {
  try {
    const answered = await db.transaction(async (tx) => {
      const [added] = await tx.rows(
        sql`${insert(knowledgeEntries, {
          question: input.question,
          answer: input.answer,
          enabled: true,
          createdBy: input.by,
          createdAt: input.at,
          updatedAt: input.at,
        })} RETURNING ${selectAll(knowledgeEntries)}`
      )
      const resolved = await tx.one(
        sql`UPDATE knowledge_gaps SET ${set(knowledgeGaps, {
          resolvedBy: input.by,
          resolvedAt: input.at,
          knowledgeEntryId: added.id,
        })} WHERE ${and(sql`id = ${gapId}`, sql`resolved_at IS NULL`)} RETURNING ${select(knowledgeGaps, ['caseId'])}`
      )
      if (!resolved) throw new GapNotOpen()
      return { entry: added, caseId: resolved.caseId }
    })
    return { ok: true, ...answered }
  } catch (error) {
    if (!(error instanceof GapNotOpen)) throw error
    const gap = await db.one(
      sql`SELECT ${select(knowledgeGaps, ['id'])} FROM knowledge_gaps WHERE id = ${gapId}`
    )
    return { ok: false, reason: gap ? 'resolved' : 'missing' }
  }
}
