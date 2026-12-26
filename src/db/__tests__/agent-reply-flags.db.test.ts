import { describe, expect, it } from 'vitest'
import {
  addAgentReplyFlag,
  editOwnFlag,
  FLAGGED_LIMIT,
  listCaseFlags,
  listFlaggedCases,
  removeOwnFlag,
} from '../agent-reply-flags'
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

const JASON = 'doc@example.com'
const AVA = 'ava@example.com'

function shouldHandle(caseId: string, minute: number, flaggedBy = JASON) {
  return addAgentReplyFlag({
    caseId,
    messageId: null,
    replyBody: null,
    tag: null,
    templateId: null,
    reason: 'SHOULD_HANDLE',
    note: `Note ${minute}`,
    suggestedBody: null,
    flaggedBy,
    at: minutes(minute),
  })
}

describe('flags the team wrote', () => {
  it('lists a case oldest first and every case newest first, without automatic ones', async () => {
    const [one, two] = [await openCase(), await openCase()]
    const late = await shouldHandle(one.id, 3)
    const early = await shouldHandle(one.id, 1)
    const other = await shouldHandle(two.id, 2)
    await flag(one.id, 4)

    expect(await listCaseFlags(one.id)).toEqual([early, late])
    expect(await listFlaggedCases()).toEqual(
      [late, other, early].map((found) => ({ ...found, patientEmail: 'pat@example.com' }))
    )
  })

  it('stops the full list at the newest flags', async () => {
    const opened = await openCase()
    for (let minute = 0; minute <= FLAGGED_LIMIT; minute += 1) await shouldHandle(opened.id, minute)

    const listed = await listFlaggedCases()

    expect(listed).toHaveLength(FLAGGED_LIMIT)
    expect(listed[0].note).toBe(`Note ${FLAGGED_LIMIT}`)
  })

  it('lets only its author edit or remove a flag, and touches no other flag', async () => {
    const opened = await openCase()
    const mine = await shouldHandle(opened.id, 1)
    const alsoMine = await shouldHandle(opened.id, 2)
    const wording = { reason: 'WORDING', note: '', suggestedBody: 'We fixed it.' } as const

    expect(await editOwnFlag(mine.id, AVA, wording)).toBeNull()
    expect(await removeOwnFlag(mine.id, AVA)).toBe(false)
    expect(await listCaseFlags(opened.id)).toEqual([mine, alsoMine])

    expect(await editOwnFlag(mine.id, JASON, wording)).toEqual({ ...mine, ...wording })
    expect(await listCaseFlags(opened.id)).toEqual([{ ...mine, ...wording }, alsoMine])

    expect(await removeOwnFlag(mine.id, JASON)).toBe(true)
    expect(await listCaseFlags(opened.id)).toEqual([alsoMine])
  })
})
