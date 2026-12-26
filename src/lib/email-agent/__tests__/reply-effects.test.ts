import { describe, expect, it } from 'vitest'
import { ASKS_PATIENT } from '../pipeline'
import { REPLY_EFFECT, repliesThat, stepAfterReply, TEMPLATE_IDS } from '../reply-effects'

describe('reply effects', () => {
  it('classifies every template once', () => {
    expect(Object.keys(REPLY_EFFECT).sort()).toEqual([...TEMPLATE_IDS].sort())
  })

  it('moves the case as the reply says: resolving closes, asking waits on the patient, queueing waits on Jason', () => {
    expect(stepAfterReply('note_resent')).toBe('close')
    expect(stepAfterReply('kb_answer')).toBe('close')
    expect(stepAfterReply('cannot_excuse')).toBe('close')
    expect(stepAfterReply('awaiting_review')).toBe('close')
    expect(stepAfterReply('clarify')).toBe('awaitPatient')
    expect(stepAfterReply('ask_reference')).toBe('awaitPatient')
    expect(stepAfterReply('maybe_repeat')).toBe('awaitPatient')
    expect(stepAfterReply('diagnosis_privacy')).toBe('awaitPatient')
    expect(stepAfterReply('queued_dates')).toBe('awaitDoctor')
    expect(stepAfterReply('emergency')).toBe('awaitDoctor')
    expect(stepAfterReply('request_pending')).toBe('awaitDoctor')
  })

  it('is the pipeline’s list of replies that ask the patient', () => {
    expect(ASKS_PATIENT).toEqual(repliesThat('asks'))
    expect(
      repliesThat('queues').every(
        (id) =>
          ['emergency', 'info_received', 'passed_to_team', 'request_pending'].includes(id) ||
          id.startsWith('queued_')
      )
    ).toBe(true)
  })
})
