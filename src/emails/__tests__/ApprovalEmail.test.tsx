import { describe, it, expect } from 'vitest'
import { render } from '@react-email/render'
import { ApprovalEmail } from '../ApprovalEmail'

describe('ApprovalEmail', () => {
  it('renders regular work note with greeting, recovery copy, QR guidance, and support links', async () => {
    const html = await render(
      <ApprovalEmail
        patientName="John Doe"
        notePurpose="work"
        absenceReason="Feeling sick"
        medicalRecordNumber="A7B3C9D2"
        verificationUrl="https://onlinedoctornote.com/verify/v_test"
      />
    )

    expect(html).toContain('Your Doctor&#x27;s Note For Work Has Arrived!')
    expect(html).toContain('Hi <strong>John Doe</strong>')
    expect(html).toContain('medically excused absence')
    expect(html).toContain('from work')
    expect(html).toContain('employer')
    expect(html).toContain('scan the QR code on the note')
    expect(html).toContain('you are already starting to feel much better')
    expect(html).toContain('To better health!<br/><strong>The OnlineDoctorNote.com Team</strong>')
    expect(html).toContain('hello@onlinedoctornote.com')
    expect(html).toContain('href="sms:+18886611941"')
    expect(html).not.toContain('onlinedoctornote.com/verify')
    expect(html).not.toContain('A7B3C9D2')
    expect(html).not.toContain('tel:')
  })

  it('renders school note subject and copy', async () => {
    const html = await render(
      <ApprovalEmail patientName="John Doe" notePurpose="school" absenceReason="Feeling sick" />
    )

    expect(html).toContain('Your Doctor&#x27;s Note For School Has Arrived!')
    expect(html).toContain('from school')
    expect(html).toContain('school')
  })

  it('renders combined work and school copy', async () => {
    const html = await render(
      <ApprovalEmail patientName="John Doe" notePurpose="both" absenceReason="Feeling sick" />
    )

    expect(html).toContain('Your Doctor&#x27;s Note For Work and School Has Arrived!')
    expect(html).toContain('from work and school')
    expect(html).toContain('employer or school')
  })

  it('renders generic subject for other note purpose', async () => {
    const html = await render(
      <ApprovalEmail patientName="John Doe" notePurpose="other" absenceReason="Feeling sick" />
    )

    expect(html).toContain('Your Doctor&#x27;s Note Has Arrived!')
  })

  it('renders caregiver subject and supportive copy without recovery text', async () => {
    const html = await render(
      <ApprovalEmail
        patientName="John Doe"
        notePurpose="school"
        absenceReason="Taking care of someone"
      />
    )

    expect(html).toContain('Your Caregiver&#x27;s Note Has Arrived!')
    expect(html).toContain(
      'just how difficult taking care of a family member with health issues can be'
    )
    expect(html).toContain('from school')
    expect(html).not.toContain('starting to feel much better')
  })

  it('renders doctor appointment supportive copy without recovery text', async () => {
    const html = await render(
      <ApprovalEmail
        patientName="John Doe"
        notePurpose="work"
        absenceReason="Doctor's appointment"
      />
    )

    expect(html).toContain('Your Doctor&#x27;s Note For Work Has Arrived!')
    expect(html).toContain('helpful to attend your appointment')
    expect(html).not.toContain('starting to feel much better')
  })

  it.each([
    [
      'ER',
      'he strongly encourages you to seek an in-person evaluation as soon as possible today. Please visit a local urgent care facility or the nearest emergency room.',
    ],
    [
      'WARNING',
      'we will be unable to extend your current note or issue a new one for at least 60 days. We appreciate your understanding.',
    ],
  ] as const)('replaces the standard message with the %s message', async (emailChoice, words) => {
    const html = await render(
      <ApprovalEmail
        patientName="John Doe"
        notePurpose="work"
        absenceReason="Feeling sick"
        emailChoice={emailChoice}
      />
    )

    expect(html).toContain('Hi <strong>John Doe</strong>')
    expect(html).toContain(words)
    expect(html).toContain('Thank you,<br/><strong>The OnlineDoctorNote Team</strong>')
    expect(html).not.toContain('To better health!')
    expect(html).not.toContain('thanking you for entrusting us')
    expect(html).not.toContain('feel much better')
  })
})
