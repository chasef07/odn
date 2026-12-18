import { describe, expect, it } from 'vitest'
import {
  claimGmailSend,
  isAppGmailSend,
  linkGmailSendMessage,
  listCaseGmailSends,
  markGmailSendFailed,
  markGmailSent,
  noteGmailSendError,
  type NewGmailSend,
} from '../gmail-sends'
import { db } from '../pool'
import { sql } from '../sql'
import { addCaseMessage } from '../support-cases'
import { openSupportCase } from '../support-case-lifecycle'
import { selectAll } from '../table'
import { gmailSends } from '../tables'

const at = new Date('2026-12-05T10:00:00.000Z')
const sentAt = new Date('2026-12-05T10:01:00.000Z')

async function openCase(patientEmail = 'patient@example.test') {
  return openSupportCase({ channel: 'EMAIL', patientEmail, submissionId: null, at })
}

function newSend(caseId: string, overrides: Partial<NewGmailSend> = {}): NewGmailSend {
  return {
    sendKey: 'key_b',
    caseId,
    gmailThreadId: 'thread_1',
    toAddress: 'patient@example.test',
    createdAt: at,
    ...overrides,
  }
}

async function sendRows() {
  return db.rows(sql`SELECT ${selectAll(gmailSends)} FROM gmail_sends ORDER BY send_key`)
}

async function sendRow(sendKey: string) {
  const row = (await sendRows()).find((send) => send.sendKey === sendKey)
  if (!row) throw new Error(`no gmail send ${sendKey}`)
  return row
}

async function claimKeys(caseId: string, keys: string[]) {
  for (const sendKey of keys) await claimGmailSend(newSend(caseId, { sendKey }))
}

describe('claimGmailSend', () => {
  it('claims a new send key as SENDING', async () => {
    const supportCase = await openCase()

    const claim = await claimGmailSend(newSend(supportCase.id))

    expect(claim).toEqual({
      claimed: true,
      send: {
        id: expect.any(String),
        sendKey: 'key_b',
        caseId: supportCase.id,
        gmailThreadId: 'thread_1',
        toAddress: 'patient@example.test',
        status: 'SENDING',
        gmailMessageId: null,
        caseMessageId: null,
        error: null,
        createdAt: at,
        sentAt: null,
      },
    })
    expect(await sendRows()).toEqual([claim.send])
  })

  it('refuses a key that is already sending and returns that send unchanged', async () => {
    const supportCase = await openCase()
    await claimKeys(supportCase.id, ['key_a', 'key_c', 'key_b'])
    const sending = await sendRow('key_b')

    const claim = await claimGmailSend(
      newSend(supportCase.id, { gmailThreadId: 'thread_2', toAddress: 'new@example.test' })
    )

    expect(claim).toEqual({ claimed: false, send: sending })
    expect(await sendRow('key_b')).toEqual(sending)
  })

  it('refuses a key that was already sent and returns that send unchanged', async () => {
    const supportCase = await openCase()
    await claimKeys(supportCase.id, ['key_a', 'key_c', 'key_b'])
    await markGmailSent('key_b', { gmailMessageId: 'gm_1', at: sentAt })
    const sent = await sendRow('key_b')

    const claim = await claimGmailSend(newSend(supportCase.id, { gmailThreadId: 'thread_2' }))

    expect(claim).toEqual({ claimed: false, send: sent })
    expect(await sendRow('key_b')).toEqual(sent)
  })

  it('reclaims a failed key as SENDING with the new recipient and thread and no error', async () => {
    const supportCase = await openCase()
    await claimGmailSend(newSend(supportCase.id))
    await markGmailSendFailed('key_b', 'Gmail returned 500')
    const failed = await sendRow('key_b')

    const claim = await claimGmailSend(
      newSend(supportCase.id, {
        gmailThreadId: 'thread_2',
        toAddress: 'new@example.test',
        createdAt: sentAt,
      })
    )

    const reclaimed = {
      ...failed,
      status: 'SENDING',
      gmailThreadId: 'thread_2',
      toAddress: 'new@example.test',
      error: null,
    }
    expect(claim).toEqual({ claimed: true, send: reclaimed })
    expect(await sendRows()).toEqual([reclaimed])
  })
})

describe('markGmailSent', () => {
  it('marks only that sending key as sent with its Gmail id and time', async () => {
    const supportCase = await openCase()
    await claimKeys(supportCase.id, ['key_a', 'key_b', 'key_c'])
    const before = await sendRows()

    await expect(markGmailSent('key_b', { gmailMessageId: 'gm_1', at: sentAt })).resolves.toBe(true)

    expect(await sendRows()).toEqual([
      before[0],
      { ...before[1], status: 'SENT', gmailMessageId: 'gm_1', sentAt },
      before[2],
    ])
  })

  it('refuses a key that already failed or was already sent', async () => {
    const supportCase = await openCase()
    await claimKeys(supportCase.id, ['key_failed', 'key_sent'])
    await markGmailSendFailed('key_failed', 'Gmail returned 500')
    await markGmailSent('key_sent', { gmailMessageId: 'gm_1', at })
    const before = await sendRows()

    await expect(markGmailSent('key_failed', { gmailMessageId: 'gm_2', at: sentAt })).resolves.toBe(
      false
    )
    await expect(markGmailSent('key_sent', { gmailMessageId: 'gm_3', at: sentAt })).resolves.toBe(
      false
    )

    expect(await sendRows()).toEqual(before)
  })

  it('refuses a key that was never claimed', async () => {
    await expect(markGmailSent('key_missing', { gmailMessageId: 'gm_1', at })).resolves.toBe(false)
  })
})

