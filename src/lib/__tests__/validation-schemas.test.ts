import { describe, it, expect } from 'vitest'
import {
  recipientSchema,
  patientSchema,
  guardianSchema,
  contactSchema,
  stateSchema,
  notePurposeSchema,
  absenceDatesSchema,
  absenceReasonSchema,
  symptomsSchema,
  additionalInfoSchema,
  termsSchema,
  INSURANCE_CLAIM_NOTE_PURPOSE_ERROR,
  LEGAL_NOTE_PURPOSE_ERROR,
} from '../validation-schemas'

describe('Validation Schemas', () => {
  describe('recipientSchema', () => {
    it('accepts myself and someone_else and rejects missing or invalid values', () => {
      expect(recipientSchema.safeParse({ recipient: 'myself' }).success).toBe(true)
      expect(recipientSchema.safeParse({ recipient: 'someone_else' }).success).toBe(true)
      expect(recipientSchema.safeParse({}).success).toBe(false)
      expect(recipientSchema.safeParse({ recipient: 'invalid' }).success).toBe(false)
      const nullResult = recipientSchema.safeParse({ recipient: null })
      expect(nullResult.success).toBe(false)
      if (!nullResult.success) {
        expect(nullResult.error.issues[0].message).toBe('Please choose who this note is for')
      }
    })
  })

  describe('patientSchema', () => {
    const validData = {
      patientFirstName: 'John',
      patientLastName: 'Doe',
      patientDateOfBirth: '1990-01-15',
    }

    it('accepts trimmed, hyphenated, apostrophe, accented, and non-Latin names', () => {
      const trimmed = patientSchema.safeParse({
        ...validData,
        patientFirstName: '  John  ',
        patientLastName: '  Doe  ',
      })
      expect(trimmed.success).toBe(true)
      if (trimmed.success) {
        expect(trimmed.data.patientFirstName).toBe('John')
        expect(trimmed.data.patientLastName).toBe('Doe')
      }

      for (const name of [
        'Mary-Jane',
        "O'Brien",
        'Mary Ann',
        'José',
        'Muñoz',
        'Nguyễn',
        '李',
        'Smith Jr.',
      ]) {
        expect(patientSchema.safeParse({ ...validData, patientFirstName: name }).success).toBe(true)
      }
    })

    it('rejects empty, over-long, numeric, or symbolic names', () => {
      expect(patientSchema.safeParse({ ...validData, patientFirstName: '' }).success).toBe(false)
      expect(patientSchema.safeParse({ ...validData, patientFirstName: '   ' }).success).toBe(false)
      expect(patientSchema.safeParse({ ...validData, patientLastName: '' }).success).toBe(false)
      expect(
        patientSchema.safeParse({ ...validData, patientFirstName: 'a'.repeat(51) }).success
      ).toBe(false)
      expect(
        patientSchema.safeParse({ ...validData, patientLastName: 'a'.repeat(51) }).success
      ).toBe(false)
      expect(patientSchema.safeParse({ ...validData, patientFirstName: 'John123' }).success).toBe(
        false
      )
      expect(patientSchema.safeParse({ ...validData, patientFirstName: 'John@Doe' }).success).toBe(
        false
      )
    })

    it('rejects an under-18 patient only when the note is for myself', () => {
      const minor = new Date()
      minor.setUTCFullYear(minor.getUTCFullYear() - 10)
      const patientDateOfBirth = minor.toISOString().split('T')[0]
      const asMyself = patientSchema.safeParse({
        ...validData,
        recipient: 'myself',
        patientDateOfBirth,
      })
      expect(asMyself.success).toBe(false)
      if (!asMyself.success) {
        expect(asMyself.error.issues[0].message).toBe(
          'You must be 18 or older to request a note for yourself'
        )
      }
      expect(
        patientSchema.safeParse({ ...validData, recipient: 'someone_else', patientDateOfBirth })
          .success
      ).toBe(true)
    })

    it('validates date of birth bounds', () => {
      const futureDate = new Date()
      futureDate.setFullYear(futureDate.getFullYear() + 1)
      const today = new Date().toISOString().split('T')[0]

      expect(patientSchema.safeParse({ ...validData, patientDateOfBirth: '' }).success).toBe(false)
      expect(
        patientSchema.safeParse({ ...validData, patientDateOfBirth: '1899-12-31' }).success
      ).toBe(false)
      expect(
        patientSchema.safeParse({
          ...validData,
          patientDateOfBirth: futureDate.toISOString().split('T')[0],
        }).success
      ).toBe(false)
      expect(
        patientSchema.safeParse({ ...validData, patientDateOfBirth: '1900-01-01' }).success
      ).toBe(true)
      expect(patientSchema.safeParse({ ...validData, patientDateOfBirth: today }).success).toBe(
        true
      )
    })
  })

  describe('guardianSchema', () => {
    it('validates and trims guardian fields', () => {
      const result = guardianSchema.safeParse({
        guardianFirstName: '  Mary-Ann  ',
        guardianLastName: '  Doe  ',
        guardianDateOfBirth: '1980-05-20',
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.guardianFirstName).toBe('Mary-Ann')
        expect(result.data.guardianLastName).toBe('Doe')
      }
      expect(
        guardianSchema.safeParse({
          guardianFirstName: '',
          guardianLastName: 'Doe',
          guardianDateOfBirth: '1980-05-20',
        }).success
      ).toBe(false)
    })
  })

  describe('contactSchema', () => {
    const validData = {
      email: 'test@example.com',
      phone: '5551234567',
    }

    it('normalizes valid emails across TLDs, subdomains, plus tags, and real short TLDs', () => {
      const normalized = contactSchema.safeParse({
        ...validData,
        email: '  TEST+tag@Mail.Example.COM  ',
      })
      expect(normalized.success).toBe(true)
      if (normalized.success) {
        expect(normalized.data.email).toBe('test+tag@mail.example.com')
      }

      for (const email of [
        'hello@test.om',
        'contact@ymail.com',
        'info@company.co.uk',
        'dev@startup.io',
        'x@site.museum',
      ]) {
        expect(contactSchema.safeParse({ ...validData, email }).success).toBe(true)
      }
    })

    it('rejects malformed emails and suggests corrections for common TLD and domain typos', () => {
      for (const email of ['', 'notanemail', 'x@site.c', 'x@site.123', 'x@localhost']) {
        expect(contactSchema.safeParse({ ...validData, email }).success).toBe(false)
      }

      const typos: Array<[string, string]> = [
        ['test@example.con', '".com"'],
        ['user@example.nte', '".net"'],
        ['contact@nonprofit.rog', '".org"'],
        ['test@gnail.com', '"gmail.com"'],
        ['user@icould.com', '"icloud.com"'],
        ['hello@yhoo.com', '"yahoo.com"'],
      ]
      for (const [email, suggestion] of typos) {
        const result = contactSchema.safeParse({ ...validData, email })
        expect(result.success, email).toBe(false)
        if (!result.success) {
          expect(result.error.issues[0].message).toContain(suggestion)
        }
      }
    })

    it('normalizes valid US phone formats and rejects invalid lengths or letters', () => {
      for (const phone of [
        '5551234567',
        '(555) 123-4567',
        '+1 555 123 4567',
        '15551234567',
        '555.123.4567',
      ]) {
        const result = contactSchema.safeParse({ ...validData, phone })
        expect(result.success, phone).toBe(true)
        if (result.success) {
          expect(result.data.phone).toBe('(555) 123-4567')
        }
      }

      for (const phone of ['', '555123456', '55512345678', '555-CALL-NOW']) {
        expect(contactSchema.safeParse({ ...validData, phone }).success, phone).toBe(false)
      }
    })
  })

  describe('stateSchema', () => {
    it('accepts listed states and rejects missing or unlisted states', () => {
      expect(stateSchema.safeParse({ state: 'California' }).success).toBe(true)
      expect(stateSchema.safeParse({}).success).toBe(false)
      expect(stateSchema.safeParse({ state: '' }).success).toBe(false)
      for (const state of ['CA', 'Puerto Rico', 'california']) {
        const result = stateSchema.safeParse({ state })
        expect(result.success).toBe(false)
        if (!result.success) {
          expect(result.error.issues[0].message).toBe('Please select a state from the list')
        }
      }
    })
  })

  describe('notePurposeSchema', () => {
    it('accepts standard purposes and travel without insurance claim', () => {
      for (const notePurpose of ['work', 'school', 'both']) {
        expect(notePurposeSchema.safeParse({ notePurpose }).success).toBe(true)
      }
      expect(
        notePurposeSchema.safeParse({ notePurpose: 'work', travelInsuranceClaim: 'yes' }).success
      ).toBe(true)
      expect(
        notePurposeSchema.safeParse({ notePurpose: 'travel', travelInsuranceClaim: 'no' }).success
      ).toBe(true)
      expect(
        notePurposeSchema.safeParse({ notePurpose: 'other', otherNotePurpose: 'Personal reasons' })
          .success
      ).toBe(true)
    })

    it('rejects legal matters, travel insurance claims, missing travel answers, and invalid other text', () => {
      const legal = notePurposeSchema.safeParse({
        notePurpose: 'legal',
        travelInsuranceClaim: 'maybe',
      })
      expect(legal.success).toBe(false)
      if (!legal.success) {
        expect(legal.error.issues.some((i) => i.message === LEGAL_NOTE_PURPOSE_ERROR)).toBe(true)
      }

      const insurance = notePurposeSchema.safeParse({
        notePurpose: 'travel',
        travelInsuranceClaim: 'yes',
      })
      expect(insurance.success).toBe(false)
      if (!insurance.success) {
        expect(insurance.error.issues[0]).toMatchObject({
          path: ['travelInsuranceClaim'],
          message: INSURANCE_CLAIM_NOTE_PURPOSE_ERROR,
          params: { rule: 'purpose_insurance_claim' },
        })
      }

      for (const travelInsuranceClaim of [undefined, null, 'maybe']) {
        const missingAnswer = notePurposeSchema.safeParse({
          notePurpose: 'travel',
          travelInsuranceClaim,
        })
        expect(missingAnswer.success).toBe(false)
      }

      expect(notePurposeSchema.safeParse({ notePurpose: null }).success).toBe(false)
      expect(notePurposeSchema.safeParse({ notePurpose: 'other' }).success).toBe(false)
      expect(
        notePurposeSchema.safeParse({ notePurpose: 'other', otherNotePurpose: '   ' }).success
      ).toBe(false)
      expect(
        notePurposeSchema.safeParse({ notePurpose: 'other', otherNotePurpose: 'a'.repeat(501) })
          .success
      ).toBe(false)
    })
  })

  describe('absenceDatesSchema', () => {
    const isoDaysFromToday = (days: number) => {
      const date = new Date()
      date.setUTCDate(date.getUTCDate() + days)
      return date.toISOString().split('T')[0]
    }

    it('validates absence date window, format, and required fields', () => {
      expect(
        absenceDatesSchema.safeParse({
          firstDayOff: isoDaysFromToday(-1),
          lastDayOff: isoDaysFromToday(3),
        }).success
      ).toBe(true)

      const tooLong = absenceDatesSchema.safeParse({
        firstDayOff: isoDaysFromToday(0),
        lastDayOff: isoDaysFromToday(10),
      })
      expect(tooLong.success).toBe(false)
      if (!tooLong.success) {
        expect(tooLong.error.issues[0]).toMatchObject({
          path: ['lastDayOff'],
          message: 'Absence period cannot exceed 7 consecutive days',
        })
      }

      const tooOld = absenceDatesSchema.safeParse({
        firstDayOff: isoDaysFromToday(-30),
        lastDayOff: isoDaysFromToday(-30),
      })
      expect(tooOld.success).toBe(false)
      if (!tooOld.success) {
        expect(tooOld.error.issues[0].message).toBe(
          'First day off cannot be more than 7 days in the past'
        )
      }

      expect(
        absenceDatesSchema.safeParse({ firstDayOff: '10/15/2026', lastDayOff: 'soon' }).success
      ).toBe(false)
      expect(
        absenceDatesSchema.safeParse({ firstDayOff: '', lastDayOff: '2025-01-20' }).success
      ).toBe(false)
      expect(
        absenceDatesSchema.safeParse({ firstDayOff: '2025-01-15', lastDayOff: '' }).success
      ).toBe(false)
    })
  })

  describe('absenceReasonSchema', () => {
    it('accepts valid absence reasons and rejects missing or unknown reasons', () => {
      expect(absenceReasonSchema.safeParse({ absenceReason: 'Feeling sick' }).success).toBe(true)
      expect(
        absenceReasonSchema.safeParse({
          absenceReason: 'Other',
          otherAbsenceReason: 'Personal emergency',
        }).success
      ).toBe(true)
      expect(absenceReasonSchema.safeParse({ absenceReason: null }).success).toBe(false)
      expect(absenceReasonSchema.safeParse({ absenceReason: '   ' }).success).toBe(false)
      expect(absenceReasonSchema.safeParse({ absenceReason: 'Illness' }).success).toBe(false)
      expect(
        absenceReasonSchema.safeParse({ absenceReason: 'Other', otherAbsenceReason: '   ' }).success
      ).toBe(false)
      expect(
        absenceReasonSchema.safeParse({
          absenceReason: 'Other',
          otherAbsenceReason: 'a'.repeat(201),
        }).success
      ).toBe(false)
    })

    it.each([
      ["Doctor's appointment", 'appointmentType', 'reason_appointment_text'],
      ['Accident or injury', 'injuryBodyPart', 'reason_injury_text'],
      ['Taking care of someone', 'caregiverMedicalIssue', 'reason_caregiver_text'],
    ] as const)(
      'enforces required detail text and 200-char max for %s',
      (absenceReason, field, rule) => {
        for (const value of [undefined, null, '', '   ']) {
          const missing = absenceReasonSchema.safeParse({ absenceReason, [field]: value })
          expect(missing.success).toBe(false)
          if (!missing.success) {
            expect(missing.error.issues[0]).toMatchObject({ path: [field], params: { rule } })
          }
        }
        expect(
          absenceReasonSchema.safeParse({ absenceReason, [field]: 'a'.repeat(200) }).success
        ).toBe(true)
        expect(
          absenceReasonSchema.safeParse({ absenceReason, [field]: 'a'.repeat(201) }).success
        ).toBe(false)
        expect(
          absenceReasonSchema.safeParse({ absenceReason: 'Feeling sick', [field]: 'leftover' })
            .success
        ).toBe(true)
      }
    )
  })

  describe('symptomsSchema', () => {
    it('requires at least one symptom and detail text when Other is chosen', () => {
      expect(symptomsSchema.safeParse({ symptoms: ['Fever', 'Cough'] }).success).toBe(true)
      expect(
        symptomsSchema.safeParse({ symptoms: ['Fever', 'Other'], otherSymptomText: 'Custom' })
          .success
      ).toBe(true)
      expect(symptomsSchema.safeParse({ symptoms: [] }).success).toBe(false)
      expect(symptomsSchema.safeParse({ otherSymptomText: 'Custom' }).success).toBe(false)
      expect(
        symptomsSchema.safeParse({ symptoms: ['Other'], otherSymptomText: '   ' }).success
      ).toBe(false)
      expect(
        symptomsSchema.safeParse({ symptoms: ['Other'], otherSymptomText: 'a'.repeat(501) }).success
      ).toBe(false)
    })
  })

  describe('additionalInfoSchema', () => {
    it('trims optional additional information and enforces the 1000-character limit', () => {
      expect(additionalInfoSchema.safeParse({}).success).toBe(true)
      expect(
        additionalInfoSchema.safeParse({ additionalInformation: 'a'.repeat(1000) }).success
      ).toBe(true)
      expect(
        additionalInfoSchema.safeParse({ additionalInformation: 'a'.repeat(1001) }).success
      ).toBe(false)
      const trimmed = additionalInfoSchema.safeParse({ additionalInformation: '  Some text  ' })
      expect(trimmed.success).toBe(true)
      if (trimmed.success) {
        expect(trimmed.data.additionalInformation).toBe('Some text')
      }
    })
  })

  describe('termsSchema', () => {
    it('requires certifyAccurate and agreeTerms while defaulting smsOptIn to false', () => {
      const defaults = termsSchema.safeParse({ certifyAccurate: true, agreeTerms: true })
      expect(defaults.success).toBe(true)
      if (defaults.success) {
        expect(defaults.data.smsOptIn).toBe(false)
      }
      expect(termsSchema.safeParse({ certifyAccurate: false, agreeTerms: true }).success).toBe(
        false
      )
      expect(termsSchema.safeParse({ certifyAccurate: true, agreeTerms: false }).success).toBe(
        false
      )
      expect(termsSchema.safeParse({ certifyAccurate: false, agreeTerms: false }).success).toBe(
        false
      )
    })
  })

  describe('customer copy', () => {
    const schemas = [
      recipientSchema,
      patientSchema,
      guardianSchema,
      contactSchema,
      stateSchema,
      notePurposeSchema,
      absenceDatesSchema,
      absenceReasonSchema,
      symptomsSchema,
      additionalInfoSchema,
      termsSchema,
    ]
    const drafts = [
      {},
      { recipient: 7, patientFirstName: 1, patientDateOfBirth: null, guardianFirstName: [] },
      { email: 1, phone: 2, state: 3, notePurpose: 4, otherNotePurpose: 5 },
      { firstDayOff: 1, lastDayOff: 2, absenceReason: 3, otherAbsenceReason: 4 },
      { symptoms: 'Fever', otherSymptomText: 1, additionalInformation: 1 },
      { certifyAccurate: 'yes', agreeTerms: 1, smsOptIn: 'no' },
    ]

    it('never shows a zod default message', () => {
      const messages = schemas.flatMap((schema) =>
        drafts.flatMap((draft) => {
          const result = schema.safeParse(draft)
          return result.success ? [] : result.error.issues.map((issue) => issue.message)
        })
      )
      expect(messages.length).toBeGreaterThan(20)
      expect(messages.filter((message) => /^Invalid|expected/i.test(message))).toEqual([])
    })
  })
})
