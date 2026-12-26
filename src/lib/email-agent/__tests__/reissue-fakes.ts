import { KNOWLEDGE_BASE } from '@/lib/email-agent/knowledge-base'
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
  | 'emptyReply'
  | 'acknowledgesOnly'
  | 'addsNothing'
  | 'noteUnwanted'
  | 'extractEmailChange'
  | 'judgeKnowledge'
  | 'knowledgeEntries'
  | 'answerFromKnowledge'
  | 'clarify'
>

export function emptySnapshot(email: string): PatientSnapshot {
  return { email, orders: [], openCases: [] }
}

export function knowledgeFakes() {
  return {
    loadSnapshot: vi.fn<KnowledgeDeps['loadSnapshot']>(async (email) => emptySnapshot(email)),
    emptyReply: vi.fn<KnowledgeDeps['emptyReply']>(async () => 0.1),
    acknowledgesOnly: vi.fn<KnowledgeDeps['acknowledgesOnly']>(async () => 0.1),
    addsNothing: vi.fn<KnowledgeDeps['addsNothing']>(async () => 0.9),
    noteUnwanted: vi.fn<KnowledgeDeps['noteUnwanted']>(async () => 0.1),
    extractEmailChange: vi.fn<KnowledgeDeps['extractEmailChange']>(async () => ({
      correctEmail: null,
      wrongEmail: null,
    })),
    judgeKnowledge: vi.fn<KnowledgeDeps['judgeKnowledge']>(async () => 0.9),
    knowledgeEntries: vi.fn<KnowledgeDeps['knowledgeEntries']>(async () => KNOWLEDGE_BASE),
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
