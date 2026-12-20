import { describe, expect, it } from 'vitest'
import { CONVERSATIONS } from '../conversations'
import { WORKFLOW_TAGS } from '../turn'

describe('playground conversations', () => {
  it('has at least two scenarios for every tag with a workflow, some multi-turn', () => {
    for (const tag of WORKFLOW_TAGS) {
      expect(CONVERSATIONS.filter((c) => c.tag === tag).length, tag).toBeGreaterThanOrEqual(2)
    }
    expect(CONVERSATIONS.some((c) => c.turns.length > 1)).toBe(true)
  })

  it('only scripts tags that have a workflow, with unique ids', () => {
    expect(CONVERSATIONS.filter((c) => !WORKFLOW_TAGS.includes(c.tag))).toEqual([])
    const ids = CONVERSATIONS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('keeps patient text free of SSN- and real phone-shaped numbers', () => {
    for (const turn of CONVERSATIONS.flatMap((c) => c.turns)) {
      const text = `${turn.subject}\n${turn.body}`
      expect(text).not.toMatch(/\b\d{3}-\d{2}-\d{4}\b/)
      expect(text).not.toMatch(/\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/)
    }
  })
})
