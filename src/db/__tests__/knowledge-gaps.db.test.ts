import { describe, expect, it } from 'vitest'
import { listKnowledgeGaps, recordKnowledgeGap, resolveKnowledgeGap } from '../knowledge-gaps'
import { openSupportCase } from '../support-case-lifecycle'

const at = new Date('2026-12-01T15:00:00.000Z')

function openCase() {
  return openSupportCase({
    channel: 'PLAYGROUND',
    patientEmail: 'pat@example.com',
    submissionId: null,
    at,
  })
}

describe('recordKnowledgeGap and listKnowledgeGaps', () => {
  it('stores each question with its case and lists them newest first', async () => {
    const opened = await openCase()
    const older = await recordKnowledgeGap({
      caseId: opened.id,
      question: 'Can I pay by PayPal?',
      at,
    })
    const newer = await recordKnowledgeGap({
      caseId: opened.id,
      question: 'Do you speak Spanish?',
      at: new Date('2026-12-02T15:00:00.000Z'),
    })

    expect(older).toEqual({
      id: expect.any(String),
      caseId: opened.id,
      question: 'Can I pay by PayPal?',
      resolvedBy: null,
      resolvedAt: null,
      knowledgeEntryId: null,
      createdAt: at,
    })
    expect(await listKnowledgeGaps()).toEqual([newer, older])
  })

  it('refuses a gap on a case that does not exist', async () => {
    await expect(recordKnowledgeGap({ caseId: 'missing', question: 'Hi?', at })).rejects.toThrow()
  })
})

describe('resolveKnowledgeGap', () => {
  it('marks only that gap resolved, once, and drops it from the open list', async () => {
    const opened = await openCase()
    const gap = await recordKnowledgeGap({ caseId: opened.id, question: 'PayPal?', at })
    const other = await recordKnowledgeGap({ caseId: opened.id, question: 'Spanish?', at })
    const later = new Date('2026-12-03T15:00:00.000Z')

    expect(await resolveKnowledgeGap(gap.id, { by: 'doc@example.com', at: later })).toEqual({
      ...gap,
      resolvedBy: 'doc@example.com',
      resolvedAt: later,
    })
    expect(await resolveKnowledgeGap(gap.id, { by: 'other@example.com', at })).toBeNull()
    expect(await listKnowledgeGaps()).toEqual([other])
  })
})
