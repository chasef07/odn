import type { NoteVerification, Submission } from '../../../src/db/types'
import type { DateOnly, Instant } from '../../../src/lib/dates'
import type {
  ClassifyInput,
  IntentTag,
  IntentVerdict,
  LastSystemEmail,
  SafetyVerdict,
} from '../contract'

export type InboundEmail = {
  gmailMessageId: string
  threadId: string
  from: string
  subject: string
  bodyText: string
  receivedAt: string
  lastSystemEmail: LastSystemEmail
}

export type ActionRecord = {
  name: string
  input: unknown
  executed: boolean
  result?: unknown
  error?: string
}

export type GateConfig = {
  thresholds: Record<IntentTag, number>
  margin: number
  enabled: readonly IntentTag[]
}

export type GateResult = { pass: true; tag: IntentTag } | { pass: false; reason: string }

export type Outcome = {
  safety: SafetyVerdict
  intent: IntentVerdict | null
  gate: GateResult | null
  extracted: Record<string, unknown> | null
  actions: ActionRecord[]
  reply: { templateId: string; slots: Record<string, string>; text: string } | null
  toJason: { reason: string } | null
}

export type EmailAgentSubmission = Pick<
  Submission,
  'id' | 'email' | 'status' | 'maybeReason' | 'maybeApprovedDays' | 'maybeEmailSentAt' | 'createdAt'
>

export type ActiveNoteVerification = Pick<
  NoteVerification,
  'id' | 'medicalRecordNumber' | 'verificationSlug' | 'issueDate'
>

export type SubmissionQuery =
  | { by: 'reference'; email: string; reference: string }
  | { by: 'email'; email: string }
  | { by: 'identity'; firstName: string; lastName: string; dateOfBirth: DateOnly }

export type NoteStatusExtraction = {
  reference: string | null
  firstName: string | null
  lastName: string | null
  dateOfBirth: DateOnly | null
}

export type ResendNoteInput = { submissionId: string; verificationId: string }
export type ResendNoteResult = { submissionId: string; verificationId: string }

export type WorkflowDeps = {
  checkSafety: (input: ClassifyInput) => Promise<SafetyVerdict>
  classifyIntent: (input: ClassifyInput) => Promise<IntentVerdict>
  extract: (email: InboundEmail) => Promise<NoteStatusExtraction>
  findSubmissions: (query: SubmissionQuery) => Promise<EmailAgentSubmission[]>
  getActiveVerification: (submissionId: string) => Promise<ActiveNoteVerification | null>
  resendNote: (input: ResendNoteInput) => Promise<ResendNoteResult>
  now: () => Instant
}

export type Mode = 'dry-run' | 'live'

export type ProcessEmail = (
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
) => Promise<Outcome>

export type ModelDeps = Pick<WorkflowDeps, 'checkSafety' | 'classifyIntent' | 'extract'>
