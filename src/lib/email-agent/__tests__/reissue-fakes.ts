import type { PatientSnapshot } from '@/db/patient-snapshot'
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

type KnowledgeDeps = Pick<
  WorkflowDeps,
  | 'loadSnapshot'
  | 'answersOurQuestion'
  | 'statesRefundReason'
  | 'judgeKnowledge'
  | 'answerFromKnowledge'
  | 'clarify'
>

export function emptySnapshot(email: string): PatientSnapshot {
  return { email, orders: [], openCases: [] }
}

export function knowledgeFakes() {
  return {
    loadSnapshot: vi.fn<KnowledgeDeps['loadSnapshot']>(async (email) => emptySnapshot(email)),
    answersOurQuestion: vi.fn<KnowledgeDeps['answersOurQuestion']>(async () => 0.9),
    statesRefundReason: vi.fn<KnowledgeDeps['statesRefundReason']>(async () => 0.9),
    judgeKnowledge: vi.fn<KnowledgeDeps['judgeKnowledge']>(async () => 0.9),
    answerFromKnowledge: vi.fn<KnowledgeDeps['answerFromKnowledge']>(async () => ({
      answerable: true,
      entryIds: ['about_odn'],
      language: 'en',
      reply: 'There is no office to visit; everything is done virtually.',
    })),
    clarify: vi.fn<KnowledgeDeps['clarify']>(async () => ({
      question: 'Could you tell us what you need help with?',
      language: 'en',
    })),
  } satisfies KnowledgeDeps
}
