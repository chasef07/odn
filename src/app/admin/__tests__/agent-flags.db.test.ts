import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetSession } = vi.hoisted(() => ({ mockGetSession: vi.fn() }))

vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: mockGetSession } } }))
vi.mock('next/headers', () => ({ headers: vi.fn().mockResolvedValue(new Headers()) }))

import { flagAgent } from '@/app/admin/_actions/agent-flags'
import { listCaseFlags } from '@/db/agent-reply-flags'
import { openSupportCase } from '@/db/support-case-lifecycle'
import { addCaseMessage, findSupportCase, listCaseMessages } from '@/db/support-cases'
import { AGENT_SENDER } from '@/lib/email-agent/senders'

const at = new Date('2026-12-01T15:00:00.000Z')

beforeEach(() => {
  mockGetSession.mockResolvedValue({
    user: { id: 'admin-1', email: 'doctor@example.test', emailVerified: true },
  })
})

async function threadWith(
  direction: 'INBOUND' | 'OUTBOUND',
  from: string,
  writtenBy: string | null = null
) {
  const { id } = await openSupportCase({
    channel: 'EMAIL',
    patientEmail: 'pat@example.com',
    submissionId: null,
    at,
  })
  const message = await addCaseMessage({
    caseId: id,
    direction,
    from,
    subject: 'Dates',
    body: 'Your request is noted.',
    sentAt: at,
    outcome: null,
    writtenBy,
    templateId: null,
  })
  return { id, message }
}

describe('flagging the agent', () => {
  it('stores what the reviewer would say with the reply, and leaves the case and thread alone', async () => {
    const { id, message } = await threadWith('OUTBOUND', AGENT_SENDER)
    const before = [await findSupportCase(id), await listCaseMessages(id)]

    expect(await flagAgent(id, message.id, { reason: 'WORDING', text: '  ' })).toEqual({
      ok: false,
      error: 'Write what you would say',
    })
    expect(
      await flagAgent(id, message.id, { reason: 'WORDING', text: ' We fixed your dates. ' })
    ).toMatchObject({ ok: true, flag: { text: 'We fixed your dates.', mine: true } })
    const first = await flagAgent(id, null, { reason: 'SHOULD_HANDLE', text: '' })
    expect(first).toMatchObject({ ok: true })
    expect(await flagAgent(id, null, { reason: 'SHOULD_HANDLE', text: '' })).toEqual(first)

    expect(await listCaseFlags(id)).toMatchObject([
      {
        messageId: message.id,
        replyBody: 'Your request is noted.',
        reason: 'WORDING',
        suggestedBody: 'We fixed your dates.',
        flaggedBy: 'doctor@example.test',
      },
      { messageId: null, replyBody: null, reason: 'SHOULD_HANDLE', suggestedBody: null, note: '' },
    ])
    expect([await findSupportCase(id), await listCaseMessages(id)]).toEqual(before)
  })

  it("refuses a patient's message, text a person wrote and a reply from another case", async () => {
    const patient = await threadWith('INBOUND', 'pat@example.com')
    const edited = await threadWith('OUTBOUND', AGENT_SENDER, 'ava@example.test')
    const other = await threadWith('OUTBOUND', AGENT_SENDER)

    for (const messageId of [patient.message.id, other.message.id]) {
      expect(
        await flagAgent(patient.id, messageId, { reason: 'SHOULD_HANDLE', text: '' })
      ).toMatchObject({ ok: false })
    }
    expect(
      await flagAgent(edited.id, edited.message.id, { reason: 'SHOULD_HANDLE', text: '' })
    ).toMatchObject({ ok: false })
    expect(await listCaseFlags(patient.id)).toEqual([])
  })
})
