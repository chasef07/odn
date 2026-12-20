import { describe, it, expect } from 'vitest'
import { STATE_LICENSES, getStateLicense } from '../state-licenses'
import { AVAILABLE_STATES } from '../form-constants'

describe('STATE_LICENSES and getStateLicense', () => {
  it('maps exactly AVAILABLE_STATES to non-empty license numbers', () => {
    expect(Object.keys(STATE_LICENSES).sort()).toEqual([...AVAILABLE_STATES].sort())
    for (const state of AVAILABLE_STATES) {
      expect(STATE_LICENSES[state].trim().length).toBeGreaterThan(0)
    }
  })

  it('returns stateName and licenseNumber for valid states', () => {
    expect(getStateLicense('Texas')).toEqual({ stateName: 'Texas', licenseNumber: 'V6158' })
    expect(getStateLicense('New Hampshire')).toEqual({
      stateName: 'New Hampshire',
      licenseNumber: '34364',
    })
  })

  it('returns null for unavailable, malformed, or miscased states', () => {
    expect(getStateLicense('Alaska')).toBeNull()
    expect(getStateLicense('texas')).toBeNull()
    expect(getStateLicense(' Texas ')).toBeNull()
    expect(getStateLicense('')).toBeNull()
  })
})
