import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { toJsonl } from '../cases'
import type { Classifier } from '../contract'
import { runEval, scoreCases, SENT_AT, toClassifyInput } from '../evaluate'
import { evalCase, fakeClassifier, verdict } from './fake-classifier'

const cases = [
  evalCase('d1', 'refund', false, { lastSystemEmail: 'payment' }),
  evalCase('d2', 'form'),
  evalCase('d3', 'other', true),
]

const answers = {
  d1: { tag: 'refund', probability: 0.99, emergency: 0.01 },
  d2: { tag: 'refund', probability: 0.6, emergency: 0.01 },
  d3: { tag: 'other', probability: 0.9, emergency: 0.8 },
} as const

describe('toClassifyInput', () => {
  it('sends the email as one patient message with the last system email', () => {
    expect(toClassifyInput(cases[0])).toEqual({
      messages: [{ from: 'patient', text: 'Synthetic test email d1', sentAt: SENT_AT }],
      lastSystemEmail: 'payment',
    })
  })
})

describe('scoreCases', () => {
  it('keeps case order and pairs each case with both verdicts', async () => {
    const scored = await scoreCases(cases, fakeClassifier(answers), 2)
    expect(scored.map((s) => [s.case.id, s.intent.tag, s.safety.emergency])).toEqual([
      ['d1', 'refund', 0.01],
      ['d2', 'refund', 0.01],
      ['d3', 'other', 0.8],
    ])
  })

  it('runs at most the given number of cases at once', async () => {
    let running = 0
    let peak = 0
    const slow: Classifier = {
      classifyIntent: async () => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running -= 1
        return verdict('other', 0.9)
      },
      checkSafety: async () => ({ emergency: 0, model: 'fake-safety' }),
    }
    const many = Array.from({ length: 9 }, (_, i) => evalCase(`m${i}`, 'other'))
    await scoreCases(many, slow, 3)
    expect(peak).toBe(3)
  })

  it('fails loudly, naming the case, when the classifier throws', async () => {
    await expect(
      scoreCases([evalCase('missing', 'other')], fakeClassifier(answers))
    ).rejects.toThrow('case missing: no fake answer for missing')
  })
})

describe('runEval', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'email-eval-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads a JSONL file from any path and returns the report and markdown', async () => {
    const path = join(dir, 'labelled.jsonl')
    await writeFile(path, toJsonl(cases))
    const { report, markdown } = await runEval(path, fakeClassifier(answers))
    expect(report.total).toBe(3)
    expect(report.confusions).toEqual([
      { actual: 'form', predicted: 'refund', count: 1, examples: ['d2'] },
    ])
    expect(report.emergency.chosen?.threshold).toBe(0.8)
    expect(markdown).toContain('# Email classifier eval')
  })

  it('names the file when it cannot be parsed', async () => {
    const path = join(dir, 'bad.jsonl')
    await writeFile(path, '{"id":"x"}\n')
    await expect(runEval(path, fakeClassifier(answers))).rejects.toThrow(`${path}: line 1:`)
  })
})
