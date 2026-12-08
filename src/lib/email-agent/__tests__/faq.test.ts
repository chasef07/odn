import { describe, expect, it } from 'vitest'
import { FAQ_ENTRIES } from '@/lib/faq'
import { faqAnswerText, faqSelectionSchema, type FaqId } from '../faq'

describe('faqSelectionSchema', () => {
  it('accepts up to two known ids', () => {
    expect(faqSelectionSchema.parse({ faqIds: ['insurance', 'delivery_time'] })).toEqual({
      faqIds: ['insurance', 'delivery_time'],
    })
  })

  it('accepts no ids, meaning no entry answers the question', () => {
    expect(faqSelectionSchema.parse({ faqIds: [] })).toEqual({ faqIds: [] })
  })

  it('rejects an id that is not a site FAQ entry', () => {
    expect(faqSelectionSchema.safeParse({ faqIds: ['hours'] }).success).toBe(false)
  })

  it('rejects more than two ids', () => {
    expect(
      faqSelectionSchema.safeParse({ faqIds: ['insurance', 'uses', 'legitimate'] }).success
    ).toBe(false)
  })
})

describe('faqAnswerText', () => {
  it('is the cited answers word for word, in order', () => {
    expect(faqAnswerText(['insurance', 'delivery_time'])).toBe(
      `${FAQ_ENTRIES[5].answer}\n\n${FAQ_ENTRIES[2].answer}`
    )
  })

  it('throws on an unknown id instead of dropping it', () => {
    expect(() => faqAnswerText(['hours' as FaqId])).toThrow('Unknown FAQ id hours')
  })

  it('gives every site FAQ entry a unique id', () => {
    const ids = FAQ_ENTRIES.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
