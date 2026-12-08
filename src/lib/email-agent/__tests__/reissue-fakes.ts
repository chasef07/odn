import { vi } from 'vitest'
import type { WorkflowDeps } from '../types'

type ReissueDeps = Pick<
  WorkflowDeps,
  'extractCorrection' | 'getSubmission' | 'reissueNote' | 'sendPatientEmail'
>

export function noCorrection() {
  return {
    newDateOfBirth: null,
    newPurpose: null,
    correctedFirstName: null,
    correctedLastName: null,
    guardianFirstName: null,
    guardianLastName: null,
    guardianDateOfBirth: null,
  }
}

export function reissueFakes() {
  return {
    extractCorrection: vi.fn<ReissueDeps['extractCorrection']>(async () => noCorrection()),
    getSubmission: vi.fn<ReissueDeps['getSubmission']>(async () => null),
    reissueNote: vi.fn<ReissueDeps['reissueNote']>(async (input) => ({
      submissionId: input.submissionId,
      verificationId: 'ver_new',
    })),
    sendPatientEmail: vi.fn<ReissueDeps['sendPatientEmail']>(async () => ({ delivered: true })),
  } satisfies ReissueDeps
}
