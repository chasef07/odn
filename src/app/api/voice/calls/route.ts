import type { NextRequest } from 'next/server'
import type { z } from 'zod'
import { recordVoiceCall } from '@/db/voice-calls'
import { refuseUnlessVoiceAgent, respondToVoiceAgent } from '@/lib/voice-agent'
import { finishedCallSchema } from '@/lib/voice-calls'

const MAX_BODY_BYTES = 1024 * 1024
const MAX_LISTED_FIELDS = 20

async function readCappedBody(request: NextRequest): Promise<string | null> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function invalidFields(error: z.ZodError): string[] {
  const fields = error.issues.map((issue) => issue.path.join('.') || 'body')
  return [...new Set(fields)].slice(0, MAX_LISTED_FIELDS)
}

function loggableError(error: unknown): { name?: string; code?: unknown } {
  if (!(error instanceof Error)) return {}
  return { name: error.name, code: 'code' in error ? error.code : undefined }
}

export async function POST(request: NextRequest) {
  const refusal = refuseUnlessVoiceAgent(request)
  if (refusal) return refusal

  const body = await readCappedBody(request)
  if (body === null) {
    return respondToVoiceAgent({ error: `Body is over ${MAX_BODY_BYTES} bytes` }, 413)
  }

  const call = finishedCallSchema.safeParse(parseJson(body))
  if (!call.success) {
    return respondToVoiceAgent({ error: 'Invalid call', fields: invalidFields(call.error) }, 400)
  }

  try {
    const { created } = await recordVoiceCall(call.data)
    return respondToVoiceAgent({ created }, created ? 201 : 200)
  } catch (error) {
    console.error('Voice call could not be stored', loggableError(error))
    return respondToVoiceAgent({ error: 'Call could not be stored' }, 500)
  }
}
