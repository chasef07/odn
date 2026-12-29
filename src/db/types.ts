import type {
  SmsSupportAutomationKind,
  SmsSupportAutomationStatus,
  SmsSupportCategory,
  SmsSupportJobStatus,
  SmsSupportSource,
  SmsSupportState,
  SmsSupportStatus,
} from '@/lib/sms-support-types'

export const SubmissionStatus = {
  PENDING_REVIEW: 'PENDING_REVIEW',
  APPROVED: 'APPROVED',
  DENIED: 'DENIED',
  MAYBE: 'MAYBE',
  MANUAL: 'MANUAL',
} as const

export type SubmissionStatus = (typeof SubmissionStatus)[keyof typeof SubmissionStatus]

export const DENIAL_REASON_CHOICES = [
  'Legal',
  '7+ days',
  'Duplicate',
  'Refund (Customer)',
  'Refund (Denial)',
  'Under 18',
  'Accommodations',
  'Other',
] as const

export type DenialReasonChoice = (typeof DENIAL_REASON_CHOICES)[number]

export function isDenialReasonChoice(value: unknown): value is DenialReasonChoice {
  return DENIAL_REASON_CHOICES.some((choice) => choice === value)
}

export const DENIAL_REASONS = [...DENIAL_REASON_CHOICES, 'Refund'] as const

export type DenialReason = (typeof DENIAL_REASONS)[number]

export type DenialChoice = { readonly reason: DenialReasonChoice; readonly note: string | null }

export const NoteVerificationStatus = {
  ACTIVE: 'ACTIVE',
  REVOKED: 'REVOKED',
} as const

export type NoteVerificationStatus =
  (typeof NoteVerificationStatus)[keyof typeof NoteVerificationStatus]

export type JsonObject = { [Key in string]?: JsonValue }

export type JsonArray = JsonValue[]

export type JsonValue = string | number | boolean | JsonObject | JsonArray | null

export type Submission = {
  id: string
  stripePaymentIntentId: string
  paymentAmount: number | null
  offerCode: string | null
  offerPriceId: string | null
  attributionChannel: string | null
  utmSource: string | null
  utmMedium: string | null
  utmCampaign: string | null
  attribution: JsonValue | null
  status: SubmissionStatus
  state: string
  recipient: string
  patientFirstName: string
  patientLastName: string
  patientDateOfBirth: Date
  guardianFirstName: string | null
  guardianLastName: string | null
  guardianDateOfBirth: Date | null
  email: string
  phone: string
  smsOptIn: boolean
  smsOptInAt: Date | null
  smsConsentVersion: string | null
  smsPhoneE164: string | null
  notePurpose: string
  otherNotePurpose: string | null
  firstDayOff: Date
  lastDayOff: Date
  absenceReason: string
  otherAbsenceReason: string | null
  appointmentType: string | null
  injuryBodyPart: string | null
  caregiverMedicalIssue: string | null
  travelInsuranceClaim: string | null
  amazonFormRequested: boolean
  amazonFormCondition: string | null
  symptoms: JsonValue | null
  otherSymptomText: string | null
  additionalInformation: string | null
  reviewedAt: Date | null
  reviewedByAdminId: string | null
  denialReason: DenialReason | null
  denialNote: string | null
  maybeReason: string | null
  maybeInternalNote: string | null
  maybeApprovedDays: number | null
  maybeEmailSentAt: Date | null
  stripeRefundId: string | null
  refundedAt: Date | null
  approvalEmailSentAt: Date | null
  denialEmailSentAt: Date | null
  followUpEmailClaimedAt: Date | null
  followUpEmailSentAt: Date | null
  approvalDiagnosis: string | null
  approvalWithRestrictions: boolean | null
  createdAt: Date
  updatedAt: Date
}

export const refundColumns = ['stripeRefundId', 'refundedAt'] as const

export const lifecycleColumns = ['status', ...refundColumns] as const

export type RefundColumn = (typeof refundColumns)[number]

export type LifecycleColumn = (typeof lifecycleColumns)[number]

export type SubmissionBirth = Omit<Submission, RefundColumn>

export type SubmissionDetails = Omit<Submission, LifecycleColumn>

