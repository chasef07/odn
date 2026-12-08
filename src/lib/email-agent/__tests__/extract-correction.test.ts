import { describe, expect, it } from 'vitest'
import { validateCorrection } from '../extract-correction'

const EMPTY = {
  newDateOfBirth: null,
  newPurpose: null,
  correctedFirstName: null,
  correctedLastName: null,
  guardianFirstName: null,
  guardianLastName: null,
  guardianDateOfBirth: null,
}

describe('validateCorrection', () => {
  it('keeps valid dates and trims names', () => {
    expect(
      validateCorrection({
        ...EMPTY,
        newDateOfBirth: ' 2010-05-15 ',
        newPurpose: 'travel',
        correctedLastName: ' Example ',
        guardianFirstName: 'Sam',
        guardianLastName: 'Example',
        guardianDateOfBirth: '1980-02-02',
      })
    ).toEqual({
      ...EMPTY,
      newDateOfBirth: '2010-05-15',
      newPurpose: 'travel',
      correctedLastName: 'Example',
      guardianFirstName: 'Sam',
      guardianLastName: 'Example',
      guardianDateOfBirth: '1980-02-02',
    })
  })

  it('drops dates that do not parse and blank names', () => {
    expect(
      validateCorrection({
        ...EMPTY,
        newDateOfBirth: '05/15/2010',
        guardianDateOfBirth: '2010-02-30',
        correctedFirstName: '  ',
      })
    ).toEqual(EMPTY)
  })
})
