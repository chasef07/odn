import { transcriptSchema, type FinishedCall, type Transcript } from '@/lib/voice-calls'
import { db } from './pool'
import { count, json, sql } from './sql'
import { insert, select, selectAll } from './table'
import { voiceCalls } from './tables'
import type { VoiceCall } from './types'

export type VoiceCallSummary = Pick<VoiceCall, 'id' | 'callerPhone' | 'startedAt' | 'endedAt'>

export type VoiceCallDetail = Omit<VoiceCall, 'transcript'> & { transcript: Transcript }

export async function recordVoiceCall(call: FinishedCall): Promise<{ created: boolean }> {
  const inserted = await db.affected(
    sql`${insert(voiceCalls, { ...call, transcript: json(call.transcript) })} ON CONFLICT (session_id) DO NOTHING`
  )
  return { created: inserted === 1 }
}

export async function listVoiceCalls({
  skip,
  take,
}: {
  skip: number
  take: number
}): Promise<{ calls: VoiceCallSummary[]; total: number }> {
  const [calls, counted] = await Promise.all([
    db.rows(
      sql`SELECT ${select(voiceCalls, ['id', 'callerPhone', 'startedAt', 'endedAt'])} FROM voice_calls ORDER BY started_at DESC, id DESC LIMIT ${take} OFFSET ${skip}`
    ),
    db.one(sql`SELECT ${count('total')} FROM voice_calls`),
  ])
  return { calls, total: counted?.total ?? 0 }
}

export async function findVoiceCall(id: string): Promise<VoiceCallDetail | null> {
  const call = await db.one(sql`SELECT ${selectAll(voiceCalls)} FROM voice_calls WHERE id = ${id}`)
  return call && { ...call, transcript: transcriptSchema.parse(call.transcript) }
}
