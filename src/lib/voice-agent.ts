import { timingSafeEqual } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { env } from '@/lib/env'

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' }

export function respondToVoiceAgent(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

function isAuthorized(authorization: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`)
  const given = Buffer.from(authorization ?? '')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export function refuseUnlessVoiceAgent(request: NextRequest): NextResponse | null {
  const secret = env.VOICE_AGENT_SECRET
  if (!secret) {
    console.error('A voice agent route was called but VOICE_AGENT_SECRET is not set')
    return respondToVoiceAgent({ error: 'Not configured' }, 503)
  }
  if (!isAuthorized(request.headers.get('authorization'), secret)) {
    return respondToVoiceAgent({ error: 'Unauthorized' }, 401)
  }
  return null
}
