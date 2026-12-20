import { describe, expect, it } from 'vitest'
import { agentPause, setAgentPause } from '../email-agent-pause'
import { db } from '../pool'
import { sql } from '../sql'
import { insert, selectAll } from '../table'
import { emailAgentPause } from '../tables'

const at = new Date('2026-12-01T15:00:00.000Z')
const later = new Date('2026-12-02T15:00:00.000Z')

describe('agent pause', () => {
  it('is not set until someone pauses the agent', async () => {
    expect(await agentPause()).toBeNull()
  })

  it('keeps one row with the latest choice, who made it and when', async () => {
    expect(await setAgentPause(true, { by: 'doc@example.com', at })).toEqual({
      paused: true,
      setBy: 'doc@example.com',
      setAt: at,
    })
    await setAgentPause(false, { by: 'staff@example.com', at: later })

    expect(await agentPause()).toEqual({ paused: false, setBy: 'staff@example.com', setAt: later })
    expect(await db.rows(sql`SELECT ${selectAll(emailAgentPause)} FROM email_agent_pause`)).toEqual(
      [{ id: true, paused: false, setBy: 'staff@example.com', setAt: later }]
    )
  })

  it('refuses a second row', async () => {
    await expect(
      db.affected(
        sql`${insert(emailAgentPause, { id: false, paused: true, setBy: 'x', setAt: at })}`
      )
    ).rejects.toThrow(/email_agent_pause_one_row/)
  })
})
