import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  INTENT_TAGS,
  checkSafety,
  classifyIntent,
  judgeEmptyReply,
  type ClassifyInput,
  type IntentTag,
} from '@/lib/email-agent/classify'
import { DECISION_URL } from '@/lib/email-agent/classify/decision-client'

const INPUT: ClassifyInput = {
  messages: [
    {
      from: 'patient',
      text: 'Hi, I paid yesterday and have not received my note yet.',
      sentAt: '2026-01-02T15:00:00Z',
    },
  ],
  lastSystemEmail: 'payment',
}

const fetchMock = vi.fn()

function reply(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function distribution(top: IntentTag, topValue: number): Record<IntentTag, number> {
  const rest = (1 - topValue) / (INTENT_TAGS.length - 1)
  return Object.fromEntries(
    INTENT_TAGS.map((tag) => [tag, tag === top ? topValue : rest])
  ) as Record<IntentTag, number>
}

function choiceBody(answer: Record<string, unknown>, model = 'telnyx/decision-flash') {
  return {
    model,
    answers: { answer: { type: 'choice', confidence: 0.9, ...answer } },
    usage: { input_tokens: 900, output_tokens: 1 },
  }
}

function requestBody(): Record<string, unknown> {
  const [, init] = fetchMock.mock.calls[0]
  return JSON.parse(init.body)
}

beforeEach(() => {
  process.env.TELNYX_INFERENCE_API_KEY = 'test-inference-key'
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  fetchMock.mockReset()
  vi.unstubAllGlobals()
})

describe('classifyIntent', () => {
  it('asks one choice question over the 21 tags and returns the validated verdict', async () => {
    const probabilities = distribution('note_status', 0.8)
    fetchMock.mockResolvedValue(reply(200, choiceBody({ choice: 'note_status', probabilities })))

    const verdict = await classifyIntent(INPUT)

    expect(verdict).toEqual({ tag: 'note_status', probabilities, model: 'telnyx/decision-flash' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(DECISION_URL)
    expect(url).toBe('https://api.telnyx.com/v2/ai/typesafe/v1/systemone')
    expect(init.method).toBe('POST')
    expect(init.headers.authorization).toBe('Bearer test-inference-key')
    const body = requestBody()
    expect(body.model).toBe('telnyx/decision-flash')
    expect(body.state).toEqual({ lastSystemEmail: 'payment', messages: INPUT.messages })
    const question = (body.questions as Record<string, { type: string; criteria: object }>).answer
    expect(question.type).toBe('choice')
    expect(Object.keys(question.criteria)).toEqual([...INTENT_TAGS])
    expect(INTENT_TAGS).toHaveLength(21)
  })

  it('sends the model it is given', async () => {
    fetchMock.mockResolvedValue(
      reply(
        200,
        choiceBody(
          { choice: 'refund', probabilities: distribution('refund', 0.6) },
          'telnyx/decision-pro'
        )
      )
    )

    const verdict = await classifyIntent(INPUT, { model: 'telnyx/decision-pro' })

    expect(requestBody().model).toBe('telnyx/decision-pro')
    expect(verdict.model).toBe('telnyx/decision-pro')
  })

  it('accepts probabilities that sum to 1 within rounding', async () => {
    const probabilities = { ...distribution('refund', 0.6), other: 0 }
    probabilities.other = 1.0009 - Object.values(probabilities).reduce((sum, value) => sum + value)
    fetchMock.mockResolvedValue(reply(200, choiceBody({ choice: 'refund', probabilities })))

    await expect(classifyIntent(INPUT)).resolves.toMatchObject({ tag: 'refund' })
  })

  const malformed: [string, unknown, string][] = [
    ['a body that is not JSON', 'not json', 'Response is not JSON'],
    ['no answers', { model: 'telnyx/decision-flash', usage: {} }, 'Missing answers'],
    [
      'a different model',
      choiceBody(
        { choice: 'refund', probabilities: distribution('refund', 0.6) },
        'telnyx/decision-pro'
      ),
      'Asked telnyx/decision-flash but telnyx/decision-pro answered',
    ],
    [
      'an extra answer id',
      {
        model: 'telnyx/decision-flash',
        answers: { answer: {}, extra: {} },
      },
      'Unexpected answer ids',
    ],
    [
      'a noul answer',
      { model: 'telnyx/decision-flash', answers: { answer: { type: 'noul', noul: 0.4 } } },
      'Invalid answer type',
    ],
    [
      'a missing label',
      choiceBody({
        choice: 'refund',
        probabilities: Object.fromEntries(
          Object.entries(distribution('refund', 0.6)).filter(([tag]) => tag !== 'other')
        ),
      }),
      'Invalid probabilities',
    ],
    [
      'an unknown label',
      choiceBody({
        choice: 'refund',
        probabilities: { ...distribution('refund', 0.6), made_up: 0 },
      }),
      'Invalid probabilities',
    ],
    [
      'probabilities that do not sum to 1',
      choiceBody({
        choice: 'refund',
        probabilities: { ...distribution('refund', 0.6), other: 0.5 },
      }),
      'Invalid probabilities',
    ],
    [
      'a probability above 1',
      choiceBody({
        choice: 'refund',
        probabilities: { ...distribution('refund', 0.6), other: 1.2 },
      }),
      'Invalid probabilities',
    ],
    [
      'a probability that is a string',
      choiceBody({
        choice: 'refund',
        probabilities: { ...distribution('refund', 0.6), other: '0.02' },
      }),
      'Invalid probabilities',
    ],
    [
      'a choice outside the tags',
      choiceBody({ choice: 'made_up', probabilities: distribution('refund', 0.6) }),
      'Invalid choice',
    ],
    [
      'a choice that is not the most likely tag',
      choiceBody({ choice: 'other', probabilities: distribution('refund', 0.6) }),
      'Invalid choice',
    ],
  ]

  it.each(malformed)('fails loudly on %s', async (_, body, message) => {
    fetchMock.mockResolvedValue(reply(200, body))

    await expect(classifyIntent(INPUT)).rejects.toThrow(message)
  })

  it('fails loudly on a response over 1 MB', async () => {
    fetchMock.mockResolvedValue(reply(200, 'x'.repeat(1024 * 1024 + 1)))

    await expect(classifyIntent(INPUT)).rejects.toThrow('Response too large')
  })

  it('reports the status and the Telnyx error message on an HTTP error', async () => {
    fetchMock.mockResolvedValue(
      reply(422, { error: { message: 'Question "answer" requires instructions.' } })
    )

    await expect(classifyIntent(INPUT)).rejects.toThrow(
      'Decision model returned 422: Question "answer" requires instructions.'
    )
  })

  it('reports the status when the error body is not JSON', async () => {
    fetchMock.mockResolvedValue(reply(502, '<html>Bad gateway</html>'))

    await expect(classifyIntent(INPUT)).rejects.toThrow(
      'Decision model returned 502: no error message'
    )
  })

  it('refuses to call without an inference key', async () => {
    delete process.env.TELNYX_INFERENCE_API_KEY

    await expect(classifyIntent(INPUT)).rejects.toThrow('TELNYX_INFERENCE_API_KEY is not set')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('checkSafety', () => {
  it('asks one noul question and returns the emergency probability', async () => {
    fetchMock.mockResolvedValue(
      reply(200, {
        model: 'telnyx/decision-flash',
        answers: { answer: { type: 'noul', noul: 0.03 } },
        usage: { input_tokens: 400, output_tokens: 1 },
      })
    )

    const verdict = await checkSafety(INPUT)

    expect(verdict).toEqual({ emergency: 0.03, model: 'telnyx/decision-flash' })
    const question = (requestBody().questions as Record<string, Record<string, unknown>>).answer
    expect(question.type).toBe('noul')
    expect(question).not.toHaveProperty('criteria')
    expect(question.instructions).toMatch(/self-harm, suicidal thoughts, a seizure/)
  })

  it.each([
    ['a probability above 1', { type: 'noul', noul: 1.5 }, 'Invalid probability'],
    ['a missing probability', { type: 'noul' }, 'Invalid probability'],
    ['a choice answer', { type: 'choice', choice: 'yes' }, 'Invalid answer type'],
  ])('fails loudly on %s', async (_, answer, message) => {
    fetchMock.mockResolvedValue(reply(200, { model: 'telnyx/decision-flash', answers: { answer } }))

    await expect(checkSafety(INPUT)).rejects.toThrow(message)
  })
})

describe('judgeEmptyReply', () => {
  it('judges every patient message since our latest one as a single reply', async () => {
    const noul = (value: number) =>
      reply(200, {
        model: 'telnyx/decision-flash',
        answers: { answer: { type: 'noul', noul: value } },
      })
    fetchMock.mockResolvedValueOnce(noul(0.2)).mockResolvedValueOnce(noul(0.7))
    const messages: ClassifyInput['messages'] = [
      { from: 'patient', text: 'First email', sentAt: '2026-01-01T15:00:00Z' },
      { from: 'us', text: 'Which day?', sentAt: '2026-01-02T15:00:00Z' },
      { from: 'patient', text: 'December 5 only.', sentAt: '2026-01-03T15:00:00Z' },
      { from: 'patient', text: 'Did you get my answer?', sentAt: '2026-01-04T15:00:00Z' },
    ]

    const empty = await judgeEmptyReply({ messages, lastSystemEmail: 'maybe' })

    expect(empty).toBe(0.7)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(requestBody().state).toEqual({
      lastSystemEmail: 'maybe',
      messages: [
        messages[0],
        messages[1],
        {
          from: 'patient',
          text: 'December 5 only.\n\nDid you get my answer?',
          sentAt: '2026-01-04T15:00:00Z',
        },
      ],
    })
  })
})
