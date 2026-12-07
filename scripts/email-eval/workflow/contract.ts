import type { Instant } from '../../../src/lib/dates'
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

export const SUBMISSION_STATUSES = [
  'PENDING_REVIEW',
  'APPROVED',
  'DENIED',
  'MAYBE',
  'MANUAL',
] as const

export type SubmissionRecord = {
  id: string
  reference: string
  status: (typeof SUBMISSION_STATUSES)[number]
  email: string
  firstName: string
  lastName: string
  dateOfBirth: string
}

export type SubmissionQuery = {
  reference?: string
  email?: string
  firstName?: string
  lastName?: string
  dateOfBirth?: string
}

export type NoteStatusFields = {
  reference: string | null
  firstName: string | null
  lastName: string | null
  dateOfBirth: string | null
}

export type WorkflowDeps = {
  checkSafety: (input: ClassifyInput) => Promise<SafetyVerdict>
  classifyIntent: (input: ClassifyInput) => Promise<IntentVerdict>
  extract: (email: InboundEmail) => Promise<NoteStatusFields>
  findSubmissions: (query: SubmissionQuery) => Promise<SubmissionRecord[]>
  getActiveVerification: (submissionId: string) => Promise<{ id: string } | null>
  resendNote: (submissionId: string) => Promise<unknown>
  now: () => Instant
}

export type Mode = 'dry-run' | 'live'

export type ProcessEmail = (
  email: InboundEmail,
  deps: WorkflowDeps,
  opts: { mode: Mode; gate: GateConfig }
) => Promise<Outcome>

export type ModelDeps = Pick<WorkflowDeps, 'checkSafety' | 'classifyIntent' | 'extract'>
