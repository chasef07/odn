import { describe, expect, it } from 'vitest'
import { autoSendOverride, listAutoSendOverrides, setAutoSend } from '../email-agent-auto-send'
import { db } from '../pool'
import { sql } from '../sql'
import { selectAll } from '../table'
import { emailAgentAutoSend } from '../tables'

const at = new Date('2026-12-01T15:00:00.000Z')
const later = new Date('2026-12-02T15:00:00.000Z')

describe('auto-send overrides', () => {
  it('has no override until Jason sets one', async () => {
    expect(await listAutoSendOverrides()).toEqual([])
    expect(await autoSendOverride('note_status')).toBeNull()
  })

  it('stores each tag once, keeping the latest choice and who made it', async () => {
    await setAutoSend('note_status', false, { by: 'doc@example.com', at })
    await setAutoSend('note_status', true, { by: 'other@example.com', at: later })
    await setAutoSend('general_question', false, { by: 'doc@example.com', at })

    expect(await autoSendOverride('note_status')).toBe(true)
    expect(await autoSendOverride('general_question')).toBe(false)
    expect(await autoSendOverride('refund')).toBeNull()
    expect(await listAutoSendOverrides()).toEqual([
      { tag: 'general_question', autoSend: false },
      { tag: 'note_status', autoSend: true },
    ])
    expect(
      await db.rows(
        sql`SELECT ${selectAll(emailAgentAutoSend)} FROM email_agent_auto_send WHERE tag = 'note_status'`
      )
    ).toEqual([{ tag: 'note_status', autoSend: true, setBy: 'other@example.com', setAt: later }])
  })
})
