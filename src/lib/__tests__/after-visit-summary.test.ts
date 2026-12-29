import { describe, it, expect } from 'vitest'
import { SubmissionStatus, type Submission } from '@/db/types'
import type { PriorChart } from '@/db/submissions'
import {
  buildAfterVisitSummary,
  freeTextAnswers,
  type AfterVisitSummaryInput,
} from '../after-visit-summary'

const submission: Submission = {
  id: 'sub_123',
  stripePaymentIntentId: 'pi_123',
  paymentAmount: 2495,
  offerCode: null,
  offerPriceId: null,
  attributionChannel: null,
  utmSource: null,
  utmMedium: null,
  utmCampaign: null,
  attribution: null,
  status: SubmissionStatus.APPROVED,
  state: 'New York',
  recipient: 'myself',
  patientFirstName: 'Isaiah',
  patientLastName: 'Bandoo',
  patientDateOfBirth: new Date('2000-09-14T00:00:00.000Z'),
  guardianFirstName: null,
  guardianLastName: null,
  guardianDateOfBirth: null,
  email: 'patient@example.test',
  phone: '5555550100',
  smsOptIn: false,
  smsOptInAt: null,
  smsConsentVersion: null,
  smsPhoneE164: null,
  notePurpose: 'work',
  otherNotePurpose: null,
  firstDayOff: new Date('2026-09-29T00:00:00.000Z'),
  lastDayOff: new Date('2026-09-30T00:00:00.000Z'),
  absenceReason: 'Feeling sick',
  otherAbsenceReason: null,
  appointmentType: null,
  injuryBodyPart: null,
  caregiverMedicalIssue: null,
  travelInsuranceClaim: null,
  amazonFormRequested: false,
  amazonFormCondition: null,
  symptoms: ['Sore throat', 'Cough'],
  otherSymptomText: null,
  additionalInformation: 'Saw urgent care yesterday',
  reviewedAt: new Date('2026-09-30T11:50:00.000Z'),
  reviewedByAdminId: 'doctor_1',
  denialReason: null,
  denialNote: null,
  maybeReason: null,
  maybeInternalNote: null,
  maybeApprovedDays: null,
  maybeEmailSentAt: null,
  stripeRefundId: null,
  refundedAt: null,
  approvalEmailSentAt: null,
  denialEmailSentAt: null,
  followUpEmailClaimedAt: null,
  followUpEmailSentAt: null,
  approvalDiagnosis: null,
  approvalWithRestrictions: null,
  createdAt: new Date('2026-09-30T10:00:00.000Z'),
  updatedAt: new Date('2026-09-30T11:50:00.000Z'),
}

const priorChart: PriorChart = {
  id: 'sub_prior',
  status: SubmissionStatus.APPROVED,
  notePurpose: 'work',
  firstDayOff: new Date('2026-09-15T00:00:00.000Z'),
  lastDayOff: new Date('2026-09-17T00:00:00.000Z'),
  createdAt: new Date('2026-09-15T12:00:00.000Z'),
  reviewedAt: new Date('2026-09-15T14:00:00.000Z'),
  otherNotePurpose: null,
  absenceReason: 'Feeling sick',
  otherAbsenceReason: null,
  symptoms: ['Sore throat', 'Headache or migraine'],
  otherSymptomText: null,
}

function input(overrides: Partial<AfterVisitSummaryInput> = {}): AfterVisitSummaryInput {
  return {
    submission,
    history: [],
    rollingLimit: { usedDays: 0, requestedDays: 2, totalDays: 2, exceeded: false },
    physician: { name: 'Jason Buchwald', credentials: 'M.D., FACEP' },
    freeText: {},
    ...overrides,
  }
}

