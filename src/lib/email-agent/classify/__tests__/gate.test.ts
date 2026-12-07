import { describe, expect, it } from 'vitest'
import {
  INTENT_TAGS,
  gate,
  type GateConfig,
  type IntentTag,
  type IntentVerdict,
} from '@/lib/email-agent/classify'

const THRESHOLDS = Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.6])) as Record<
  IntentTag,
  number
>

const CONFIG: GateConfig = {
  thresholds: { ...THRESHOLDS, note_status: 0.75 },
  margin: 0.3,
  enabled: ['note_status', 'general_question'],
}

function verdict(top: number, runnerUp: number): IntentVerdict {
  const rest = (1 - top - runnerUp) / (INTENT_TAGS.length - 2)
  const probabilities = Object.fromEntries(INTENT_TAGS.map((tag) => [tag, rest])) as Record<
    IntentTag,
    number
  >
  probabilities.note_status = top
  probabilities.refund = runnerUp
  return { tag: 'note_status', probabilities, model: 'telnyx/decision-flash' }
}

describe('gate', () => {
  it('passes a clear winner that is switched on', () => {
    expect(gate(verdict(0.8, 0.1), CONFIG)).toEqual({ pass: true, tag: 'note_status' })
  })

  it('passes at exactly the threshold and the margin', () => {
    expect(gate(verdict(0.75, 0.25), { ...CONFIG, margin: 0.5 })).toEqual({
      pass: true,
      tag: 'note_status',
    })
  })

  it("refuses a top tag below that tag's own threshold", () => {
    expect(gate(verdict(0.65, 0.05), CONFIG)).toEqual({
      pass: false,
      reason: 'note_status at 0.65 is below its threshold 0.75',
    })
  })

  it('refuses a top tag that leads the runner-up by less than the margin', () => {
    expect(gate(verdict(0.8, 0.15), { ...CONFIG, margin: 0.7 })).toEqual({
      pass: false,
      reason: 'note_status at 0.80 leads refund at 0.15 by less than 0.7',
    })
  })

  it('refuses a clear winner that is switched off', () => {
    expect(gate(verdict(0.9, 0.05), { ...CONFIG, enabled: ['general_question'] })).toEqual({
      pass: false,
      reason: 'note_status is switched off',
    })
  })
})
