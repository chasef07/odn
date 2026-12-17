import { describe, expect, it } from 'vitest'
import {
  answerKnowledgeGap,
  listEnabledKnowledgeEntries,
  listKnowledgeEntries,
  updateKnowledgeEntry,
} from '../knowledge-entries'
import { listKnowledgeGaps, recordKnowledgeGap } from '../knowledge-gaps'
import { db } from '../pool'
import { sql } from '../sql'
import { selectAll } from '../table'
import { knowledgeGaps } from '../tables'
import { openSupportCase } from '../support-case-lifecycle'

const at = new Date('2026-12-01T15:00:00.000Z')
const later = new Date('2026-12-02T15:00:00.000Z')
const answer = { question: 'Can I pay by PayPal?', answer: 'We accept cards only.' }

async function gap(question = 'Can I pay by PayPal?') {
  const opened = await openSupportCase({
    channel: 'EMAIL',
    patientEmail: 'pat@example.com',
    submissionId: null,
    at,
  })
  return recordKnowledgeGap({ caseId: opened.id, question, at })
}

async function gapRow(id: string) {
  return db.one(sql`SELECT ${selectAll(knowledgeGaps)} FROM knowledge_gaps WHERE id = ${id}`)
}

describe('answerKnowledgeGap', () => {
  it('adds the answer as an enabled entry and resolves only that gap with it', async () => {
    const asked = await gap()
    const other = await gap('Do you take insurance?')

    const answered = await answerKnowledgeGap(asked.id, {
      ...answer,
      by: 'doc@example.com',
      at: later,
    })

    expect(answered).toEqual({
      ok: true,
      caseId: asked.caseId,
      entry: {
        id: expect.any(String),
        ...answer,
        enabled: true,
        createdBy: 'doc@example.com',
        createdAt: later,
        updatedAt: later,
      },
    })
    const entryId = answered.ok ? answered.entry.id : null
    expect(await gapRow(asked.id)).toEqual({
      ...asked,
      resolvedBy: 'doc@example.com',
      resolvedAt: later,
      knowledgeEntryId: entryId,
    })
    expect(await gapRow(other.id)).toEqual(other)
    expect(await listKnowledgeGaps()).toEqual([other])
  })

  it('refuses a resolved or missing gap and adds no entry', async () => {
    const asked = await gap()
    await answerKnowledgeGap(asked.id, { ...answer, by: 'doc@example.com', at })

    expect(await answerKnowledgeGap(asked.id, { ...answer, by: 'x', at: later })).toEqual({
      ok: false,
      reason: 'resolved',
    })
    expect(await answerKnowledgeGap('missing', { ...answer, by: 'x', at: later })).toEqual({
      ok: false,
      reason: 'missing',
    })
    expect(await listKnowledgeEntries()).toHaveLength(1)
  })

  it('adds no entry when the gap cannot be resolved', async () => {
    const asked = await gap()

    await expect(
      answerKnowledgeGap(asked.id, { question: ' ', answer: 'x', by: 'doc', at })
    ).rejects.toThrow()
    expect(await listKnowledgeEntries()).toEqual([])
    expect(await gapRow(asked.id)).toEqual(asked)
  })
})

describe('knowledge entries', () => {
  it('lists entries oldest first, edits one, and lists only enabled ones for the agent', async () => {
    const answered = []
    for (const [minute, question] of [
      [0, 'Can I pay by PayPal?'],
      [1, 'Do you take insurance?'],
      [2, 'Do you speak Spanish?'],
    ] as const) {
      const result = await answerKnowledgeGap((await gap()).id, {
        question,
        answer: 'An answer.',
        by: 'doc',
        at: new Date(at.getTime() + minute * 60_000),
      })
      if (!result.ok) throw new Error('not answered')
      answered.push(result.entry)
    }
    const [first, second, third] = answered

    const edited = await updateKnowledgeEntry(first.id, {
      question: 'Can I pay with PayPal?',
      answer: 'Cards only, for now.',
      enabled: true,
      at: later,
    })
    const disabled = await updateKnowledgeEntry(third.id, { ...third, enabled: false, at: later })

    expect(edited).toEqual({
      ...first,
      question: 'Can I pay with PayPal?',
      answer: 'Cards only, for now.',
      updatedAt: later,
    })
    expect(await listKnowledgeEntries()).toEqual([edited, second, disabled])
    expect(await listEnabledKnowledgeEntries()).toEqual([edited, second])
    expect(await updateKnowledgeEntry('missing', { ...answer, enabled: true, at })).toBeNull()
  })
})