describe('buildAfterVisitSummary', () => {
  it('fills header, clinician license, and approved plan from the chart', () => {
    const summary = buildAfterVisitSummary(
      input({ physician: { name: 'Dr. Jason Buchwald', credentials: 'M.D., FACEP' } })
    )

    expect(summary.signedAt).toBe('09/30/2026 | 7:50 AM ET')
    expect(summary.signer).toBe('Jason Buchwald, M.D., FACEP')
    expect(summary.clinician).toBe('Jason Buchwald, M.D., FACEP | New York License #229551')
    expect(summary.patient).toBe('Isaiah Bandoo | DOB: 09/14/2000')
    expect(summary.identityVerifiedBy).toBe('Patient provided')
    expect(summary.consent).toMatch(/^The patient requested an evaluation/)
    expect(summary.assessment).toContain('the information is sufficient to support')
    expect(summary.plan).toBe('Sick note: issued')
    expect(summary.medicalHistory).toEqual([])
    expect(summary.redFlags).toBe('None')

    expect(() =>
      buildAfterVisitSummary(input({ submission: { ...submission, state: 'Alaska' } }))
    ).toThrow('No license on file for Alaska')
  })

  it('uses parent/guardian wording when filed for someone else', () => {
    const summary = buildAfterVisitSummary(
      input({ submission: { ...submission, recipient: 'someone_else' } })
    )

    expect(summary.identityVerifiedBy).toBe('Parent/guardian provided')
    expect(summary.consent).toMatch(/^The parent\/guardian requested an evaluation/)
    expect(summary.assessment).toMatch(/^Based on the parent\/guardian-submitted history/)
  })

  it('formats purpose labels across work, school, both, travel, and other', () => {
    const cases: Array<[string, string | null, string, string]> = [
      ['work', null, 'Absence from work', 'Excused from work'],
      ['school', null, 'Absence from school', 'Excused from school'],
      ['both', null, 'Absence from work and school', 'Excused from work and school'],
      ['travel', null, 'Absence from travel', 'Excused from travel'],
      ['other', 'volunteering', 'Other: volunteering', 'Excused from volunteering'],
    ]
    for (const [notePurpose, otherNotePurpose, reason, status] of cases) {
      const summary = buildAfterVisitSummary(
        input({
          submission: { ...submission, notePurpose, otherNotePurpose },
          freeText: otherNotePurpose ? { otherNotePurpose } : {},
        })
      )
      expect(summary.reasonForRequest).toBe(reason)
      expect(summary.determination[0]).toBe(`Status: ${status}`)
    }
  })

  it('formats single-day, two-day, and multi-day date ranges', () => {
    const cases: Array<[string, string, string, string]> = [
      [
        '2026-09-29',
        '2026-09-29',
        'Off date: 09/29/2026. Return date: 09/30/2026',
        'Effective date: 09/29/2026',
      ],
      [
        '2026-09-29',
        '2026-09-30',
        'Off dates: 09/29/2026 and 09/30/2026. Return date: 10/01/2026',
        'Effective dates: 09/29/2026 through 09/30/2026',
      ],
      [
        '2026-09-29',
        '2026-10-02',
        'Off dates: 09/29/2026 through 10/02/2026. Return date: 10/03/2026',
        'Effective dates: 09/29/2026 through 10/02/2026',
      ],
    ]
    for (const [first, last, requested, effective] of cases) {
      const summary = buildAfterVisitSummary(
        input({
          submission: {
            ...submission,
            firstDayOff: new Date(`${first}T00:00:00.000Z`),
            lastDayOff: new Date(`${last}T00:00:00.000Z`),
          },
        })
      )
      expect(summary.requestedDates).toBe(requested)
      expect(summary.determination[1]).toBe(effective)
    }
  })

  it('includes reason detail free text only when selected by the doctor and rejects mismatched keys', () => {
    const appointment = {
      ...submission,
      absenceReason: "Doctor's appointment",
      appointmentType: 'Eye exam',
      symptoms: [],
    }
    expect(buildAfterVisitSummary(input({ submission: appointment })).symptoms).toBe(
      "Doctor's appointment"
    )
    expect(
      buildAfterVisitSummary(
        input({ submission: appointment, freeText: { appointmentType: 'Eye exam' } })
      ).symptoms
    ).toBe("Doctor's appointment: Eye exam")
    expect(() =>
      buildAfterVisitSummary(input({ freeText: { appointmentType: 'Eye exam' } }))
    ).toThrow('This chart has no appointment type')

    const injury = {
      ...submission,
      absenceReason: 'Accident or injury',
      injuryBodyPart: 'Left ankle',
      symptoms: ['Fall'],
    }
    expect(
      buildAfterVisitSummary(
        input({ submission: injury, freeText: { injuryBodyPart: 'Left ankle' } })
      ).symptoms
    ).toBe('Accident or injury: Left ankle; symptoms: Fall')
    expect(() =>
      buildAfterVisitSummary(input({ freeText: { injuryBodyPart: 'Left ankle' } }))
    ).toThrow('This chart has no injured body part')

    const caregiving = {
      ...submission,
      absenceReason: 'Taking care of someone',
      caregiverMedicalIssue: 'Flu',
      symptoms: ['Parent'],
    }
    expect(
      buildAfterVisitSummary(
        input({ submission: caregiving, freeText: { caregiverMedicalIssue: 'Flu' } })
      ).symptoms
    ).toBe('Taking care of someone: Flu; symptoms: Parent')
    expect(() =>
      buildAfterVisitSummary(input({ freeText: { caregiverMedicalIssue: 'Flu' } }))
    ).toThrow("This chart has no care recipient's medical issue")
  })

  it('handles edited and omitted Other free-text fields and validates freeText input', () => {
    const withOthers = {
      ...submission,
      notePurpose: 'other',
      otherNotePurpose: 'volunteering',
      absenceReason: 'Other',
      otherAbsenceReason: 'Dental procedure',
      symptoms: ['Other'],
      otherSymptomText: 'jaw swelling',
    }

    const edited = buildAfterVisitSummary(
      input({
        submission: withOthers,
        freeText: {
          otherNotePurpose: 'community volunteering',
          otherAbsenceReason: 'Wisdom tooth removal',
          otherSymptomText: 'jaw pain',
          additionalInformation: '  Seen by a dentist ',
        },
      })
    )
    expect(edited.reasonForRequest).toBe('Other: community volunteering')
    expect(edited.symptoms).toBe('Wisdom tooth removal; symptoms: Other: jaw pain')
    expect(edited.additionalInformation).toBe('Seen by a dentist')

    const omitted = buildAfterVisitSummary(input({ submission: withOthers }))
    expect(omitted.reasonForRequest).toBe('Other')
    expect(omitted.symptoms).toBe('Other; symptoms: Other')
    expect(omitted.additionalInformation).toBeNull()
    expect(JSON.stringify(omitted)).not.toMatch(/volunteering|Dental|jaw/)

    expect(() => buildAfterVisitSummary(input({ freeText: { otherNotePurpose: 'x' } }))).toThrow(
      'This chart has no other note purpose'
    )
    expect(() =>
      buildAfterVisitSummary(input({ freeText: { additionalInformation: '   ' } }))
    ).toThrow('Additional information is empty')
    expect(() =>
      buildAfterVisitSummary(
        input({ freeText: { notes: 'x' } as unknown as AfterVisitSummaryInput['freeText'] })
      )
    ).toThrow('Unknown free-text answer: notes')
    expect(() =>
      buildAfterVisitSummary(
        input({ freeText: undefined as unknown as AfterVisitSummaryInput['freeText'] })
      )
    ).toThrow('The free-text choices are missing')
  })

  it('formats medical history entries and rolling-limit red flags', () => {
    const summary = buildAfterVisitSummary(
      input({
        rollingLimit: { usedDays: 6, requestedDays: 2, totalDays: 8, exceeded: true },
        history: [
          priorChart,
          {
            ...priorChart,
            id: 'sub_denied',
            status: SubmissionStatus.DENIED,
            notePurpose: 'other',
            otherNotePurpose: 'volunteering',
            firstDayOff: new Date('2026-08-03T00:00:00.000Z'),
            lastDayOff: new Date('2026-08-03T00:00:00.000Z'),
            reviewedAt: new Date('2026-08-04T03:30:00.000Z'),
            absenceReason: 'Accident or injury',
            symptoms: null,
          },
          {
            ...priorChart,
            id: 'sub_pending',
            status: SubmissionStatus.PENDING_REVIEW,
            reviewedAt: null,
            createdAt: new Date('2026-07-01T15:00:00.000Z'),
            firstDayOff: new Date('2026-07-01T00:00:00.000Z'),
            lastDayOff: new Date('2026-07-02T00:00:00.000Z'),
            symptoms: [],
          },
        ],
      })
    )

    expect(summary.redFlags).toBe(
      '30-day limit exceeded: 6 days approved in the prior 30 days + 2 requested = 8 days'
    )
    expect(summary.medicalHistory).toEqual([
      'September 15, 2026: [work] doctor note approved by Dr. Jason Buchwald for 3 days (Sep 15-17, 2026), due to Feeling sick (Sore throat, Headache or migraine).',
      'August 3, 2026: [volunteering] doctor note denied by Dr. Jason Buchwald for 1 day (Aug 3, 2026), due to Accident or injury.',
      'July 1, 2026: [work] doctor note request pending review for 2 days (Jul 1-2, 2026), due to Feeling sick.',
    ])
  })

  it('adjusts work-and-school wording for patients under 16 on the signing day', () => {
    const minorBoth = buildAfterVisitSummary(
      input({
        submission: {
          ...submission,
          notePurpose: 'both',
          patientDateOfBirth: new Date('2010-10-01T00:00:00.000Z'),
        },
      })
    )
    expect(minorBoth.reasonForRequest).toBe('Absence from work (parent/guardian) or school')
    expect(minorBoth.planNote).toContain('work (parent/guardian) or school')

    const sixteenBoth = buildAfterVisitSummary(
      input({
        submission: {
          ...submission,
          notePurpose: 'both',
          patientDateOfBirth: new Date('2010-09-30T00:00:00.000Z'),
        },
      })
    )
    expect(sixteenBoth.reasonForRequest).toBe('Absence from work and school')
    expect(sixteenBoth.planNote).toContain('work or school')
  })

  it('formats denied charts without the denial reason and rejects unreviewed statuses', () => {
    const denied = buildAfterVisitSummary(
      input({
        submission: {
          ...submission,
          status: SubmissionStatus.DENIED,
          denialReason: 'Duplicate',
        },
      })
    )
    expect(denied.assessment).toContain('the information is not sufficient to support')
    expect(denied.determination).toEqual(['Status: Denied'])
    expect(denied.plan).toBe('Sick note: denied')
    expect(denied.planNote).toBeNull()
    expect(JSON.stringify(denied)).not.toContain('Duplicate')

    for (const status of [
      SubmissionStatus.PENDING_REVIEW,
      SubmissionStatus.MAYBE,
      SubmissionStatus.MANUAL,
    ]) {
      expect(() =>
        buildAfterVisitSummary(input({ submission: { ...submission, status } }))
      ).toThrow('Only approved or denied charts have an after-visit summary')
    }
    expect(() =>
      buildAfterVisitSummary(input({ submission: { ...submission, reviewedAt: null } }))
    ).toThrow('Only approved or denied charts have an after-visit summary')
  })
})

