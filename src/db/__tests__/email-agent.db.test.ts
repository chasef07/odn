import { describe, expect, it } from 'vitest'
import {
  findActiveNoteVerification,
  findEmailAgentSubmissionsByEmail,
  findEmailAgentSubmissionsByIdentity,
  findEmailAgentSubmissionsByReference,
} from '../email-agent'
import { db } from '../pool'
import { sql } from '../sql'
import { insert } from '../table'
import { noteVerifications, submissions } from '../tables'
import type { NoteVerification, Submission } from '../types'

const SENDER = 'pat.example@example.com'
const DOB = new Date('1990-01-01T00:00:00.000Z')

const DECEMBER_FIRST = new Date('2026-12-01T15:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000

function createdOn(dayOfMonth: number): Date {
  return new Date(DECEMBER_FIRST.getTime() + (dayOfMonth - 1) * DAY_MS)
}

async function seedSubmission(
  id: string,
  overrides: Partial<
    Pick<
      Submission,
      | 'email'
      | 'status'
      | 'patientFirstName'
      | 'patientLastName'
      | 'patientDateOfBirth'
      | 'denialReason'
      | 'createdAt'
    >
  > = {}
) {
  await db.affected(
    sql`${insert(submissions, {
      id,
      stripePaymentIntentId: `pi_${id}`,
      status: 'PENDING_REVIEW',
      state: 'CA',
      recipient: 'Employer',
      patientFirstName: 'Pat',
      patientLastName: 'Example',
      patientDateOfBirth: DOB,
      email: SENDER,
      phone: '5555550100',
      notePurpose: 'work',
      firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
      absenceReason: 'illness',
      createdAt: createdOn(1),
      ...overrides,
    })}`
  )
}

async function seedVerification(
  id: string,
  submissionId: string,
  state: Partial<Pick<NoteVerification, 'status' | 'revokedAt' | 'createdAt'>> = {}
) {
  await db.affected(
    sql`${insert(noteVerifications, {
      id,
      submissionId,
      medicalRecordNumber: `MRN_${id}`,
      verificationSlug: `v_${id}`,
      issueDate: new Date('2026-12-03T00:00:00.000Z'),
      patientInitials: 'P.E.',
      firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
      lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
      returnGuidance: 'May return after December 2, 2026',
      physicianName: 'Dr. Test',
      physicianCredentials: 'MD',
      physicianNpi: null,
      licenseState: null,
      licenseNumber: null,
      status: state.status ?? 'ACTIVE',
      revokedAt: state.revokedAt ?? null,
      createdAt: state.createdAt ?? createdOn(3),
    })}`
  )
}

const ids = (rows: { id: string }[]) => rows.map((row) => row.id)

describe('findEmailAgentSubmissionsByReference', () => {
  it("matches the reference prefix on the sender's submissions only, ignoring case", async () => {
    await seedSubmission('914645e0-aaaa')
    await seedSubmission('914645e0-bbbb', { email: 'someone.else@example.com' })
    await seedSubmission('11111111-cccc')

    const rows = await findEmailAgentSubmissionsByReference('Pat.Example@Example.com', '914645E0')

    expect(rows).toEqual([
      {
        id: '914645e0-aaaa',
        email: SENDER,
        status: 'PENDING_REVIEW',
        maybeReason: null,
        maybeApprovedDays: null,
        maybeEmailSentAt: null,
        firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
        lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
        denialReason: null,
        createdAt: createdOn(1),
        state: 'CA',
        notePurpose: 'work',
        stripeRefundId: null,
        patientFirstName: 'Pat',
      },
    ])
  })

  it('returns the denial reason on file', async () => {
    await seedSubmission('914645e0-aaaa', { status: 'DENIED', denialReason: '7+ days' })

    const [row] = await findEmailAgentSubmissionsByReference(SENDER, '914645E0')

    expect(row).toMatchObject({ status: 'DENIED', denialReason: '7+ days' })
  })

  it('matches the reference only at the start of the id', async () => {
    await seedSubmission('00914645e0')
    expect(await findEmailAgentSubmissionsByReference(SENDER, '914645E0')).toEqual([])
  })
})

describe('findEmailAgentSubmissionsByEmail', () => {
  it('returns the newest five submissions for the address, ignoring case', async () => {
    for (let n = 1; n <= 6; n++) await seedSubmission(`sub_${n}`, { createdAt: createdOn(n) })
    await seedSubmission('sub_other', {
      email: 'someone.else@example.com',
      createdAt: createdOn(9),
    })

    const rows = await findEmailAgentSubmissionsByEmail('PAT.EXAMPLE@example.com')

    expect(ids(rows)).toEqual(['sub_6', 'sub_5', 'sub_4', 'sub_3', 'sub_2'])
  })

  it('matches an address stored in another case', async () => {
    await seedSubmission('sub_1', { email: 'Pat.Example@Example.com' })
    expect(ids(await findEmailAgentSubmissionsByEmail(SENDER))).toEqual(['sub_1'])
  })
})

describe('findEmailAgentSubmissionsByIdentity', () => {
  it('matches first name, last name and date of birth, newest first', async () => {
    await seedSubmission('sub_old', { email: 'a@example.com', createdAt: createdOn(1) })
    await seedSubmission('sub_new', { email: 'b@example.com', createdAt: createdOn(2) })
    await seedSubmission('sub_first', { patientFirstName: 'Sam' })
    await seedSubmission('sub_last', { patientLastName: 'Sample' })
    await seedSubmission('sub_dob', { patientDateOfBirth: new Date('1991-01-01T00:00:00.000Z') })

    const rows = await findEmailAgentSubmissionsByIdentity({
      patientFirstName: 'pat',
      patientLastName: 'EXAMPLE',
      patientDateOfBirth: DOB,
    })

    expect(ids(rows)).toEqual(['sub_new', 'sub_old'])
  })
})

describe('findActiveNoteVerification', () => {
  it("returns the submission's newest active verification", async () => {
    await seedSubmission('sub_1')
    await seedSubmission('sub_2')
    await seedVerification('ver_old', 'sub_1', { createdAt: createdOn(3) })
    await seedVerification('ver_new', 'sub_1', { createdAt: createdOn(4) })
    await seedVerification('ver_other', 'sub_2', { createdAt: createdOn(5) })

    expect(await findActiveNoteVerification('sub_1')).toEqual({
      id: 'ver_new',
      medicalRecordNumber: 'MRN_ver_new',
      verificationSlug: 'v_ver_new',
      issueDate: new Date('2026-12-03T00:00:00.000Z'),
    })
  })

  it('skips a REVOKED verification and an ACTIVE one with a revoked time', async () => {
    await seedSubmission('sub_1')
    await seedVerification('ver_active', 'sub_1', { createdAt: createdOn(3) })
    await seedVerification('ver_revoked', 'sub_1', { status: 'REVOKED', createdAt: createdOn(4) })
    await seedVerification('ver_stamped', 'sub_1', {
      revokedAt: createdOn(5),
      createdAt: createdOn(5),
    })

    expect((await findActiveNoteVerification('sub_1'))?.id).toBe('ver_active')
  })

  it('returns null when the submission has no active verification', async () => {
    await seedSubmission('sub_1')
    await seedVerification('ver_revoked', 'sub_1', { status: 'REVOKED', revokedAt: createdOn(4) })
    expect(await findActiveNoteVerification('sub_1')).toBeNull()
  })
})
