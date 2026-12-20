import { describe, expect, it } from 'vitest'
import { addAgentReplyFlag } from '../agent-reply-flags'
import { openSupportCase } from '../support-case-lifecycle'

const at = new Date('2026-12-01T15:00:00.000Z')

function minutes(count: number) {
  return new Date(at.getTime() + count * 60_000)
}

async function openCase() {
  return openSupportCase({
    channel: 'EMAIL',
    patientEmail: 'pat@example.com',
    submissionId: null,
    at,
  })
}

function flag(caseId: string, minute: number) {
  return addAgentReplyFlag({
    caseId,
    messageId: null,
    replyBody: `Reply ${minute}`,
    tag: 'note_status',
    templateId: 'note_resent',
    reason: 'WRONG_TONE',
    note: 'Too stiff',
    suggestedBody: null,
    flaggedBy: 'doc@example.com',
    at: minutes(minute),
  })
}

describe('agent reply flags', () => {
  it('stores a flag with the reply, its tag and Jason’s note', async () => {
    const opened = await openCase()

    expect(await flag(opened.id, 1)).toEqual({
      id: expect.any(String),
      caseId: opened.id,
      messageId: null,
      replyBody: 'Reply 1',
      tag: 'note_status',
      templateId: 'note_resent',
      reason: 'WRONG_TONE',
      note: 'Too stiff',
      suggestedBody: null,
      flaggedBy: 'doc@example.com',
      createdAt: minutes(1),
    })
  })

  it('stores suggested wording, and refuses wording on a flag or a suggestion without it', async () => {
    const opened = await openCase()
    const base = {
      caseId: opened.id,
      messageId: null,
      replyBody: 'Hi there.',
      tag: null,
      templateId: 'note_resent',
      note: '',
      flaggedBy: 'doc@example.com',
      at,
    }

    expect(
      await addAgentReplyFlag({ ...base, reason: 'WORDING', suggestedBody: 'Hello.' })
    ).toMatchObject({ reason: 'WORDING', suggestedBody: 'Hello.' })
    await expect(
      addAgentReplyFlag({ ...base, reason: 'EDITED', suggestedBody: null })
    ).rejects.toThrow(/agent_reply_flags_suggested_body_check/)
    await expect(
      addAgentReplyFlag({ ...base, reason: 'OTHER', suggestedBody: 'Hello.' })
    ).rejects.toThrow(/agent_reply_flags_suggested_body_check/)
  })
})
