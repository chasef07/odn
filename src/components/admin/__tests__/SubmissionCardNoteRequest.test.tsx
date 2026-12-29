import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Submission } from '@/db/types'
import { SubmissionCard } from '../SubmissionCard'

vi.mock('@/components/admin/PatientHistoryPopup', () => ({ PatientHistoryPopup: () => null }))
vi.mock('@/components/admin/RemoveGuardianModeControl', () => ({
  RemoveGuardianModeControl: () => null,
}))

const submission = {
  id: 'sub-1',
  status: 'PENDING_REVIEW',
  recipient: 'myself',
  state: 'Virginia',
  patientFirstName: 'Jane',
  patientLastName: 'Doe',
  patientDateOfBirth: new Date('1990-11-01T00:00:00.000Z'),
  guardianFirstName: null,
  guardianLastName: null,
  guardianDateOfBirth: null,
  email: 'jane@example.com',
  phone: '(555) 123-4567',
  notePurpose: 'work',
  otherNotePurpose: null,
  firstDayOff: new Date('2026-11-01T00:00:00.000Z'),
  lastDayOff: new Date('2026-11-01T00:00:00.000Z'),
  absenceReason: "Doctor's appointment",
  otherAbsenceReason: null,
  appointmentType: 'Eye exam',
  symptoms: [],
  otherSymptomText: null,
  additionalInformation: null,
  createdAt: new Date('2026-11-01T12:00:00.000Z'),
} as unknown as Submission

describe('SubmissionCard appointment type', () => {
  it("shows the kind of appointment on a Doctor's appointment chart", () => {
    render(<SubmissionCard submission={submission} currentIndex={0} totalCount={1} />)

    expect(screen.getByText('Appointment type:')).toBeInTheDocument()
    expect(screen.getByText('Eye exam')).toBeInTheDocument()
  })

  it('hides an appointment type left on a chart with another reason', () => {
    render(
      <SubmissionCard
        submission={{ ...submission, absenceReason: 'Feeling sick' }}
        currentIndex={0}
        totalCount={1}
      />
    )

    expect(screen.queryByText('Appointment type:')).not.toBeInTheDocument()
    expect(screen.queryByText('Eye exam')).not.toBeInTheDocument()
  })
})

describe('SubmissionCard injured body part', () => {
  const injury = {
    ...submission,
    absenceReason: 'Accident or injury',
    appointmentType: null,
    injuryBodyPart: 'Left ankle',
    symptoms: ['Fall'],
  }

  it('shows the injured body part on an Accident or injury chart', () => {
    render(<SubmissionCard submission={injury} currentIndex={0} totalCount={1} />)

    expect(screen.getByText('Injured body part:')).toBeInTheDocument()
    expect(screen.getByText('Left ankle')).toBeInTheDocument()
  })

  it('hides an injured body part left on a chart with another reason', () => {
    render(
      <SubmissionCard
        submission={{ ...injury, absenceReason: 'Feeling sick' }}
        currentIndex={0}
        totalCount={1}
      />
    )

    expect(screen.queryByText('Injured body part:')).not.toBeInTheDocument()
    expect(screen.queryByText('Left ankle')).not.toBeInTheDocument()
  })
})

describe('SubmissionCard care recipient medical issue', () => {
  const caregiving = {
    ...submission,
    absenceReason: 'Taking care of someone',
    appointmentType: null,
    caregiverMedicalIssue: 'Flu',
    symptoms: ['Parent'],
  }

  it('shows the medical issue on a Taking care of someone chart', () => {
    render(<SubmissionCard submission={caregiving} currentIndex={0} totalCount={1} />)

    expect(noteRequestLine("Care recipient's medical issue:")).toBe(
      "Care recipient's medical issue: Flu"
    )
  })

  it('hides a medical issue left on a chart with another reason', () => {
    render(
      <SubmissionCard
        submission={{ ...caregiving, absenceReason: 'Feeling sick' }}
        currentIndex={0}
        totalCount={1}
      />
    )

    expect(screen.queryByText("Care recipient's medical issue:")).not.toBeInTheDocument()
    expect(screen.queryByText('Flu')).not.toBeInTheDocument()
  })
})

describe('SubmissionCard travel insurance claim', () => {
  it.each([
    ['no', 'Insurance claim: No'],
    ['yes', 'Insurance claim: Yes'],
  ])('shows the insurance-claim answer %s on a travel chart', (travelInsuranceClaim, line) => {
    render(
      <SubmissionCard
        submission={{ ...submission, notePurpose: 'travel', travelInsuranceClaim }}
        currentIndex={0}
        totalCount={1}
      />
    )

    expect(noteRequestLine('Insurance claim:')).toBe(line)
  })

  it('hides an insurance-claim answer left on a chart with another purpose', () => {
    render(
      <SubmissionCard
        submission={{ ...submission, notePurpose: 'work', travelInsuranceClaim: 'no' }}
        currentIndex={0}
        totalCount={1}
      />
    )

    expect(screen.queryByText('Insurance claim:')).not.toBeInTheDocument()
  })
})

function noteRequestLine(label: string): string | null {
  return screen.getByText(label).parentElement?.textContent ?? null
}

describe('SubmissionCard Other answers', () => {
  it('shows the text the patient wrote for an Other symptom', () => {
    render(
      <SubmissionCard
        submission={{
          ...submission,
          absenceReason: 'Accident or injury',
          symptoms: ['Fall', 'Other'],
          otherSymptomText: 'Twisted ankle on stairs',
        }}
        currentIndex={0}
        totalCount={1}
      />
    )

    expect(noteRequestLine('Symptoms:')).toBe('Symptoms: Fall, Other: Twisted ankle on stairs')
  })

  it('shows the text the patient wrote for an Other purpose and reason', () => {
    render(
      <SubmissionCard
        submission={{
          ...submission,
          notePurpose: 'other',
          otherNotePurpose: 'Volunteering',
          absenceReason: 'Other',
          otherAbsenceReason: 'Dental procedure',
        }}
        currentIndex={0}
        totalCount={1}
      />
    )

    expect(noteRequestLine('Purpose:')).toBe('Purpose: Other: Volunteering')
    expect(noteRequestLine('Reason:')).toBe('Reason: Other: Dental procedure')
  })
})

describe('SubmissionCard Amazon form tag', () => {
  it('shows only when the patient asked for the form', () => {
    const card = (order: Submission) => (
      <SubmissionCard submission={order} currentIndex={0} totalCount={1} />
    )
    const { rerender } = render(card({ ...submission, amazonFormRequested: true }))
    expect(screen.getByText('Amazon form')).toBeInTheDocument()

    rerender(card({ ...submission, amazonFormRequested: false }))
    expect(screen.queryByText('Amazon form')).not.toBeInTheDocument()
  })
})
