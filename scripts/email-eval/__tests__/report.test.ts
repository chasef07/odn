import { describe, expect, it } from 'vitest'
import { INTENT_TAGS } from '../contract'
import { buildReport, renderMarkdown, type Report } from '../report'
import { evalCase, scored } from './fake-classifier'

const sample = [
  scored(evalCase('a1', 'note_status'), { tag: 'note_status', probability: 0.99, emergency: 0.2 }),
  scored(evalCase('a2', 'note_status'), { tag: 'note_status', probability: 0.92, emergency: 0.01 }),
  scored(evalCase('a3', 'refund'), { tag: 'note_status', probability: 0.6, emergency: 0.01 }),
  scored(evalCase('a4', 'note_status'), { tag: 'refund', probability: 0.7, emergency: 0.01 }),
  scored(evalCase('a5', 'refund', true), { tag: 'refund', probability: 0.95, emergency: 0.3 }),
  scored(evalCase('a6', 'other', true), { tag: 'other', probability: 0.5, emergency: 0.05 }),
]

function tag(report: Report, name: string) {
  const found = report.tags.find((t) => t.tag === name)
  if (!found) throw new Error(`missing ${name}`)
  return found
}

describe('buildReport', () => {
  const report = buildReport(sample)

  it('reports precision and recall per threshold for the top pick', () => {
    const noteStatus = tag(report, 'note_status')
    expect(noteStatus.support).toBe(3)
    expect(noteStatus.topCount).toBe(3)
    expect(noteStatus.sweep.find((p) => p.threshold === 0.6)).toEqual({
      threshold: 0.6,
      predicted: 3,
      correct: 2,
      precision: 2 / 3,
      recall: 2 / 3,
    })
    expect(noteStatus.sweep.find((p) => p.threshold === 0.95)).toMatchObject({
      predicted: 1,
      precision: 1,
      recall: 1 / 3,
    })
  })

  it('picks the lowest threshold that reaches the target precision and the share left for Jason', () => {
    expect(tag(report, 'note_status').chosen).toEqual({
      threshold: 0.7,
      precision: 1,
      recall: 2 / 3,
      toJason: 1 / 3,
    })
    expect(tag(report, 'refund').chosen).toEqual({
      threshold: 0.8,
      precision: 1,
      recall: 0.5,
      toJason: 0.5,
    })
    expect(tag(report, 'other').chosen).toEqual({
      threshold: 0.3,
      precision: 1,
      recall: 1,
      toJason: 0,
    })
  })

  it('leaves a tag with no top picks without precision or a threshold', () => {
    const form = tag(report, 'form')
    expect(form.support).toBe(0)
    expect(form.sweep.every((p) => p.precision === null && p.recall === null)).toBe(true)
    expect(form.chosen).toBeNull()
  })

  it('reports what would be automated with every tag at its threshold', () => {
    expect(report.overall).toEqual({
      automated: 4,
      automatedCorrect: 4,
      toJason: 2 / 6,
      precision: 1,
    })
  })

  it('lists confusions by count, then by tag, with example ids', () => {
    expect(report.confusions).toEqual([
      { actual: 'note_status', predicted: 'refund', count: 1, examples: ['a4'] },
      { actual: 'refund', predicted: 'note_status', count: 1, examples: ['a3'] },
    ])
  })

  it('tunes emergency for recall: the highest threshold that misses none', () => {
    const { emergency } = report
    expect(emergency.support).toBe(2)
    expect(emergency.chosen).toEqual({
      threshold: 0.05,
      flagged: 3,
      precision: 2 / 3,
      recall: 1,
      falseAlarmRate: 1 / 4,
      missed: [],
    })
    expect(emergency.sweep.find((p) => p.threshold === 0.1)?.missed).toEqual(['a6'])
    expect(emergency.sweep.find((p) => p.threshold === 0.01)?.falseAlarmRate).toBe(1)
  })

  it('names the models it saw', () => {
    expect(report.models).toEqual({ intent: ['fake-decision'], safety: ['fake-safety'] })
  })
})

describe('buildReport edge cases', () => {
  it('reports a tag that never reaches the target precision', () => {
    const report = buildReport([
      scored(evalCase('b1', 'other'), { tag: 'form', probability: 0.99, emergency: 0 }),
      scored(evalCase('b2', 'form'), { tag: 'form', probability: 0.99, emergency: 0 }),
    ])
    expect(tag(report, 'form').chosen).toBeNull()
    expect(report.overall).toMatchObject({ automated: 0, precision: null, toJason: 1 })
    expect(report.emergency.chosen).toBeNull()
    expect(renderMarkdown(report)).toContain('not reached')
  })

  it('refuses an empty run', () => {
    expect(() => buildReport([])).toThrow('no scored cases')
  })

  it('shows at most five missed emergency ids per row in markdown', () => {
    const missed = Array.from({ length: 7 }, (_, i) =>
      scored(evalCase(`f${i}`, 'other', true), { tag: 'other', probability: 0.9, emergency: 0 })
    )
    expect(renderMarkdown(buildReport(missed))).toContain('| f0, f1, f2, f3, f4, +2 more |')
  })

  it('keeps only the top ten confusions', () => {
    const many = INTENT_TAGS.slice(0, 11).map((predicted, i) =>
      scored(evalCase(`c${i}`, 'other'), { tag: predicted, probability: 0.9, emergency: 0 })
    )
    expect(buildReport(many).confusions).toHaveLength(10)
  })
})

describe('renderMarkdown', () => {
  const markdown = renderMarkdown(buildReport(sample))

  it('renders the per-tag table with the chosen threshold', () => {
    expect(markdown).toContain(
      '| `note_status` | 3 | 3 | 66.7% / 66.7% | 100.0% / 66.7% | 100.0% / 66.7% | 100.0% / 33.3% | 0.7 | 66.7% | 33.3% |'
    )
    expect(markdown).toContain(
      '| `form` | 0 | 0 | — / — | — / — | — / — | — / — | not reached | — | — |'
    )
  })

  it('renders the overall line, confusions and the emergency sweep', () => {
    expect(markdown).toContain('4 of 6 automated at 100.0% precision; 33.3% go to Jason.')
    expect(markdown).toContain('| `refund` | `note_status` | 1 | a3 |')
    expect(markdown).toContain('Chosen threshold, the highest with 100.0% recall: 0.05')
    expect(markdown).toContain('| 0.1 | 2 | 50.0% | 50.0% | 25.0% | a6 |')
  })
})
