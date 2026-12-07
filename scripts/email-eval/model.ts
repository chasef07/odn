import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { LanguageModel } from 'ai'
import { AGENT_MODEL_ID } from '../../src/lib/agent/model'
import { env } from '../../src/lib/env'

const TELNYX_INFERENCE_URL = 'https://api.telnyx.com/v2/ai/openai'

export function generatorModel(): LanguageModel {
  const apiKey = env.TELNYX_INFERENCE_API_KEY
  if (!apiKey) throw new Error('TELNYX_INFERENCE_API_KEY is not set')
  const telnyx = createOpenAICompatible({
    name: 'telnyx',
    baseURL: TELNYX_INFERENCE_URL,
    apiKey,
    supportsStructuredOutputs: true,
  })
  return telnyx(AGENT_MODEL_ID)
}
