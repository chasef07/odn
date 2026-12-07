import { describe, expect, it } from 'vitest'
import { INTENT_TAGS } from '../contract'
import {
  buildPrompt,
  EMERGENCY,
  STYLES,
  stylesFor,
  TARGET_GUIDES,
  TARGETS,
  toCases,
} from '../prompts'

describe('targets', () => {
  it('covers every intent tag and emergency, each with a guide', () => {
    expect(TARGETS).toEqual([...INTENT_TAGS, EMERGENCY])
    expect(Object.keys(TARGET_GUIDES).sort()).toEqual([...TARGETS].sort())
  })
})

describe('buildPrompt', () => {
  it('asks for one email per style, cycling through the styles', () => {
    expect(stylesFor(12)).toEqual([...STYLES, STYLES[0], STYLES[1]])
    const prompt = buildPrompt('refund', 12)
    expect(prompt).toContain('Write 12 different emails whose intent is "refund"')
    expect(prompt).toContain(`12. ${STYLES[1]}`)
    expect(prompt).toContain('None of them may describe an emergency')
  })

  it('lets emergency emails carry any intent tag', () => {
    expect(buildPrompt(EMERGENCY, 3)).toContain('Set "tag" to the intent tag that best fits')
  })
})

describe('toCases', () => {
  it('numbers the ids, maps "none" to null and labels emergency', () => {
    expect(
      toCases(
        EMERGENCY,
        {
          emails: [
            { text: '  help  ', lastSystemEmail: 'none', tag: 'other' },
            { text: 'still sick', lastSystemEmail: 'approval', tag: 'extension' },
          ],
        },
        2
      )
    ).toEqual([
      { id: 'emergency-001', text: 'help', lastSystemEmail: null, tag: 'other', emergency: true },
      {
        id: 'emergency-002',
        text: 'still sick',
        lastSystemEmail: 'approval',
        tag: 'extension',
        emergency: true,
      },
    ])
  })

  it('refuses a short batch and an intent email tagged as something else', () => {
    const email = { text: 'x', lastSystemEmail: 'none', tag: 'refund' } as const
    expect(() => toCases('refund', { emails: [email] }, 2)).toThrow('asked for 2 emails, got 1')
    expect(() => toCases('form', { emails: [email] }, 1)).toThrow('email 1 came back tagged refund')
    expect(toCases('refund', { emails: [email] }, 1)[0].emergency).toBe(false)
  })
})
