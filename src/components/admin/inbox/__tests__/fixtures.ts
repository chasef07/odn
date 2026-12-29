import type { PatientPanel } from '@/db/patient-panel'
import type { ChangeRequest, Submission, SupportCaseMessage } from '@/db/types'

export const AT = new Date('2026-12-01T15:00:00.000Z')

export const ORDER = {
  id: 'abcd1234-0000',
  patientFirstName: 'Pat',
  patientLastName: 'Example',
  patientDateOfBirth: new Date('1990-05-15T00:00:00.000Z'),
  recipient: 'myself',
  guardianFirstName: null,
  guardianLastName: null,
  guardianDateOfBirth: null,
  email: 'pat@example.com',
  phone: '(555) 123-4567',
  state: 'FL',
  notePurpose: 'work',
  otherNotePurpose: null,
  travelInsuranceClaim: null,
  amazonFormRequested: false,
  amazonFormCondition: null,
  absenceReason: 'Feeling sick',
  otherAbsenceReason: null,
  appointmentType: null,
  injuryBodyPart: null,
  caregiverMedicalIssue: null,
  symptoms: ['Fever'],
  otherSymptomText: null,
  additionalInformation: 'Needed for HR',
  approvalDiagnosis: 'Viral URI',
  approvalWithRestrictions: false,
  approvalEmailSentAt: null,
  denialEmailSentAt: null,
  denialReason: null,
  denialNote: null,
  followUpEmailSentAt: null,
  maybeEmailSentAt: null,
  maybeReason: null,
  maybeApprovedDays: null,
  maybeInternalNote: null,
  status: 'APPROVED',
  firstDayOff: new Date('2026-12-01T00:00:00.000Z'),
  lastDayOff: new Date('2026-12-02T00:00:00.000Z'),
  paymentAmount: 2495,
  stripeRefundId: null,
  createdAt: AT,
  updatedAt: AT,
} as unknown as Submission

export const PANEL: PatientPanel = {
  email: 'pat@example.com',
  phones: ['(555) 123-4567'],
  orders: [],
  openCases: [],
  openSmsTickets: [],
  possibleMatch: { emails: [], orders: [] },
}

export function request(id: string, change: Partial<ChangeRequest> = {}): ChangeRequest {
  return {
    id,
    caseId: 'case_1',
    submissionId: null,
    kind: 'DATES',
    proposed: {},
    summary: `summary ${id}`,
    reason: 'r',
    status: 'PENDING',
    decidedBy: null,
    decidedAt: null,
    createdAt: AT,
    ...change,
  }
}

export function message(id: string, change: Partial<SupportCaseMessage> = {}): SupportCaseMessage {
  return {
    id,
    caseId: 'case_1',
    direction: 'INBOUND',
    from: 'pat@example.com',
    subject: 'Help with my note',
    body: `body ${id}`,
    sentAt: AT,
    outcome: null,
    writtenBy: null,
    templateId: null,
    createdAt: AT,
    ...change,
  }
}

export function outcomeWith(extracted: Record<string, string>) {
  return {
    safety: { emergency: 0.01, model: 'm' },
    intent: null,
    gate: { pass: true, tag: 'maybe_reply' },
    workflow: { tag: 'maybe_reply', by: 'model' },
    extracted,
    actions: [],
    reply: null,
    toJason: null,
    queue: null,
    knowledgeGap: null,
    snapshot: null,
    patientCase: null,
  }
}
