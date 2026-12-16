import { describe, expect, it } from 'vitest'
import { autoSends, listAutoSendTags, setAutoSend } from '../email-agent-auto-send'
import { db } from '../pool'
import { sql } from '../sql'
import { selectAll } from '../table'
import { emailAgentAutoSend } from '../tables'

const at = new Date('2026-12-01T15:00:00.000Z')
const later = new Date('2026-12-02T15:00:00.000Z')

describe('auto-send settings', () => {
  it('drafts every tag until one is switched to auto-send', async () => {
    expect(await listAutoSendTags()).toEqual([])
    expect(await autoSends('note_status')).toBe(false)
  })

  it('switches a tag on once, keeping who and when it was first switched on', async () => {
    await setAutoSend('note_status', true, { by: 'doc@example.com', at })
    await setAutoSend('note_status', true, { by: 'other@example.com', at: later })
    await setAutoSend('general_question', true, { by: 'doc@example.com', at })

    expect(await autoSends('note_status')).toBe(true)
    expect(await autoSends('refund_request')).toBe(false)
    expect(await listAutoSendTags()).toEqual(['general_question', 'note_status'])
    expect(
      await db.rows(
        sql`SELECT ${selectAll(emailAgentAutoSend)} FROM email_agent_auto_send WHERE tag = 'note_status'`
      )
    ).toEqual([{ tag: 'note_status', enabledBy: 'doc@example.com', enabledAt: at }])
  })

  it('switches only that tag back to drafts', async () => {
    await setAutoSend('note_status', true, { by: 'doc@example.com', at })
    await setAutoSend('general_question', true, { by: 'doc@example.com', at })

    await setAutoSend('note_status', false, { by: 'doc@example.com', at: later })

    expect(await listAutoSendTags()).toEqual(['general_question'])
  })
})
