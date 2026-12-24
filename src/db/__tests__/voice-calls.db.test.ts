import { describe, expect, it } from 'vitest'
import type { FinishedCall } from '@/lib/voice-calls'
import { findVoiceCall, listVoiceCalls, recordVoiceCall } from '../voice-calls'

function finishedCall(sessionId: string, change: Partial<FinishedCall> = {}): FinishedCall {
  return {
    sessionId,
    callerPhone: '+15555550123',
    startedAt: new Date('2026-12-01T15:00:00.000Z'),
    endedAt: new Date('2026-12-01T15:02:05.000Z'),
    transcript: [],
    ...change,
  }
}

const EVERY_CALL = { skip: 0, take: 100 }

describe('recordVoiceCall', () => {
  it('stores the call with its turns in the order they were given', async () => {
    const transcript: FinishedCall['transcript'] = [
      { speaker: 'agent', text: 'Hello, "Ava" here.', at: new Date('2026-12-01T15:00:02.500Z') },
      { speaker: 'caller', text: 'Hola, ¿qué tal? 👋', at: new Date('2026-12-01T15:00:06.000Z') },
      { speaker: 'agent', text: 'Go ahead.', at: new Date('2026-12-01T15:00:05.000Z') },
    ]

    expect(await recordVoiceCall(finishedCall('RM_a', { transcript }))).toEqual({ created: true })
    await recordVoiceCall(finishedCall('RM_other'))

    const { calls } = await listVoiceCalls(EVERY_CALL)
    const details = await Promise.all(calls.map((call) => findVoiceCall(call.id)))
    expect(details.find((call) => call?.sessionId === 'RM_a')).toEqual({
      ...finishedCall('RM_a', { transcript }),
      id: expect.any(String),
      createdAt: expect.any(Date),
    })
  })

  it('keeps the first copy of a session and adds no row when it is sent again', async () => {
    await recordVoiceCall(finishedCall('RM_a'))

    const again = await recordVoiceCall(finishedCall('RM_a', { callerPhone: '+15555550199' }))

    expect(again).toEqual({ created: false })
    const { calls, total } = await listVoiceCalls(EVERY_CALL)
    expect(total).toBe(1)
    expect(calls.map((call) => call.callerPhone)).toEqual(['+15555550123'])
  })

  it('stores one row when the same session arrives twice at once', async () => {
    const results = await Promise.all([
      recordVoiceCall(finishedCall('RM_a')),
      recordVoiceCall(finishedCall('RM_a')),
    ])

    expect(results.filter((result) => result.created)).toHaveLength(1)
    expect((await listVoiceCalls(EVERY_CALL)).total).toBe(1)
  })

  it('refuses a call that ends before it starts', async () => {
    const call = finishedCall('RM_a', { endedAt: new Date('2026-12-01T14:59:59.000Z') })

    await expect(recordVoiceCall(call)).rejects.toThrow('voice_calls_ended_at_check')
  })
})

describe('listVoiceCalls', () => {
  it('returns the newest calls first, one page at a time, without transcripts', async () => {
    for (const day of ['02', '04', '01', '03']) {
      await recordVoiceCall(
        finishedCall(`RM_${day}`, {
          callerPhone: day === '03' ? null : `+155555501${day}`,
          startedAt: new Date(`2026-12-${day}T15:00:00.000Z`),
          endedAt: new Date(`2026-12-${day}T15:01:00.000Z`),
        })
      )
    }

    const first = await listVoiceCalls({ skip: 0, take: 3 })
    const second = await listVoiceCalls({ skip: 3, take: 3 })

    expect(first.total).toBe(4)
    expect(first.calls.map((call) => call.callerPhone)).toEqual([
      '+15555550104',
      null,
      '+15555550102',
    ])
    expect(second.calls).toEqual([
      {
        id: expect.any(String),
        callerPhone: '+15555550101',
        startedAt: new Date('2026-12-01T15:00:00.000Z'),
        endedAt: new Date('2026-12-01T15:01:00.000Z'),
      },
    ])
  })

  it('orders calls that started together by id, so pages never repeat or skip one', async () => {
    for (let index = 0; index < 8; index++) await recordVoiceCall(finishedCall(`RM_${index}`))

    const ids = (await listVoiceCalls(EVERY_CALL)).calls.map((call) => call.id)

    expect(ids).toEqual([...ids].sort().reverse())
  })

  it('is empty before any call is stored', async () => {
    expect(await listVoiceCalls(EVERY_CALL)).toEqual({ calls: [], total: 0 })
  })
})

describe('findVoiceCall', () => {
  it('returns null for an unknown id', async () => {
    await recordVoiceCall(finishedCall('RM_a'))

    expect(await findVoiceCall('unknown')).toBeNull()
  })
})
