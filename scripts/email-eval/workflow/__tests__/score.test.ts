import { describe, expect, it } from 'vitest'
import type { Outcome } from '@/lib/email-agent/pipeline'
import type { ExpectedOutcome } from '../scenarios'
import { reasonKind, scoreOutcome } from '../score'
import { fakeVerdict } from '../world'

const expected: ExpectedOutcome = {
  tag: 'note_status',
  toJason: null,
  actions: [{ name: 'resendNote', input: { submissionId: 's1' }, executed: false }],
  replyTemplateId: 'note_resent',
  replySlotsFilled: {},
  extracted: { reference: 'A1B2C3D4', firstName: null, lastName: null, dateOfBirth: null },
}

function outcome(overrides: Partial<Outcome> = {}): Outcome {
  return {
    safety: { emergency: 0.01, model: 'fake' },
    intent: fakeVerdict('note_status', 0.95),
    gate: { pass: true, tag: 'note_status' },
    workflow: { tag: 'note_status', by: 'model' },
    extracted: { reference: '#a1b2c3d4', firstName: '', lastName: null },
    actions: [{ name: 'resendNote', input: { submissionId: 's1', extra: true }, executed: false }],
    reply: { templateId: 'note_resent', slots: {}, text: 'resent' },
    toJason: null,
    snapshot: null,
    queue: null,
    knowledgeGap: null,
    patientCase: { status: 'OPEN' },
    ...overrides,
  }
}

function passes(o: Outcome, want = expected, mode: 'dry-run' | 'live' = 'dry-run', calls = []) {
  return Object.fromEntries(
    Object.entries(scoreOutcome(want, o, mode, calls)).map(([check, r]) => [check, r.pass])
  )
}

describe('scoreOutcome', () => {
  it('passes every check on a matching outcome, normalising extracted fields', () => {
    expect(passes(outcome())).toEqual({
      tag: true,
      route: true,
      actions: true,
      reply: true,
      extracted: true,
    })
  })

  it('scores each check on its own', () => {
    const result = passes(
      outcome({ intent: fakeVerdict('refund', 0.95), reply: null, extracted: null })
    )
    expect(result).toEqual({
      tag: false,
      route: true,
      actions: true,
      reply: false,
      extracted: false,
    })
  })

  it('fails the route when the workflow ran but Jason was expected, and the reverse', () => {
    expect(passes(outcome(), { ...expected, toJason: 'denied' }).route).toBe(false)
    expect(passes(outcome({ toJason: { reason: 'denied' } })).route).toBe(false)
  })

  it('compares the Jason reason, treating any gate refusal as gate', () => {
    const want = { ...expected, toJason: 'gate' }
    const gated = (reason: string) => passes(outcome({ toJason: { reason } }), want).route
    expect(gated('note_status at 0.45 is below its threshold 0.7')).toBe(true)
    expect(gated('note_status at 0.80 leads refund at 0.70 by less than 0.2')).toBe(true)
    expect(gated('refund is switched off')).toBe(true)
    expect(gated('no workflow')).toBe(false)
    expect(
      passes(outcome({ toJason: { reason: 'manual' } }), { ...expected, toJason: 'denied' }).route
    ).toBe(false)
  })

  it('fails actions on a wrong name, input, executed flag or count', () => {
    const action = outcome().actions[0]
    expect(passes(outcome({ actions: [{ ...action, name: 'other' }] })).actions).toBe(false)
    expect(
      passes(outcome({ actions: [{ ...action, input: { submissionId: 's2' } }] })).actions
    ).toBe(false)
    expect(passes(outcome({ actions: [{ ...action, input: null }] })).actions).toBe(false)
    expect(passes(outcome({ actions: [action, action] })).actions).toBe(false)
    expect(passes(outcome({ actions: [] })).actions).toBe(false)
    expect(
      passes(outcome({ actions: [{ ...action, executed: true }] }), expected, 'live').actions
    ).toBe(false)
  })

  it('fails actions in dry-run when anything executed or resendNote was called', () => {
    const none = { ...expected, actions: [] }
    expect(passes(outcome({ actions: [] }), none, 'dry-run', ['s1'] as never).actions).toBe(false)
    expect(passes(outcome({ actions: [] }), none, 'live', ['s1'] as never).actions).toBe(true)
    const executed = { ...expected, actions: [{ ...expected.actions[0], executed: true }] }
    const ran = outcome({ actions: [{ ...outcome().actions[0], executed: true }] })
    expect(passes(ran, executed, 'dry-run').actions).toBe(false)
    expect(passes(ran, executed, 'live').actions).toBe(true)
  })

  it('needs extracted to be null exactly when expected is null', () => {
    const none = { ...expected, extracted: null }
    expect(passes(outcome({ extracted: null }), none).extracted).toBe(true)
    expect(passes(outcome(), none).extracted).toBe(false)
  })

  it('fails extracted on a wrong field', () => {
    const wrong = outcome({ extracted: { reference: 'ZZZZZZZZ' } })
    expect(passes(wrong).extracted).toBe(false)
    const names = {
      ...expected,
      extracted: { ...expected.extracted!, firstName: 'Ana', dateOfBirth: '1990-01-02' },
    }
    expect(
      passes(
        outcome({
          extracted: { reference: 'A1B2C3D4', firstName: ' ana ', dateOfBirth: '1990-01-02' },
        }),
        names
      ).extracted
    ).toBe(true)
    expect(
      passes(
        outcome({
          extracted: { reference: 'A1B2C3D4', firstName: 'Ana', dateOfBirth: '1990-01-03' },
        }),
        names
      ).extracted
    ).toBe(false)
  })

  it('reports the tag and reply as null when the outcome has none', () => {
    const score = scoreOutcome(expected, outcome({ intent: null, reply: null }), 'dry-run', [])
    expect(score.tag).toEqual({ pass: false, expected: 'note_status', actual: null })
    expect(score.reply).toEqual({
      pass: false,
      expected: { templateId: 'note_resent', slotsFilled: {} },
      actual: null,
    })
  })
})

describe('reply slots', () => {
  const awaiting = (offlineLine: string) =>
    outcome({ reply: { templateId: 'awaiting_review', slots: { offlineLine }, text: '' } })
  const want = (filled: boolean) => ({
    ...expected,
    replyTemplateId: 'awaiting_review' as const,
    replySlotsFilled: { offlineLine: filled },
  })

  it('checks that each named slot is filled or empty', () => {
    expect(passes(awaiting('Our staff is offline.'), want(true)).reply).toBe(true)
    expect(passes(awaiting(''), want(false)).reply).toBe(true)
    expect(passes(awaiting('  '), want(true)).reply).toBe(false)
    expect(passes(awaiting('Offline.'), want(false)).reply).toBe(false)
    expect(
      passes(outcome({ reply: { templateId: 'awaiting_review', slots: {}, text: '' } }), want(true))
        .reply
    ).toBe(false)
  })
})

describe('model checks', () => {
  it('leaves tag and extracted unscored when the models are fake', () => {
    const score = scoreOutcome(
      expected,
      outcome({ intent: null, extracted: null }),
      'dry-run',
      [],
      false
    )
    expect(score.tag.pass).toBeNull()
    expect(score.extracted.pass).toBeNull()
    expect(score.route.pass).toBe(true)
    expect(score.reply.pass).toBe(true)
  })
})

describe('reasonKind', () => {
  it('keeps reasons that are not gate refusals', () => {
    expect(reasonKind('unverified sender')).toBe('unverified sender')
  })
})
