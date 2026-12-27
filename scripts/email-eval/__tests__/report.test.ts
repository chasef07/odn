import { describe, expect, it } from 'vitest'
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
})
