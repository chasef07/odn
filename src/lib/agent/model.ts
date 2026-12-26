import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from 'ai'
import { isAnalyticsConfigured } from '@/db/analytics-query'
import { env } from '@/lib/env'

export const AGENT_MODEL_ID = 'zai-org/GLM-5.3'

const TELNYX_INFERENCE_URL = 'https://api.telnyx.com/v2/ai/openai'

export function isAgentConfigured(): boolean {
  return env.TELNYX_INFERENCE_API_KEY !== undefined && isAnalyticsConfigured()
}

export function agentModel(): LanguageModel {
  return telnyxModel(false)
}

const filledFromSchema: LanguageModelMiddleware = {
  transformParams: async ({ params }) => {
    const { responseFormat, prompt } = params
    if (responseFormat?.type !== 'json' || !responseFormat.schema) return params
    const content = `Reply with JSON that matches this JSON schema. Fill each field exactly as its description says.\n${JSON.stringify(responseFormat.schema)}`
    return {
      ...params,
      prompt: [{ role: 'system', content }, ...prompt],
      providerOptions: { ...params.providerOptions, telnyx: { reasoningEffort: 'none' } },
    }
  },
  wrapGenerate: async ({ doGenerate }) => {
    const result = await doGenerate()
    if (result.content.some((part) => part.type === 'text')) return result
    const finishReason = result.finishReason.unified
    throw Object.assign(new Error('The model returned no answer'), { finishReason })
  },
}

export function structuredOutputModel(): LanguageModel {
  return wrapLanguageModel({ model: telnyxModel(true), middleware: filledFromSchema })
}

function telnyxModel(supportsStructuredOutputs: boolean) {
  const apiKey = env.TELNYX_INFERENCE_API_KEY
  if (!apiKey) throw new Error('TELNYX_INFERENCE_API_KEY is not set')
  const telnyx = createOpenAICompatible({
    name: 'telnyx',
    baseURL: TELNYX_INFERENCE_URL,
    apiKey,
    supportsStructuredOutputs,
  })
  return telnyx(AGENT_MODEL_ID)
}