export type NoteVerification = {
  id: string
  submissionId: string
  medicalRecordNumber: string
  verificationSlug: string
  status: NoteVerificationStatus
  issueDate: Date
  patientInitials: string
  firstDayOff: Date
  lastDayOff: Date
  returnGuidance: string
  physicianName: string
  physicianCredentials: string
  physicianNpi: string | null
  licenseState: string | null
  licenseNumber: string | null
  createdAt: Date
  updatedAt: Date
  revokedAt: Date | null
}

export type FunnelStepRecord = {
  id: string
  visitorId: string
  step: string
  stepOrder: number
  locale: string
  attributionChannel: string | null
  createdAt: Date
}

export type TemporarySubmission = {
  id: string
  paymentIntentId: string
  formData: JsonValue
  createdAt: Date
  expiresAt: Date
}

export type SmsPhoneState = {
  phoneE164: string
  optedOutAt: Date | null
  lastOptInAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export type SmsOfflineNotice = {
  phoneE164: string
  night: Date
}

export type SmsOfflineNoticePause = {
  id: boolean
  pausedUntil: Date
}

export type SmsMessage = {
  id: string
  submissionId: string | null
  supportTicketId: string | null
  type: string
  direction: string
  to: string | null
  from: string | null
  body: string
  providerMessageId: string | null
  providerStatus: string | null
  errorCode: string | null
  errorMessage: string | null
  supportHandledAt: Date | null
  sentAt: Date | null
  receivedAt: Date | null
  finalizedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export type SmsSupportTicket = {
  id: string
  phoneE164: string
  submissionId: string | null
  status: SmsSupportStatus
  category: SmsSupportCategory | null
  state: SmsSupportState
  source: SmsSupportSource
  automationKind: SmsSupportAutomationKind | null
  automationStatus: SmsSupportAutomationStatus | null
  collectedData: JsonValue | null
  adminSummary: string | null
  failureReason: string | null
  retryCount: number
  csrAlertedAt: Date | null
  lastInboundAt: Date | null
  lastOutboundAt: Date | null
  closedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export const smsSupportLifecycleColumns = [
  'status',
  'state',
  'automationStatus',
  'closedAt',
] as const

export type SmsSupportLifecycleColumn = (typeof smsSupportLifecycleColumns)[number]

export type SmsSupportTicketDetails = Omit<SmsSupportTicket, SmsSupportLifecycleColumn>

export type SmsSupportJob = {
  id: string
  ticketId: string
  kind: string
  status: SmsSupportJobStatus
  payload: JsonValue | null
  attempts: number
  lockedAt: Date | null
  lockedBy: string | null
  lastError: string | null
  runAfter: Date
  completedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export type User = {
  id: string
  email: string
  emailVerified: boolean
  name: string
  image: string | null
  createdAt: Date
  updatedAt: Date
}

export type Account = {
  id: string
  userId: string
  accountId: string
  providerId: string
  accessToken: string | null
  refreshToken: string | null
  idToken: string | null
  expiresAt: Date | null
  refreshTokenExpiresAt: Date | null
  scope: string | null
  password: string | null
  createdAt: Date
  updatedAt: Date
}

export type Verification = {
  id: string
  identifier: string
  value: string
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
}

export type Session = {
  id: string
  userId: string
  token: string
  expiresAt: Date
  ipAddress: string | null
  userAgent: string | null
  createdAt: Date
  updatedAt: Date
}

export type TelnyxWebhookEvent = {
  id: string
  eventType: string
  occurredAt: Date
  status: string
  lastError: string | null
  processedAt: Date
}

export type ResendWebhookEvent = {
  id: string
  emailId: string | null
  eventType: string
  processedAt: Date
}

export type AgentThread = {
  id: string
  adminUserId: string
  title: string
  messages: JsonValue
  createdAt: Date
  updatedAt: Date
}

export type PatientFlag = {
  id: string
  patientFirstName: string
  patientLastName: string
  patientDateOfBirth: Date
  reason: string | null
  flaggedBy: string
  flaggedAt: Date
}

export type AgentThreadSummary = Pick<AgentThread, 'id' | 'title' | 'updatedAt'>

export type GmailSync = {
  mailbox: string
  lastHistoryId: string
  agentSince: Date | null
  updatedAt: Date
}

export const SUPPORT_EMAIL_KINDS = ['PATIENT', 'TEAM'] as const
export type SupportEmailKind = (typeof SUPPORT_EMAIL_KINDS)[number]

export const DMARC_VERDICTS = ['pass', 'fail', 'none'] as const
export type DmarcVerdict = (typeof DMARC_VERDICTS)[number]

export const SUPPORT_EMAIL_STATUS = {
  PENDING: 'PENDING',
  CLAIMED: 'CLAIMED',
  IMPORTED: 'IMPORTED',
  PARKED: 'PARKED',
  SKIPPED: 'SKIPPED',
} as const
export type SupportEmailStatus = (typeof SUPPORT_EMAIL_STATUS)[keyof typeof SUPPORT_EMAIL_STATUS]

export type SupportEmailMessage = {
  id: string
  gmailMessageId: string
  gmailThreadId: string
  kind: SupportEmailKind
  fromAddress: string
  fromHeader: string
  toAddress: string
  subject: string
  bodyText: string
  rfcMessageId: string | null
  referencesHeader: string | null
  replyTo: string | null
  dmarc: DmarcVerdict
  status: SupportEmailStatus
  attempts: number
  lastError: string | null
  claimedAt: Date | null
  caseId: string | null
  caseMessageId: string | null
  receivedAt: Date
  createdAt: Date
}

export const GMAIL_SEND_STATUS = { SENDING: 'SENDING', SENT: 'SENT', FAILED: 'FAILED' } as const
export type GmailSendStatus = (typeof GMAIL_SEND_STATUS)[keyof typeof GMAIL_SEND_STATUS]

export type GmailSend = {
  id: string
  sendKey: string
  caseId: string
  gmailThreadId: string
  toAddress: string
  status: GmailSendStatus
  gmailMessageId: string | null
  caseMessageId: string | null
  error: string | null
  createdAt: Date
  sentAt: Date | null
}

export const NO_REPLY_REFUND = 'no_reply'

export const SUPPORT_CASE_CHANNEL = { EMAIL: 'EMAIL', PLAYGROUND: 'PLAYGROUND' } as const

export type SupportCaseChannel = (typeof SUPPORT_CASE_CHANNEL)[keyof typeof SUPPORT_CASE_CHANNEL]

export const SUPPORT_CASE_STATUS = {
  OPEN: 'OPEN',
  WAITING_PATIENT: 'WAITING_PATIENT',
  WAITING_DOCTOR: 'WAITING_DOCTOR',
  NEEDS_HUMAN: 'NEEDS_HUMAN',
  CLOSED: 'CLOSED',
} as const

export type SupportCaseStatus = (typeof SUPPORT_CASE_STATUS)[keyof typeof SUPPORT_CASE_STATUS]

export type SupportCase = {
  id: string
  channel: SupportCaseChannel
  status: SupportCaseStatus
  patientEmail: string
  submissionId: string | null
  draftSubject: string | null
  draftBody: string | null
  draftedAt: Date | null
  draftTemplateId: string | null
  closedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export const PASSED_TO_TEAM = 'passed_to_team'
export const PATIENT_REMINDER = 'patient_reminder'

export type PatientReminder = {
  id: string
  questionId: string
  askedAt: Date
  step: number
  claimedAt: Date
}

export type PatientReminderStart = { id: boolean; since: Date }

export const SUPPORT_MESSAGE_DIRECTION = { INBOUND: 'INBOUND', OUTBOUND: 'OUTBOUND' } as const

export type SupportMessageDirection =
  (typeof SUPPORT_MESSAGE_DIRECTION)[keyof typeof SUPPORT_MESSAGE_DIRECTION]

export type SupportCaseMessage = {
  id: string
  caseId: string
  direction: SupportMessageDirection
  from: string
  subject: string
  body: string
  sentAt: Date
  outcome: JsonValue | null
  writtenBy: string | null
  templateId: string | null
  createdAt: Date
}

export const CHANGE_REQUEST_KINDS = [
  'DATES',
  'EXTENSION',
  'DIAGNOSIS',
  'REFUND',
  'MAYBE_REPLY',
  'FORM',
  'REVIEW',
] as const

export type ChangeRequestKind = (typeof CHANGE_REQUEST_KINDS)[number]

export const CHANGE_REQUEST_STATUS = {
  PENDING: 'PENDING',
  NEEDS_INFO: 'NEEDS_INFO',
  APPROVED: 'APPROVED',
  DECLINED: 'DECLINED',
  HANDLED: 'HANDLED',
} as const

export type ChangeRequestStatus = (typeof CHANGE_REQUEST_STATUS)[keyof typeof CHANGE_REQUEST_STATUS]

export type ChangeRequest = {
  id: string
  caseId: string
  submissionId: string | null
  kind: ChangeRequestKind
  proposed: JsonValue
  summary: string
  reason: string
  status: ChangeRequestStatus
  decidedBy: string | null
  decidedAt: Date | null
  createdAt: Date
}

export type KnowledgeGap = {
  id: string
  caseId: string
  question: string
  resolvedBy: string | null
  resolvedAt: Date | null
  knowledgeEntryId: string | null
  createdAt: Date
}

export type KnowledgeEntryRow = {
  id: string
  question: string
  answer: string
  enabled: boolean
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export const AGENT_REPLY_FLAG_REASONS = [
  'WRONG_INFO',
  'WRONG_TONE',
  'SHOULD_HAND_OFF',
  'OTHER',
  'WORDING',
  'EDITED',
  'SHOULD_HANDLE',
] as const

export const ADMIN_FLAG_REASONS = [
  'WORDING',
  'SHOULD_HANDLE',
] as const satisfies readonly AgentReplyFlagReason[]

export type AdminFlagReason = (typeof ADMIN_FLAG_REASONS)[number]

export type AgentReplyFlagReason = (typeof AGENT_REPLY_FLAG_REASONS)[number]

export type AgentReplyFlag = {
  id: string
  caseId: string
  messageId: string | null
  replyBody: string | null
  tag: string | null
  templateId: string | null
  reason: AgentReplyFlagReason
  note: string
  suggestedBody: string | null
  flaggedBy: string
  createdAt: Date
}

export type EmailAgentPause = {
  id: boolean
  paused: boolean
  setBy: string
  setAt: Date
}

export const REPLACED_DRAFT_REASONS = [
  'REDRAFTED',
  'AGENT_SENT',
  'TEAM_REPLIED',
  'DISCARDED',
  'CLOSED',
] as const

export type ReplacedDraftReason = (typeof REPLACED_DRAFT_REASONS)[number]

export type ReplacedDraft = {
  id: string
  caseId: string
  subject: string
  body: string
  templateId: string | null
  draftedAt: Date
  replacedAt: Date
  reason: ReplacedDraftReason
  replacedBy: string | null
}

export const CLOSE_CHANNEL = { EMAIL: 'EMAIL', SMS: 'SMS' } as const

export type CloseChannel = (typeof CLOSE_CHANNEL)[keyof typeof CLOSE_CHANNEL]

export const CLOSE_LINK_OUTCOME = {
  NONE: 'NONE',
  DIFFERENT: 'DIFFERENT',
  HELD: 'HELD',
  CLOSED: 'CLOSED',
  LINKED: 'LINKED',
} as const

export type CloseLinkOutcome = (typeof CLOSE_LINK_OUTCOME)[keyof typeof CLOSE_LINK_OUTCOME]

export const CLOSE_MATCH = { EMAIL: 'EMAIL', PHONE: 'PHONE', NAME: 'NAME' } as const

export type CloseMatch = (typeof CLOSE_MATCH)[keyof typeof CLOSE_MATCH]

export type CloseLink = {
  id: string
  sourceChannel: CloseChannel
  sourceId: string
  sourceClosedAt: Date
  targetId: string | null
  outcome: CloseLinkOutcome
  matchedOn: CloseMatch | null
  sameRequest: number | null
  createdAt: Date
}

export type VoiceCall = {
  id: string
  sessionId: string
  callerPhone: string | null
  startedAt: Date
  endedAt: Date
  transcript: JsonValue
  createdAt: Date
}
