import { beforeEach, describe, expect, it, vi } from 'vitest'
import { recordingMailer } from '../recording-mailer'

const resend = vi.hoisted(() => ({ constructed: vi.fn(), send: vi.fn() }))

vi.mock('resend', () => ({
  Resend: class {
    constructor() {
      resend.constructed()
    }
    emails = { send: resend.send }
  },
}))

const EMAIL = {
  to: 'pat.example@example.com',
  patientName: 'Pat Example',
  notePurpose: 'work',
  absenceReason: 'illness',
  medicalRecordNumber: 'TESTMRN1',
  verificationUrl: 'https://verify.test/v_test',
  pdfBuffer: Buffer.from('%PDF'),
  pdfFilename: 'doctors-note-test.pdf',
}

describe('recordingMailer', () => {
  beforeEach(() => vi.clearAllMocks())

  it('records the email with its subject, body and attachment name and never calls Resend', async () => {
    const mailer = recordingMailer()
    await mailer.sendPatientEmail(EMAIL)

    expect(resend.constructed).not.toHaveBeenCalled()
    expect(resend.send).not.toHaveBeenCalled()
    expect(mailer.sent).toEqual([
      {
        to: 'pat.example@example.com',
        subject: "Your Doctor's Note is Approved!",
        body: expect.stringContaining('Hi Pat Example'),
        attachmentName: 'doctors-note-test.pdf',
        sentAt: expect.any(Date),
      },
    ])
  })
})
