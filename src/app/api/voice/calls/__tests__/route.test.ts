import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { recordVoiceCall } = vi.hoisted(() => ({ recordVoiceCall: vi.fn() }))

vi.mock('@/db/voice-calls', () => ({ recordVoiceCall }))

import { POST } from '../route'

const SECRET = 'test-voice-agent-secret'
const PHONE = '+15555550123'
const SAID = 'I need to verify a note'

function call(change: Record<string, unknown> = {}) {
  return {
    sessionId: 'RM_abc123',
    callerPhone: PHONE,
    startedAt: '2026-12-01T15:00:00.123456+00:00',
    endedAt: '2026-12-01T10:02:05-05:00',
    transcript: [
      { speaker: 'agent', text: 'Hello, this is Ava.', at: '2026-12-01T15:00:02Z' },
      { speaker: 'caller', text: SAID, at: '2026-12-01T15:00:06Z' },
    ],
    ...change,
  }
}

function send(body: unknown, authorization: string | null = `Bearer ${SECRET}`) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (authorization) headers.set('authorization', authorization)
  return POST(
    new NextRequest('http://localhost/api/voice/calls', {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )
}

describe('POST /api/voice/calls', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    recordVoiceCall.mockResolvedValue({ created: true })
    process.env.VOICE_AGENT_SECRET = SECRET
  })

  it.each([
    ['no authorization header', null],
    ['the wrong secret', 'Bearer not-the-secret'],
  ])('rejects a request with %s and stores nothing', async (_label, authorization) => {
    const response = await send(call(), authorization)

    expect(response.status).toBe(401)
    expect(recordVoiceCall).not.toHaveBeenCalled()
  })

  it('refuses every request when no voice agent secret is configured', async () => {
    delete process.env.VOICE_AGENT_SECRET
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const response = await send(call(), 'Bearer undefined')

    expect(response.status).toBe(503)
    expect(recordVoiceCall).not.toHaveBeenCalled()
    logged.mockRestore()
  })

  it('stores a finished call and answers 201', async () => {
    const response = await send(call())

    expect(response.status).toBe(201)
    expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0')
    await expect(response.json()).resolves.toEqual({ created: true })
    expect(recordVoiceCall).toHaveBeenCalledWith({
      sessionId: 'RM_abc123',
      callerPhone: PHONE,
      startedAt: new Date('2026-12-01T15:00:00.123Z'),
      endedAt: new Date('2026-12-01T15:02:05.000Z'),
      transcript: [
        { speaker: 'agent', text: 'Hello, this is Ava.', at: new Date('2026-12-01T15:00:02Z') },
        { speaker: 'caller', text: SAID, at: new Date('2026-12-01T15:00:06Z') },
      ],
    })
  })

  it('answers 200 when the session was already stored, so a retry is safe', async () => {
    recordVoiceCall.mockResolvedValue({ created: false })

    const response = await send(call())

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ created: false })
  })

  it('accepts a withheld number and an empty transcript', async () => {
    const response = await send(call({ callerPhone: null, transcript: [] }))

    expect(response.status).toBe(201)
    expect(recordVoiceCall).toHaveBeenCalledWith(
      expect.objectContaining({ callerPhone: null, transcript: [] })
    )
  })

  it('drops blank turns and the characters Postgres cannot store', async () => {
    const at = '2026-12-01T15:00:02Z'
    await send(
      call({
        transcript: [
          { speaker: 'caller', text: '  \u0000 ', at },
          { speaker: 'caller', text: ' yes\u0000 \ud83d ', at },
        ],
      })
    )

    expect(recordVoiceCall.mock.calls[0][0].transcript).toEqual([
      { speaker: 'caller', text: 'yes \ufffd', at: new Date(at) },
    ])
  })

  it.each([
    ['a body that is not JSON', 'not json', ['body']],
    ['a body that is not an object', '[]', ['body']],
    ['a missing session id', call({ sessionId: undefined }), ['sessionId']],
    ['a blank session id', call({ sessionId: ' ' }), ['sessionId']],
    ['a missing phone', call({ callerPhone: undefined }), ['callerPhone']],
    ['a phone that is not E.164', call({ callerPhone: 'anonymous' }), ['callerPhone']],
    ['a start without a zone', call({ startedAt: '2026-12-01T15:00:00' }), ['startedAt']],
    [
      'a start Postgres could not read back',
      call({ startedAt: '0001-01-01T00:00:00+05:00' }),
      ['startedAt'],
    ],
    ['an end past year 9999 in UTC', call({ endedAt: '9999-12-31T23:59:59-05:00' }), ['endedAt']],
    ['an end before the start', call({ endedAt: '2026-12-01T14:00:00Z' }), ['endedAt']],
    ['a missing transcript', call({ transcript: undefined }), ['transcript']],
    [
      'an unknown speaker',
      call({ transcript: [{ speaker: 'assistant', text: SAID, at: '2026-12-01T15:00:02Z' }] }),
      ['transcript.0.speaker'],
    ],
  ])('rejects %s and names only the field', async (_label, body, fields) => {
    const response = await send(body)

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: 'Invalid call', fields })
    expect(recordVoiceCall).not.toHaveBeenCalled()
  })

  it('lists at most 20 invalid fields', async () => {
    const response = await send(call({ transcript: Array.from({ length: 50 }, () => 'nope') }))

    expect((await response.json()).fields).toHaveLength(20)
  })

  it('accepts a body of exactly 1 MiB and rejects one byte more', async () => {
    const body = JSON.stringify(call())
    const full = body.padEnd(1024 * 1024, ' ')

    expect((await send(full)).status).toBe(201)
    expect((await send(`${full} `)).status).toBe(413)
    expect(recordVoiceCall).toHaveBeenCalledTimes(1)
  })

  it('answers 500 and logs neither the phone number nor the transcript when storing fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    recordVoiceCall.mockRejectedValue(
      Object.assign(new Error(`bad row ${PHONE}`), { code: '23514', detail: `${PHONE} ${SAID}` })
    )

    const response = await send(call())

    expect(response.status).toBe(500)
    await expect(response.json()).resolves.toEqual({ error: 'Call could not be stored' })
    expect(logged.mock.calls).toEqual([
      ['Voice call could not be stored', { name: 'Error', code: '23514' }],
    ])
    logged.mockRestore()
  })
})
