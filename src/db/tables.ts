import { col, defineTable, jsonCol, nullable, nullableJson, uuid, without } from './table'
import {
  lifecycleColumns,
  refundColumns,
  smsSupportLifecycleColumns,
  type Account,
  type AgentThread,
  type ChangeRequest,
  type AgentReplyFlag,
  type EmailAgentPause,
  type PatientReminder,
  type PatientReminderStart,
  type ReplacedDraft,
  type CloseLink,
  type KnowledgeEntryRow,
  type FunnelStepRecord,
  type GmailSend,
  type GmailSync,
  type KnowledgeGap,
  type NoteVerification,
  type PatientFlag,
  type ResendWebhookEvent,
  type Session,
  type SmsMessage,
  type SmsOfflineNotice,
  type SmsOfflineNoticePause,
  type SmsPhoneState,
  type SmsSupportJob,
  type SmsSupportTicket,
  type SmsSupportTicketDetails,
  type Submission,
  type SubmissionBirth,
  type SubmissionDetails,
  type SupportCase,
  type SupportCaseMessage,
  type SupportEmailMessage,
  type TelnyxWebhookEvent,
  type TemporarySubmission,
  type User,
  type Verification,
  type VoiceCall,
} from './types'

export const users = defineTable<User>('users', {
  id: uuid('id'),
  email: col('email', 'text'),
  emailVerified: col('email_verified', 'bool'),
  name: col('name', 'text'),
  image: nullable('image', 'text'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const accounts = defineTable<Account>('accounts', {
  id: uuid('id'),
  userId: col('user_id', 'text'),
  accountId: col('account_id', 'text'),
  providerId: col('provider_id', 'text'),
  accessToken: nullable('access_token', 'text'),
  refreshToken: nullable('refresh_token', 'text'),
  idToken: nullable('id_token', 'text'),
  expiresAt: nullable('expires_at', 'timestamp'),
  refreshTokenExpiresAt: nullable('refresh_token_expires_at', 'timestamp'),
  scope: nullable('scope', 'text'),
  password: nullable('password', 'text'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const sessions = defineTable<Session>('sessions', {
  id: uuid('id'),
  userId: col('user_id', 'text'),
  token: col('token', 'text'),
  expiresAt: col('expires_at', 'timestamp'),
  ipAddress: nullable('ip_address', 'text'),
  userAgent: nullable('user_agent', 'text'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const verifications = defineTable<Verification>('verifications', {
  id: uuid('id'),
  identifier: col('identifier', 'text'),
  value: col('value', 'text'),
  expiresAt: col('expires_at', 'timestamp'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const funnelSteps = defineTable<FunnelStepRecord>('funnel_steps', {
  id: uuid('id'),
  visitorId: col('visitor_id', 'text'),
  step: col('step', 'text'),
  stepOrder: col('step_order', 'int'),
  locale: col('locale', 'text'),
  attributionChannel: nullable('attribution_channel', 'text'),
  createdAt: col('created_at', 'timestamp'),
})

export const temporarySubmissions = defineTable<TemporarySubmission>('temporary_submissions', {
  id: uuid('id'),
  paymentIntentId: col('payment_intent_id', 'text'),
  formData: jsonCol('form_data'),
  createdAt: col('created_at', 'timestamp'),
  expiresAt: col('expires_at', 'timestamp'),
})

export const submissions = defineTable<Submission>('submissions', {
  id: uuid('id'),
  stripePaymentIntentId: col('stripe_payment_intent_id', 'text'),
  paymentAmount: nullable('payment_amount', 'int'),
  offerCode: nullable('offer_code', 'text'),
  offerPriceId: nullable('offer_price_id', 'text'),
  attributionChannel: nullable('attribution_channel', 'text'),
  utmSource: nullable('utm_source', 'text'),
  utmMedium: nullable('utm_medium', 'text'),
  utmCampaign: nullable('utm_campaign', 'text'),
  attribution: nullableJson('attribution'),
  status: col('status', 'enum'),
  state: col('state', 'text'),
  recipient: col('recipient', 'text'),
  patientFirstName: col('patient_first_name', 'text'),
  patientLastName: col('patient_last_name', 'text'),
  patientDateOfBirth: col('patient_date_of_birth', 'date'),
  guardianFirstName: nullable('guardian_first_name', 'text'),
  guardianLastName: nullable('guardian_last_name', 'text'),
  guardianDateOfBirth: nullable('guardian_date_of_birth', 'date'),
  email: col('email', 'text'),
  phone: col('phone', 'text'),
  smsOptIn: col('sms_opt_in', 'bool'),
  smsOptInAt: nullable('sms_opt_in_at', 'timestamp'),
  smsConsentVersion: nullable('sms_consent_version', 'text'),
  smsPhoneE164: nullable('sms_phone_e164', 'text'),
  notePurpose: col('note_purpose', 'text'),
  otherNotePurpose: nullable('other_note_purpose', 'text'),
  firstDayOff: col('first_day_off', 'date'),
  lastDayOff: col('last_day_off', 'date'),
  absenceReason: col('absence_reason', 'text'),
  otherAbsenceReason: nullable('other_absence_reason', 'text'),
  appointmentType: nullable('appointment_type', 'text'),
  injuryBodyPart: nullable('injury_body_part', 'text'),
  caregiverMedicalIssue: nullable('caregiver_medical_issue', 'text'),
  travelInsuranceClaim: nullable('travel_insurance_claim', 'text'),
  amazonFormRequested: col('amazon_form_requested', 'bool'),
  amazonFormCondition: nullable('amazon_form_condition', 'text'),
  symptoms: nullableJson('symptoms'),
  otherSymptomText: nullable('other_symptom_text', 'text'),
  additionalInformation: nullable('additional_information', 'text'),
  reviewedAt: nullable('reviewed_at', 'timestamp'),
  reviewedByAdminId: nullable('reviewed_by_admin_id', 'text'),
  denialReason: nullable('denial_reason', 'text'),
  denialNote: nullable('denial_note', 'text'),
  maybeReason: nullable('maybe_reason', 'text'),
  maybeInternalNote: nullable('maybe_internal_note', 'text'),
  maybeApprovedDays: nullable('maybe_approved_days', 'int'),
  maybeEmailSentAt: nullable('maybe_email_sent_at', 'timestamp'),
  stripeRefundId: nullable('stripe_refund_id', 'text'),
  refundedAt: nullable('refunded_at', 'timestamp'),
  approvalEmailSentAt: nullable('approval_email_sent_at', 'timestamp'),
  denialEmailSentAt: nullable('denial_email_sent_at', 'timestamp'),
  followUpEmailClaimedAt: nullable('follow_up_email_claimed_at', 'timestamp'),
  followUpEmailSentAt: nullable('follow_up_email_sent_at', 'timestamp'),
  approvalDiagnosis: nullable('approval_diagnosis', 'text'),
  approvalWithRestrictions: nullable('approval_with_restrictions', 'bool'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const submissionBirth = defineTable<SubmissionBirth>(
  submissions.name,
  without(submissions.columns, refundColumns)
)

export const submissionDetails = defineTable<SubmissionDetails>(
  submissions.name,
  without(submissions.columns, lifecycleColumns)
)

export const smsPhoneStates = defineTable<SmsPhoneState>('sms_phone_states', {
  phoneE164: col('phone_e164', 'text'),
  optedOutAt: nullable('opted_out_at', 'timestamp'),
  lastOptInAt: nullable('last_opt_in_at', 'timestamp'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const smsOfflineNotices = defineTable<SmsOfflineNotice>('sms_offline_notices', {
  phoneE164: col('phone_e164', 'text'),
  night: col('night', 'date'),
})

export const smsOfflineNoticePause = defineTable<SmsOfflineNoticePause>(
  'sms_offline_notice_pause',
  {
    id: col('id', 'bool'),
    pausedUntil: col('paused_until', 'timestamp'),
  }
)

export const smsMessages = defineTable<SmsMessage>('sms_messages', {
  id: uuid('id'),
  submissionId: nullable('submission_id', 'text'),
  supportTicketId: nullable('support_ticket_id', 'text'),
  type: col('type', 'text'),
  direction: col('direction', 'text'),
  to: nullable('to', 'text'),
  from: nullable('from', 'text'),
  body: col('body', 'text'),
  providerMessageId: nullable('provider_message_id', 'text'),
  providerStatus: nullable('provider_status', 'text'),
  errorCode: nullable('error_code', 'text'),
  errorMessage: nullable('error_message', 'text'),
  supportHandledAt: nullable('support_handled_at', 'timestamp'),
  sentAt: nullable('sent_at', 'timestamp'),
  receivedAt: nullable('received_at', 'timestamp'),
  finalizedAt: nullable('finalized_at', 'timestamp'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const smsSupportTickets = defineTable<SmsSupportTicket>('sms_support_tickets', {
  id: uuid('id'),
  phoneE164: col('phone_e164', 'text'),
  submissionId: nullable('submission_id', 'text'),
  status: col('status', 'text'),
  category: nullable('category', 'text'),
  state: col('state', 'text'),
  source: col('source', 'text'),
  automationKind: nullable('automation_kind', 'text'),
  automationStatus: nullable('automation_status', 'text'),
  collectedData: nullableJson('collected_data'),
  adminSummary: nullable('admin_summary', 'text'),
  failureReason: nullable('failure_reason', 'text'),
  retryCount: col('retry_count', 'int'),
  csrAlertedAt: nullable('csr_alerted_at', 'timestamp'),
  lastInboundAt: nullable('last_inbound_at', 'timestamp'),
  lastOutboundAt: nullable('last_outbound_at', 'timestamp'),
  closedAt: nullable('closed_at', 'timestamp'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const smsSupportTicketDetails = defineTable<SmsSupportTicketDetails>(
  smsSupportTickets.name,
  without(smsSupportTickets.columns, smsSupportLifecycleColumns)
)

export const smsSupportJobs = defineTable<SmsSupportJob>('sms_support_jobs', {
  id: uuid('id'),
  ticketId: col('ticket_id', 'text'),
  kind: col('kind', 'text'),
  status: col('status', 'text'),
  payload: nullableJson('payload'),
  attempts: col('attempts', 'int'),
  lockedAt: nullable('locked_at', 'timestamp'),
  lockedBy: nullable('locked_by', 'text'),
  lastError: nullable('last_error', 'text'),
  runAfter: col('run_after', 'timestamp'),
  completedAt: nullable('completed_at', 'timestamp'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const telnyxWebhookEvents = defineTable<TelnyxWebhookEvent>('telnyx_webhook_events', {
  id: col('id', 'text'),
  eventType: col('event_type', 'text'),
  occurredAt: col('occurred_at', 'timestamp'),
  status: col('status', 'text'),
  lastError: nullable('last_error', 'text'),
  processedAt: col('processed_at', 'timestamp'),
})

export const resendWebhookEvents = defineTable<ResendWebhookEvent>('resend_webhook_events', {
  id: col('id', 'text'),
  emailId: nullable('email_id', 'text'),
  eventType: col('event_type', 'text'),
  processedAt: col('processed_at', 'timestamp'),
})

export const noteVerifications = defineTable<NoteVerification>('note_verifications', {
  id: uuid('id'),
  submissionId: col('submission_id', 'text'),
  medicalRecordNumber: col('medical_record_number', 'text'),
  verificationSlug: col('verification_slug', 'text'),
  status: col('status', 'enum'),
  issueDate: col('issue_date', 'date'),
  patientInitials: col('patient_initials', 'text'),
  firstDayOff: col('first_day_off', 'date'),
  lastDayOff: col('last_day_off', 'date'),
  returnGuidance: col('return_guidance', 'text'),
  physicianName: col('physician_name', 'text'),
  physicianCredentials: col('physician_credentials', 'text'),
  physicianNpi: nullable('physician_npi', 'text'),
  licenseState: nullable('license_state', 'text'),
  licenseNumber: nullable('license_number', 'text'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
  revokedAt: nullable('revoked_at', 'timestamp'),
})

export const agentThreads = defineTable<AgentThread>('agent_threads', {
  id: col('id', 'text'),
  adminUserId: col('admin_user_id', 'text'),
  title: col('title', 'text'),
  messages: jsonCol('messages'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const patientFlags = defineTable<PatientFlag>('patient_flags', {
  id: uuid('id'),
  patientFirstName: col('patient_first_name', 'text'),
  patientLastName: col('patient_last_name', 'text'),
  patientDateOfBirth: col('patient_date_of_birth', 'date'),
  reason: nullable('reason', 'text'),
  flaggedBy: col('flagged_by', 'text'),
  flaggedAt: col('flagged_at', 'timestamp'),
})

export const gmailSync = defineTable<GmailSync>('gmail_sync', {
  mailbox: col('mailbox', 'text'),
  lastHistoryId: col('last_history_id', 'text'),
  agentSince: nullable('agent_since', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const supportEmailMessages = defineTable<SupportEmailMessage>('support_email_messages', {
  id: uuid('id'),
  gmailMessageId: col('gmail_message_id', 'text'),
  gmailThreadId: col('gmail_thread_id', 'text'),
  kind: col('kind', 'text'),
  fromAddress: col('from_address', 'text'),
  fromHeader: col('from_header', 'text'),
  toAddress: col('to_address', 'text'),
  subject: col('subject', 'text'),
  bodyText: col('body_text', 'text'),
  rfcMessageId: nullable('rfc_message_id', 'text'),
  referencesHeader: nullable('references_header', 'text'),
  replyTo: nullable('reply_to', 'text'),
  dmarc: col('dmarc', 'text'),
  status: col('status', 'text'),
  attempts: col('attempts', 'int'),
  lastError: nullable('last_error', 'text'),
  claimedAt: nullable('claimed_at', 'timestamp'),
  caseId: nullable('case_id', 'text'),
  caseMessageId: nullable('case_message_id', 'text'),
  receivedAt: col('received_at', 'timestamp'),
  createdAt: col('created_at', 'timestamp'),
})

export const gmailSends = defineTable<GmailSend>('gmail_sends', {
  id: uuid('id'),
  sendKey: col('send_key', 'text'),
  caseId: col('case_id', 'text'),
  gmailThreadId: col('gmail_thread_id', 'text'),
  toAddress: col('to_address', 'text'),
  status: col('status', 'text'),
  gmailMessageId: nullable('gmail_message_id', 'text'),
  caseMessageId: nullable('case_message_id', 'text'),
  error: nullable('error', 'text'),
  createdAt: col('created_at', 'timestamp'),
  sentAt: nullable('sent_at', 'timestamp'),
})

export const supportCases = defineTable<SupportCase>('support_cases', {
  id: uuid('id'),
  channel: col('channel', 'text'),
  status: col('status', 'text'),
  patientEmail: col('patient_email', 'text'),
  submissionId: nullable('submission_id', 'text'),
  draftSubject: nullable('draft_subject', 'text'),
  draftBody: nullable('draft_body', 'text'),
  draftedAt: nullable('drafted_at', 'timestamp'),
  draftTemplateId: nullable('draft_template_id', 'text'),
  closedAt: nullable('closed_at', 'timestamp'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const supportCaseMessages = defineTable<SupportCaseMessage>('support_case_messages', {
  id: uuid('id'),
  caseId: col('case_id', 'text'),
  direction: col('direction', 'text'),
  from: col('from', 'text'),
  subject: col('subject', 'text'),
  body: col('body', 'text'),
  sentAt: col('sent_at', 'timestamp'),
  outcome: nullableJson('outcome'),
  writtenBy: nullable('written_by', 'text'),
  templateId: nullable('template_id', 'text'),
  createdAt: col('created_at', 'timestamp'),
})

export const changeRequests = defineTable<ChangeRequest>('change_requests', {
  id: uuid('id'),
  caseId: col('case_id', 'text'),
  submissionId: nullable('submission_id', 'text'),
  kind: col('kind', 'text'),
  proposed: jsonCol('proposed'),
  summary: col('summary', 'text'),
  reason: col('reason', 'text'),
  status: col('status', 'text'),
  decidedBy: nullable('decided_by', 'text'),
  decidedAt: nullable('decided_at', 'timestamp'),
  createdAt: col('created_at', 'timestamp'),
})

export const knowledgeGaps = defineTable<KnowledgeGap>('knowledge_gaps', {
  id: uuid('id'),
  caseId: col('case_id', 'text'),
  question: col('question', 'text'),
  resolvedBy: nullable('resolved_by', 'text'),
  resolvedAt: nullable('resolved_at', 'timestamp'),
  knowledgeEntryId: nullable('knowledge_entry_id', 'text'),
  createdAt: col('created_at', 'timestamp'),
})

export const knowledgeEntries = defineTable<KnowledgeEntryRow>('knowledge_entries', {
  id: uuid('id'),
  question: col('question', 'text'),
  answer: col('answer', 'text'),
  enabled: col('enabled', 'bool'),
  createdBy: col('created_by', 'text'),
  createdAt: col('created_at', 'timestamp'),
  updatedAt: col('updated_at', 'timestamp'),
})

export const agentReplyFlags = defineTable<AgentReplyFlag>('agent_reply_flags', {
  id: uuid('id'),
  caseId: col('case_id', 'text'),
  messageId: nullable('message_id', 'text'),
  replyBody: nullable('reply_body', 'text'),
  tag: nullable('tag', 'text'),
  templateId: nullable('template_id', 'text'),
  reason: col('reason', 'text'),
  note: col('note', 'text'),
  suggestedBody: nullable('suggested_body', 'text'),
  flaggedBy: col('flagged_by', 'text'),
  createdAt: col('created_at', 'timestamp'),
})

export const emailAgentPause = defineTable<EmailAgentPause>('email_agent_pause', {
  id: col('id', 'bool'),
  paused: col('paused', 'bool'),
  setBy: col('set_by', 'text'),
  setAt: col('set_at', 'timestamp'),
})

export const patientReminderStart = defineTable<PatientReminderStart>('patient_reminder_start', {
  id: col('id', 'bool'),
  since: col('since', 'timestamp'),
})

export const patientReminders = defineTable<PatientReminder>('patient_reminders', {
  id: uuid('id'),
  questionId: col('question_id', 'text'),
  askedAt: col('asked_at', 'timestamp'),
  step: col('step', 'int'),
  claimedAt: col('claimed_at', 'timestamp'),
})

export const replacedDrafts = defineTable<ReplacedDraft>('replaced_drafts', {
  id: uuid('id'),
  caseId: col('case_id', 'text'),
  subject: col('subject', 'text'),
  body: col('body', 'text'),
  templateId: nullable('template_id', 'text'),
  draftedAt: col('drafted_at', 'timestamp'),
  replacedAt: col('replaced_at', 'timestamp'),
  reason: col('reason', 'text'),
  replacedBy: nullable('replaced_by', 'text'),
})

export const closeLinks = defineTable<CloseLink>('close_links', {
  id: uuid('id'),
  sourceChannel: col('source_channel', 'text'),
  sourceId: col('source_id', 'text'),
  sourceClosedAt: col('source_closed_at', 'timestamp'),
  targetId: nullable('target_id', 'text'),
  outcome: col('outcome', 'text'),
  matchedOn: nullable('matched_on', 'text'),
  sameRequest: nullable('same_request', 'int'),
  createdAt: col('created_at', 'timestamp'),
})

export const voiceCalls = defineTable<VoiceCall>('voice_calls', {
  id: uuid('id'),
  sessionId: col('session_id', 'text'),
  callerPhone: nullable('caller_phone', 'text'),
  startedAt: col('started_at', 'timestamp'),
  endedAt: col('ended_at', 'timestamp'),
  transcript: jsonCol('transcript'),
  createdAt: col('created_at', 'timestamp'),
})

export const tables = {
  users,
  accounts,
  sessions,
  verifications,
  funnelSteps,
  temporarySubmissions,
  submissions,
  smsPhoneStates,
  smsOfflineNotices,
  smsOfflineNoticePause,
  smsMessages,
  smsSupportTickets,
  smsSupportJobs,
  telnyxWebhookEvents,
  resendWebhookEvents,
  noteVerifications,
  agentThreads,
  patientFlags,
  gmailSync,
  supportEmailMessages,
  gmailSends,
  supportCases,
  supportCaseMessages,
  changeRequests,
  knowledgeGaps,
  knowledgeEntries,
  agentReplyFlags,
  emailAgentPause,
  patientReminderStart,
  patientReminders,
  replacedDrafts,
  closeLinks,
  voiceCalls,
}
