import { describe, expect, it } from 'vitest'
import { INTENT_TAGS } from '@/lib/email-agent/classify'
import { PRODUCTION_GATE } from '../production-gate'
import { PLAYGROUND_GATE, WORKFLOW_TAGS } from '../scenarios/turn'

describe('production gate', () => {
  it('switches on every workflow tag and nothing else', () => {
    expect([...PRODUCTION_GATE.enabled].sort()).toEqual([...WORKFLOW_TAGS].sort())
  })

  it('sends DOB and purpose changes to owner review instead of reissuing them', () => {
    expect(PRODUCTION_GATE.review).toEqual(['change_dob', 'change_purpose'])
  })

  it('keeps the thresholds, margin and date family the email agent ran with', () => {
    for (const tag of INTENT_TAGS) {
      expect(PRODUCTION_GATE.thresholds[tag]).toBe(PLAYGROUND_GATE.thresholds[tag])
    }
    expect(PRODUCTION_GATE.margin).toBe(PLAYGROUND_GATE.margin)
    expect(PRODUCTION_GATE.families).toEqual(PLAYGROUND_GATE.families)
  })

  it('is a separate config from the playground gate', () => {
    expect(PLAYGROUND_GATE.review).toBeUndefined()
  })
})
