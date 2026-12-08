import { describe, expect, it } from 'vitest'
import { FAQ_ENTRIES } from '@/lib/faq'
import { checkFaqGrounding } from '../faq'

describe('checkFaqGrounding', () => {
  it('accepts an answer whose facts are all in the cited entries', () => {
    const grounding = checkFaqGrounding({
      answer:
        "We don't accept insurance, but our service is $24.95. During business hours (8am-12am EST), most notes arrive within 30 minutes to 2 hours.",
      faqIds: ['insurance', 'delivery_time'],
    })
    expect(grounding).toEqual({
      ok: true,
      entries: [FAQ_ENTRIES[5], FAQ_ENTRIES[2]],
    })
  })

  it('accepts a number written as a word when the cited entry has it', () => {
    expect(
      checkFaqGrounding({
        answer: 'We can cover absences from the past seven days.',
        faqIds: ['past_absences'],
      }).ok
    ).toBe(true)
  })

  it('rejects an answer that cites no entry', () => {
    expect(checkFaqGrounding({ answer: 'Yes.', faqIds: [] })).toEqual({
      ok: false,
      problem: 'no faq cited',
    })
  })

  it('rejects an unknown id', () => {
    expect(checkFaqGrounding({ answer: 'Yes.', faqIds: ['legitimate', 'hours'] })).toEqual({
      ok: false,
      problem: 'unknown faq id hours',
    })
  })

  it.each([
    ['$19.99', 'It costs $19.99.'],
    ['20 dollars', 'It costs 20 dollars.'],
    ['free', 'Verification is free.'],
  ])('rejects a price the cited entries lack: %s', (price, answer) => {
    expect(checkFaqGrounding({ answer, faqIds: ['insurance'] })).toEqual({
      ok: false,
      problem: `price "${price}" is not in the cited faq`,
    })
  })

  it('rejects a price that is only in an entry it did not cite', () => {
    expect(
      checkFaqGrounding({ answer: 'It is $24.95 and legitimate.', faqIds: ['legitimate'] })
    ).toEqual({ ok: false, problem: 'price "$24.95" is not in the cited faq' })
  })

  it.each([
    ['14', 'We can cover the past 14 days.'],
    ['ten', 'We can cover the past ten days.'],
    ['9pm', 'We are open until 9pm.'],
    ['tomorrow', 'Your note will arrive tomorrow.'],
    ['December', 'We can cover days in December.'],
  ])('rejects a date or number the cited entries lack: %s', (date, answer) => {
    expect(checkFaqGrounding({ answer, faqIds: ['past_absences'] })).toEqual({
      ok: false,
      problem: `date "${date}" is not in the cited faq`,
    })
  })

  it.each([
    ['guaranteed', 'Your note is guaranteed to arrive within 2 hours.'],
    ['refund', 'We will refund you if it is late.'],
    ['accepted', 'Your employer will have it accepted.'],
    ['definitely', 'You will definitely get it within 2 hours.'],
  ])('rejects a promise the cited entries lack: %s', (word, answer) => {
    expect(checkFaqGrounding({ answer, faqIds: ['delivery_time'] })).toEqual({
      ok: false,
      problem: `promise "${word}" is not in the cited faq`,
    })
  })

  it('allows a promise the cited entry makes', () => {
    expect(
      checkFaqGrounding({
        answer: "If your note isn't accepted for any reason, we'll issue a full refund.",
        faqIds: ['acceptance'],
      }).ok
    ).toBe(true)
  })

  it('gives every site FAQ entry a unique id', () => {
    const ids = FAQ_ENTRIES.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
