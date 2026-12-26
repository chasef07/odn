import type { ActiveNoteVerification, EmailAgentSubmission } from '@/db/email-agent'
import type { PatientSnapshot } from '@/db/patient-snapshot'
import type { SupportCaseStatus } from '@/db/types'
import type { DateOnly, Instant } from '@/lib/dates'
import type {
  ClassifyInput,
  GateResult,
  IntentTag,
  IntentVerdict,
  SafetyVerdict,
} from '@/lib/email-agent/classify'
import type { PatientMailer } from '@/lib/email'
import type { ReissueNoteDeps, ReissueNoteInput, ReissueNoteResult } from './actions/reissue-note'
import type { CorrectionExtraction } from './extract-correction'
import type { NoteStatusExtraction } from './extract'
import type { EmailChange } from './extract-email-change'
import type { RequestDetails } from './extract-request'
import type { ReplyDetails } from './extract-reply'
import type { ClarifyingQuestion, KnowledgeAnswer } from './knowledge'
import type { KnowledgeEntry } from './knowledge-base'
import type { Reply, TemplateId } from './templates'
import type { CorrectionSubmission } from './workflows/reissue'

export type HistoryMessage = {
  from: 'patient' | 'us' | 'team'
  text: string
  sentAt: string
  templateId?: TemplateId
}

export type CaseRequest = {
  kind: QueueRequest['kind']
  submissionId?: string | null
  proposed: unknown
  status: 'PENDING' | 'NEEDS_INFO' | 'APPROVED' | 'DECLINED'
}

export type CaseState = {
  status: SupportCaseStatus
  tag: IntentTag | null
  lastReply: TemplateId | null
  clarified: boolean
}

export type EmailAttachment = { id: string; filename: string; contentType: string }

export type InboundEmail = {
  gmailMessageId: string
  threadId: string
  from: string
  subject: string
  bodyText: string
  receivedAt: string
  lastSystemEmail: 'maybe' | 'approval' | 'denial' | 'payment' | 'update' | null
  history?: HistoryMessage[]
  attachments?: EmailAttachment[]
  requests?: CaseRequest[]
  caseState?: CaseState
  snapshot?: PatientSnapshot
}

export type ActionRecord = {
  name: string
  input: unknown
  executed: boolean
  result?: unknown
  error?: string
}

export type QueueRequest = {
  kind: 'DATES' | 'EXTENSION' | 'DIAGNOSIS' | 'REFUND' | 'MAYBE_REPLY' | 'FORM' | 'REVIEW'
  submissionId: string | null
  proposed: Record<string, unknown>
  summary: string
  reason: string
}

export type PatientCaseStatus = 'OPEN' | 'WAITING_PATIENT' | 'WAITING_DOCTOR' | 'CLOSED'

export type Workflow = { tag: IntentTag; by: 'model' | 'case' | 'dates' | 'knowledge' | 'rule' }

export type KnowledgeGap = { question: string }

export type Outcome = {
  safety: SafetyVerdict
  intent: IntentVerdict | null
  gate: GateResult | null
  workflow: Workflow | null
  extracted: Record<string, unknown> | null
  actions: ActionRecord[]
  reply: Reply | null
  toJason: { reason: string } | null
  queue: QueueRequest | null
  also?: QueueRequest | null
  knowledgeGap: KnowledgeGap | null
  snapshot: PatientSnapshot | null
  patientCase: { status: PatientCaseStatus }
  submissionId?: string
}

export type SubmissionQuery =
  | { by: 'reference'; email: string; reference: string }
  | { by: 'email'; email: string }
  | { by: 'identity'; firstName: string; lastName: string; dateOfBirth: DateOnly }

export type SendPatientEmail = PatientMailer

export type ResendNoteInput = { submissionId: string; verificationId: string }
export type ResendNoteResult = { submissionId: string; verificationId: string }

export type WorkflowDeps = {
  checkSafety: (input: ClassifyInput) => Promise<SafetyVerdict>
  classifyIntent: (input: ClassifyInput) => Promise<IntentVerdict>
  extract: (email: InboundEmail) => Promise<NoteStatusExtraction>
  extractRequest: (email: InboundEmail, only?: 'refund') => Promise<RequestDetails>
  extractReplyDetails: (email: InboundEmail) => Promise<ReplyDetails>
  extractEmailChange: (email: InboundEmail) => Promise<EmailChange>
  loadSnapshot: (email: string) => Promise<PatientSnapshot>
  emptyReply: (email: InboundEmail) => Promise<number>
  acknowledgesOnly: (email: InboundEmail) => Promise<number>
  addsNothing: (email: InboundEmail) => Promise<number>
  noteUnwanted: (email: InboundEmail) => Promise<number>
  judgeKnowledge: (
    email: InboundEmail,
    sources: { entries: readonly KnowledgeEntry[]; chart: string | null }
  ) => Promise<number>
  knowledgeEntries: () => Promise<readonly KnowledgeEntry[]>
  answerFromKnowledge: (
    email: InboundEmail,
    chart: string | null,
    entries: readonly KnowledgeEntry[]
  ) => Promise<KnowledgeAnswer>
  clarify: (email: InboundEmail) => Promise<ClarifyingQuestion>
  findSubmissions: (query: SubmissionQuery) => Promise<EmailAgentSubmission[]>
  getActiveVerification: (submissionId: string) => Promise<ActiveNoteVerification | null>
  resendNote: (input: ResendNoteInput) => Promise<ResendNoteResult>
  now: () => Instant
  extractCorrection: (email: InboundEmail) => Promise<CorrectionExtraction>
  getSubmission: (submissionId: string) => Promise<CorrectionSubmission | null>
  reissueNote: (input: ReissueNoteInput, deps: ReissueNoteDeps) => Promise<ReissueNoteResult>
  sendPatientEmail: SendPatientEmail
}

export type Mode = 'dry-run' | 'live'

export type WorkflowResult = Pick<Outcome, 'actions' | 'reply' | 'toJason'> &
  Partial<Pick<Outcome, 'queue' | 'knowledgeGap' | 'submissionId'>>
