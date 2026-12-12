import { describe, expect, it } from 'vitest'
import { listKnowledgeGaps, recordKnowledgeGap } from '../knowledge-gaps'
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
      createdAt: at,
    })
    expect(await listKnowledgeGaps()).toEqual([newer, older])
  })

  it('refuses a gap on a case that does not exist', async () => {
    await expect(recordKnowledgeGap({ caseId: 'missing', question: 'Hi?', at })).rejects.toThrow()
  })
})
