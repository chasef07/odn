import { afterEach, describe, expect, it, vi } from 'vitest'
import { logger, redact, redactText, REDACTED } from '../logger'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('redactText', () => {
  it('masks email addresses and phone numbers inside free text', () => {
    expect(
      redactText('Reply from Jane.Doe+notes@example.test about +15555550123 or (555) 555-0199')
    ).toBe(`Reply from ${REDACTED} about ${REDACTED} or ${REDACTED}`)
  })

  it('leaves ids, amounts and timestamps alone', () => {
    const text = 'pi_3Abc123 amount 2495 at 1766340000000 submission 7f3c9a2e'
    expect(redactText(text)).toBe(text)
  })
})

describe('redact', () => {
  it('masks email, phone, name and birth date fields at any depth', () => {
    const [redacted] = redact([
      {
        eventId: 'evt_1',
        email: 'synthetic@example.test',
        adminEmail: 'admin@example.test',
        smsPhoneE164: '+15555550123',
        patientFirstName: 'Synthetic',
        guardian_last_name: 'Person',
        patientDateOfBirth: '2000-01-01',
        dob: '2000-01-01',
        nested: { phone: '555-555-0100', items: [{ recipientName: 'Someone' }] },
        name: 'TypeError',
        missingEmail: null,
      },
    ])

    expect(redacted).toEqual({
      eventId: 'evt_1',
      email: REDACTED,
      adminEmail: REDACTED,
      smsPhoneE164: REDACTED,
      patientFirstName: REDACTED,
      guardian_last_name: REDACTED,
      patientDateOfBirth: REDACTED,
      dob: REDACTED,
      nested: { phone: REDACTED, items: [{ recipientName: REDACTED }] },
      name: 'TypeError',
      missingEmail: null,
    })
  })

  it('masks birth date keys regardless of case, separators or prefix', () => {
    const dobKeys = [
      'dob',
      'DOB',
      'patientDob',
      'guardianDob',
      'guardian_dob',
      'patient_dob',
      'PATIENT-DOB',
      'dateOfBirth',
      'date_of_birth',
      'patientDateOfBirth',
      'birth_date',
      'birthDate',
      'guardianBirthDate',
      'birthday',
    ]
    for (const key of dobKeys) {
      expect(redact([{ [key]: '2000-01-01' }])).toEqual([{ [key]: REDACTED }])
    }
  })

  it('masks email, phone and name keys regardless of case, separators or prefix', () => {
    const keys = [
      'Email',
      'patient_email',
      'guardianEmail',
      'EMAIL_ADDRESS',
      'contact-email',
      'phone_number',
      'guardianPhone',
      'PATIENT_PHONE',
      'sms_phone_e164',
      'patientMobile',
      'guardian_cell',
      'first_name',
      'LastName',
      'patient-full-name',
      'guardian_first_name',
      'parentName',
    ]
    for (const key of keys) {
      expect(redact([{ [key]: 'synthetic-value' }])).toEqual([{ [key]: REDACTED }])
    }
  })

  it('leaves non-identifying keys that only resemble sensitive ones alone', () => {
    const value = {
      name: 'TypeError',
      fileName: 'note.pdf',
      eventName: 'intake_started',
      cancel: true,
      excellent: 1,
      cellCount: 3,
      dobVerified: true,
    }
    expect(redact([value])).toEqual([value])
  })

  it('masks emails inside error messages and stacks and drops extra error fields', () => {
    const error = Object.assign(new Error('duplicate key for synthetic@example.test'), {
      code: '23505',
      detail: 'Key (email)=(synthetic@example.test) already exists.',
    })

    const [redacted] = redact([error]) as [Error & { code?: string; detail?: string }]

    expect(redacted).toBeInstanceOf(Error)
    expect(redacted.message).toBe(`duplicate key for ${REDACTED}`)
    expect(redacted.stack).not.toContain('synthetic@example.test')
    expect(redacted.code).toBe('23505')
    expect(redacted.detail).toBeUndefined()
    expect(error.message).toContain('synthetic@example.test')
  })

  it('handles circular references without throwing', () => {
    const value: Record<string, unknown> = { id: 'x' }
    value.self = value
    expect(redact([value])).toEqual([{ id: 'x', self: '[Circular]' }])
  })
})

describe('logger', () => {
  it('redacts what it writes at error and warn level', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    logger.error('CRITICAL', { paymentIntentId: 'pi_1', email: 'synthetic@example.test' })
    logger.warn('Bounced for synthetic@example.test')

    expect(error).toHaveBeenCalledWith('CRITICAL', { paymentIntentId: 'pi_1', email: REDACTED })
    expect(warn).toHaveBeenCalledWith(`Bounced for ${REDACTED}`)
  })

  it('redacts nested DOB aliases in logger output', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    logger.error('chart load failed', {
      submissionId: 'sub_1',
      chart: { patientDob: '2001-02-03', guardian: { guardian_dob: '1970-04-05' } },
    })
    logger.event('WARNING', {
      event: 'intake_shape_failure',
      payload: { patientDob: '2001-02-03', guardianDob: '1970-04-05', guardian_dob: '1970-04-05' },
    })

    expect(error).toHaveBeenCalledWith('chart load failed', {
      submissionId: 'sub_1',
      chart: { patientDob: REDACTED, guardian: { guardian_dob: REDACTED } },
    })
    const line = warn.mock.calls[0][0] as string
    expect(JSON.parse(line)).toEqual({
      severity: 'WARNING',
      event: 'intake_shape_failure',
      payload: { patientDob: REDACTED, guardianDob: REDACTED, guardian_dob: REDACTED },
    })
    expect(line).not.toContain('2001-02-03')
    expect(line).not.toContain('1970-04-05')
  })

  it('redacts structured events', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    logger.event('ERROR', { event: 'intake_shape_failure', phone: '+15555550123' })

    expect(error).toHaveBeenCalledWith(
      JSON.stringify({ severity: 'ERROR', event: 'intake_shape_failure', phone: REDACTED })
    )
  })

  it('writes info only in development, redacted', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    logger.info('admin agent query', { adminEmail: 'admin@example.test' })
    expect(info).not.toHaveBeenCalled()

    vi.stubEnv('NODE_ENV', 'development')
    logger.info('admin agent query', { adminEmail: 'admin@example.test' })
    expect(info).toHaveBeenCalledWith('admin agent query', { adminEmail: REDACTED })
  })
})
