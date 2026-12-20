import { afterEach, beforeEach } from 'vitest'

export const PROCESS_TIME_ZONES = ['America/Los_Angeles', 'Asia/Tokyo'] as const

export function useProcessTimeZone(zone: string) {
  let original: string | undefined
  beforeEach(() => {
    original = process.env.TZ
    process.env.TZ = zone
  })
  afterEach(() => {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  })
}
