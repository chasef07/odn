import { describe, expect, it } from 'vitest'
import { parseCases, toJsonl } from '../cases'
import { evalCase } from './fake-classifier'

describe('parseCases', () => {
  it('round-trips through toJsonl and skips blank lines', () => {
    const cases = [
      evalCase('e1', 'refund', false, { lastSystemEmail: 'denial' }),
      evalCase('e2', 'other', true),
    ]
    expect(parseCases(`${toJsonl(cases)}\n\n`)).toEqual(cases)
  })

  it('names the line of invalid JSON', () => {
    expect(() => parseCases(`${toJsonl([evalCase('e1', 'other')])}{oops`)).toThrow(
      'line 2: not valid JSON'
    )
  })

  it('refuses an unknown tag, an unknown system email and extra fields', () => {
    const base = { id: 'e1', text: 'x', lastSystemEmail: null, tag: 'other', emergency: false }
    expect(() => parseCases(JSON.stringify({ ...base, tag: 'nope' }))).toThrow('line 1:')
    expect(() => parseCases(JSON.stringify({ ...base, lastSystemEmail: 'receipt' }))).toThrow(
      'line 1:'
    )
    expect(() => parseCases(JSON.stringify({ ...base, extra: 1 }))).toThrow('line 1:')
  })

  it('refuses duplicate ids and an empty file', () => {
    const line = JSON.stringify(evalCase('e1', 'other'))
    expect(() => parseCases(`${line}\n${line}`)).toThrow('line 2: duplicate id e1')
    expect(() => parseCases('\n')).toThrow('no cases')
  })
})
