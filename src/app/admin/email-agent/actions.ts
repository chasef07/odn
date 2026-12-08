'use server'

import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { adminAction } from '@/lib/admin-session'
import { now } from '@/lib/dates'
import { env } from '@/lib/env'
import { INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import {
  liveDeps,
  processEmail,
  type InboundEmail,
  type Mode,
  type Outcome,
  type WorkflowDeps,
} from '@/lib/email-agent/pipeline'
import { logger } from '@/lib/logger'

export type ModelCall = {
  name:
    | 'checkSafety'
    | 'classifyIntent'
    | 'extract'
    | 'extractRequest'
    | 'extractReplyDetails'
    | 'selectFaqEntries'
  ms: number
}

export type PlaygroundRun =
  | { ok: true; mode: Mode; gate: GateConfig; outcome: Outcome; calls: ModelCall[] }
  | { ok: false; error: string }

const PLAYGROUND_GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.7])) as Record<IntentTag, number>,
  margin: 0.2,
  enabled: ['note_status'],
}

const inputSchema = z.object({
  from: z.string().trim().min(1, 'From is required'),
  subject: z.string(),
  bodyText: z.string().trim().min(1, 'Body is required'),
  lastSystemEmail: z.enum(['maybe', 'approval', 'denial', 'payment', 'update']).nullable(),
  mode: z.enum(['dry-run', 'live']),
})

export type PlaygroundInput = z.input<typeof inputSchema>

export const runEmailAgentPlayground = adminAction(
  async (_admin, input: PlaygroundInput): Promise<PlaygroundRun> => {
    if (!env.EMAIL_AGENT_PLAYGROUND) {
      return { ok: false, error: 'The email agent playground is switched off' }
    }
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
    const { mode, ...fields } = parsed.data
    if (mode === 'live' && !env.EMAIL_AGENT_PLAYGROUND_LIVE) {
      return { ok: false, error: 'Live mode needs EMAIL_AGENT_PLAYGROUND_LIVE=true' }
    }

    const id = `playground-${randomUUID()}`
    const email: InboundEmail = {
      ...fields,
      gmailMessageId: id,
      threadId: id,
      receivedAt: now().toISOString(),
    }
    const calls: ModelCall[] = []
    try {
      const outcome = await processEmail(email, timed(liveDeps(), calls), {
        mode,
        gate: PLAYGROUND_GATE,
      })
      return { ok: true, mode, gate: PLAYGROUND_GATE, outcome, calls }
    } catch (error) {
      logger.error('Email agent playground run failed:', error)
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
)

function timed(deps: WorkflowDeps, calls: ModelCall[]): WorkflowDeps {
  function time<A, R>(name: ModelCall['name'], call: (arg: A) => Promise<R>) {
    return async (arg: A) => {
      const started = performance.now()
      try {
        return await call(arg)
      } finally {
        calls.push({ name, ms: Math.round(performance.now() - started) })
      }
    }
  }
  return {
    ...deps,
    checkSafety: time('checkSafety', deps.checkSafety),
    classifyIntent: time('classifyIntent', deps.classifyIntent),
    extract: time('extract', deps.extract),
    extractRequest: time('extractRequest', deps.extractRequest),
    extractReplyDetails: time('extractReplyDetails', deps.extractReplyDetails),
    selectFaqEntries: time('selectFaqEntries', deps.selectFaqEntries),
  }
}
