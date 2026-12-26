import { generateText, Output } from 'ai'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { structuredOutputModel } from '../model'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function modelAnswers(content: string | null, finishReason: string) {
  vi.stubEnv('TELNYX_INFERENCE_API_KEY', 'test-key')
  const send = vi.fn(async (_url: string, _init: { body: string }) =>
    Response.json({
      id: 'r1',
      created: 0,
      model: 'fake',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finishReason }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
  )
  vi.stubGlobal('fetch', send)
  return send
}

const ask = () =>
  generateText({
    model: structuredOutputModel(),
    output: Output.object({ schema: z.object({ fruit: z.string().describe('the ripest fruit') }) }),
    system: 'You read emails.',
    prompt: 'Which one?',
  })

it('shows the model the field descriptions and turns its reasoning off', async () => {
  const send = modelAnswers('{"fruit":"pear"}', 'stop')
  const { output } = await ask()
  expect(output).toEqual({ fruit: 'pear' })
  const body = JSON.parse(send.mock.calls[0][1].body)
  expect(body.reasoning_effort).toBe('none')
  expect(body.response_format.type).toBe('json_schema')
  expect(JSON.stringify(body.messages)).toContain('the ripest fruit')
  expect(JSON.stringify(body.messages)).toContain('You read emails.')
})

it('says why the model gave no answer', async () => {
  modelAnswers(null, 'length')
  await expect(ask()).rejects.toMatchObject({ finishReason: 'length' })
})
