'use server'

import { z } from 'zod'
import { adminAction } from '@/lib/admin-session'
import { env } from '@/lib/env'
import { CONVERSATIONS } from '@/lib/email-agent/playground/conversations'
import { seedPlaygroundPatients, type SeededPatient } from '@/lib/email-agent/playground/patients'
import {
  runConversation,
  type ConversationRun,
} from '@/lib/email-agent/playground/run-conversation'
import { runPlaygroundTurn, type PlaygroundTurn } from '@/lib/email-agent/playground/turn'
import { logger } from '@/lib/logger'

const OFF = 'The email agent playground is switched off'
const NOT_LIVE = 'Live mode needs EMAIL_AGENT_PLAYGROUND_LIVE=true'

const messageSchema = z.object({
  caseId: z.uuid().nullable(),
  from: z.string().trim().min(1, 'From is required'),
  subject: z.string(),
  bodyText: z.string().trim().min(1, 'Body is required'),
  lastSystemEmail: z.enum(['maybe', 'approval', 'denial', 'payment', 'update']).nullable(),
  mode: z.enum(['dry-run', 'live']),
})

export type PlaygroundMessageInput = z.input<typeof messageSchema>

export const sendPlaygroundMessage = adminAction(
  async (_admin, input: PlaygroundMessageInput): Promise<PlaygroundTurn> => {
    if (!env.EMAIL_AGENT_PLAYGROUND) return { ok: false, error: OFF }
    const parsed = messageSchema.safeParse(input)
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
    const { caseId, mode, ...message } = parsed.data
    if (mode === 'live' && !env.EMAIL_AGENT_PLAYGROUND_LIVE) return { ok: false, error: NOT_LIVE }
    return runPlaygroundTurn(caseId, message, { mode })
  }
)

export type SeedResult = { ok: true; patients: SeededPatient[] } | { ok: false; error: string }

export const seedPlaygroundTestPatients = adminAction(async (admin): Promise<SeedResult> => {
  if (!env.EMAIL_AGENT_PLAYGROUND) return { ok: false, error: OFF }
  if (!env.EMAIL_AGENT_PLAYGROUND_LIVE) return { ok: false, error: NOT_LIVE }
  try {
    return { ok: true, patients: await seedPlaygroundPatients(admin.doctorId) }
  } catch (error) {
    logger.error('Seeding playground patients failed:', error)
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
})

export type ConversationResult = { ok: true; run: ConversationRun } | { ok: false; error: string }

export const runPlaygroundConversation = adminAction(
  async (admin, id: string): Promise<ConversationResult> => {
    if (!env.EMAIL_AGENT_PLAYGROUND) return { ok: false, error: OFF }
    if (!env.EMAIL_AGENT_PLAYGROUND_LIVE) return { ok: false, error: NOT_LIVE }
    const conversation = CONVERSATIONS.find((c) => c.id === id)
    if (!conversation) return { ok: false, error: `No scenario ${id}` }
    try {
      return { ok: true, run: await runConversation(conversation, { adminId: admin.doctorId }) }
    } catch (error) {
      logger.error(`Playground scenario ${id} failed:`, error)
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
)