describe('markGmailSendFailed', () => {
  it('marks only that sending key as failed with its error', async () => {
    const supportCase = await openCase()
    await claimKeys(supportCase.id, ['key_a', 'key_b', 'key_c'])
    const before = await sendRows()

    await expect(markGmailSendFailed('key_b', 'Gmail returned 500')).resolves.toBe(true)

    expect(await sendRows()).toEqual([
      before[0],
      { ...before[1], status: 'FAILED', error: 'Gmail returned 500' },
      before[2],
    ])
  })

  it('refuses a key that already failed or was already sent', async () => {
    const supportCase = await openCase()
    await claimKeys(supportCase.id, ['key_failed', 'key_sent'])
    await markGmailSendFailed('key_failed', 'first error')
    await markGmailSent('key_sent', { gmailMessageId: 'gm_1', at })
    const before = await sendRows()

    await expect(markGmailSendFailed('key_failed', 'second error')).resolves.toBe(false)
    await expect(markGmailSendFailed('key_sent', 'late error')).resolves.toBe(false)

    expect(await sendRows()).toEqual(before)
  })
})

describe('noteGmailSendError', () => {
  it('notes the error on only that key, whatever its status', async () => {
    const supportCase = await openCase()
    await claimKeys(supportCase.id, ['key_a', 'key_b', 'key_c'])
    await markGmailSent('key_b', { gmailMessageId: 'gm_1', at: sentAt })
    const before = await sendRows()

    await expect(noteGmailSendError('key_b', 'could not record the reply')).resolves.toBe(true)

    expect(await sendRows()).toEqual([
      before[0],
      { ...before[1], error: 'could not record the reply' },
      before[2],
    ])
  })

  it('notes nothing for a key that was never claimed', async () => {
    await expect(noteGmailSendError('key_missing', 'error')).resolves.toBe(false)
  })
})

describe('linkGmailSendMessage', () => {
  async function caseMessage(caseId: string) {
    return addCaseMessage({
      caseId,
      direction: 'OUTBOUND',
      from: 'OnlineDoctorNote Support',
      subject: 'Re: Where is my note?',
      body: 'Your note is attached.',
      sentAt,
      outcome: null,
    })
  }

  it('links only that sent key to its case message', async () => {
    const supportCase = await openCase()
    const message = await caseMessage(supportCase.id)
    await claimKeys(supportCase.id, ['key_a', 'key_b', 'key_c'])
    await markGmailSent('key_a', { gmailMessageId: 'gm_a', at: sentAt })
    await markGmailSent('key_b', { gmailMessageId: 'gm_b', at: sentAt })
    await markGmailSent('key_c', { gmailMessageId: 'gm_c', at: sentAt })
    const before = await sendRows()

    await expect(linkGmailSendMessage('key_b', message.id)).resolves.toBe(true)

    expect(await sendRows()).toEqual([
      before[0],
      { ...before[1], caseMessageId: message.id },
      before[2],
    ])
  })

  it('refuses a key that is still sending or failed', async () => {
    const supportCase = await openCase()
    const message = await caseMessage(supportCase.id)
    await claimKeys(supportCase.id, ['key_failed', 'key_sending'])
    await markGmailSendFailed('key_failed', 'Gmail returned 500')
    const before = await sendRows()

    await expect(linkGmailSendMessage('key_sending', message.id)).resolves.toBe(false)
    await expect(linkGmailSendMessage('key_failed', message.id)).resolves.toBe(false)

    expect(await sendRows()).toEqual(before)
  })
})

describe('isAppGmailSend', () => {
  it('knows a Gmail id the app sent and no other', async () => {
    const supportCase = await openCase()
    await claimGmailSend(newSend(supportCase.id))
    await markGmailSent('key_b', { gmailMessageId: 'gm_b', at: sentAt })

    expect(await isAppGmailSend('gm_b')).toBe(true)
    expect(await isAppGmailSend('gm_a')).toBe(false)
    expect(await isAppGmailSend('gm_c')).toBe(false)
  })
})

describe('listCaseGmailSends', () => {
  it('lists the sends of only that case, oldest first, then by key', async () => {
    const supportCase = await openCase()
    const other = await openCase('other@example.test')
    await claimGmailSend(newSend(supportCase.id, { sendKey: 'key_late', createdAt: sentAt }))
    await claimGmailSend(newSend(other.id, { sendKey: 'key_other', createdAt: at }))
    await claimGmailSend(newSend(supportCase.id, { sendKey: 'key_z', createdAt: at }))
    await claimGmailSend(newSend(supportCase.id, { sendKey: 'key_y', createdAt: at }))

    expect((await listCaseGmailSends(supportCase.id)).map((send) => send.sendKey)).toEqual([
      'key_y',
      'key_z',
      'key_late',
    ])
  })

  it('lists nothing for a case with no sends', async () => {
    const supportCase = await openCase()
    const other = await openCase('other@example.test')
    await claimGmailSend(newSend(other.id))

    expect(await listCaseGmailSends(supportCase.id)).toEqual([])
  })
})