describe('freeTextAnswers', () => {
  it('lists active trimmed free-text fields and skips leftover or blank values', () => {
    expect(
      freeTextAnswers({
        ...submission,
        notePurpose: 'other',
        otherNotePurpose: ' volunteering ',
        absenceReason: 'Other',
        otherAbsenceReason: 'Dental procedure',
        symptoms: ['Cough', 'Other'],
        otherSymptomText: 'jaw swelling',
        additionalInformation: 'Saw urgent care',
      })
    ).toEqual({
      otherNotePurpose: 'volunteering',
      otherAbsenceReason: 'Dental procedure',
      otherSymptomText: 'jaw swelling',
      additionalInformation: 'Saw urgent care',
    })

    expect(
      freeTextAnswers({
        ...submission,
        notePurpose: 'work',
        otherNotePurpose: 'volunteering',
        absenceReason: 'Feeling sick',
        otherAbsenceReason: 'Dental procedure',
        symptoms: ['Cough'],
        otherSymptomText: 'jaw swelling',
        appointmentType: 'Eye exam',
        injuryBodyPart: 'Left ankle',
        caregiverMedicalIssue: 'Flu',
        additionalInformation: '  ',
      })
    ).toEqual({})

    expect(
      freeTextAnswers({
        ...submission,
        absenceReason: "Doctor's appointment",
        appointmentType: ' Eye exam ',
        symptoms: [],
        additionalInformation: null,
      })
    ).toEqual({ appointmentType: 'Eye exam' })
    expect(
      freeTextAnswers({
        ...submission,
        absenceReason: 'Accident or injury',
        injuryBodyPart: ' Left ankle ',
        symptoms: ['Fall'],
        additionalInformation: null,
      })
    ).toEqual({ injuryBodyPart: 'Left ankle' })
    expect(
      freeTextAnswers({
        ...submission,
        absenceReason: 'Taking care of someone',
        caregiverMedicalIssue: ' Flu ',
        symptoms: ['Parent'],
        additionalInformation: null,
      })
    ).toEqual({ caregiverMedicalIssue: 'Flu' })
  })
})
