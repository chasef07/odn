'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { StatusBadge } from '@/components/admin/StatusBadge'
import { PatientHistoryPopup } from '@/components/admin/PatientHistoryPopup'
import { MaybeReasonDialog } from '@/components/admin/MaybeReasonDialog'
import { SelectDenialDialog } from '@/components/admin/SelectDenialDialog'
import { RemoveGuardianModeControl } from '@/components/admin/RemoveGuardianModeControl'
import { AfterVisitSummaryButton } from '@/components/admin/AfterVisitSummaryButton'
import { freeTextAnswers } from '@/lib/after-visit-summary'
import { AVAILABLE_STATES, ABSENCE_REASONS, NOTE_PURPOSES } from '@/lib/form-constants'
import {
  formatInstantET,
  inclusiveDayCount,
  instantOf,
  parseDateOnly,
  todayET,
  utcDateFromDateOnly,
} from '@/lib/dates'
import { DATES_EXCEED_ALLOWED_RANGE_REASON } from '@/lib/maybe-reasons'
import { updateSubmission } from '@/app/admin/_actions/edits'
import { AmazonFormAnswer } from '@/components/admin/AmazonFormAnswer'
import { needsAmazonAnswer, wantsAmazonForm } from '@/lib/amazon-form'
import { ApprovalEmailSelect } from '@/components/admin/ApprovalEmailSelect'
import { STANDARD_APPROVAL_EMAIL, type ApprovalEmailChoice } from '@/lib/approval-emails'
import { approveSubmission, reApproveSubmission } from '@/app/admin/_actions/approve'
import { denySubmission } from '@/app/admin/_actions/deny'
import { changeSubmissionStatus } from '@/app/admin/_actions/change-status'
import { type FormattedSubmission } from '@/app/admin/_actions/search'
import { type MaybeSubmissionInput } from '@/app/admin/_actions/maybe'
import { createSupportTicketFromSubmission } from '@/app/admin/support/_actions/tickets'
import { smsStatusLabel } from '@/lib/sms-status'
import { SubmissionStatus, type DenialChoice } from '@/db/types'
import { DATE_LIMITS } from '@/lib/validation-constants'
import { formatDenialReason } from '@/lib/admin-utils'
import {
  absenceReasonAnswer,
  insuranceClaimAnswer,
  notePurposeAnswer,
  symptomAnswers,
} from '@/lib/intake-answers'

interface SearchSubmissionDetailProps {
  submission: FormattedSubmission
}

function dayInput(value: string): Date | null {
  const day = parseDateOnly(value)
  return day && day >= DATE_LIMITS.EARLIEST_DAY ? utcDateFromDateOnly(day) : null
}

type SmsMessageForDisplay = FormattedSubmission['smsMessages'][number]

function formatSmsLabel(value: string): string {
  if (value === 'SUPPORT_CSR_ALERT') return 'Support Admin Alert'

  return value
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
}

function getSmsStatusLabel(message: SmsMessageForDisplay): string {
  const normalized = (message.providerStatus || '').toLowerCase().replace(/[\s-]+/g, '_')
  const direction = message.direction.toLowerCase()

  if (direction === 'inbound') return normalized ? formatSmsLabel(normalized) : 'Received'
  if (normalized) return smsStatusLabel(normalized)
  if (message.sentAt) return 'Sent'
  return 'Queued'
}

function getSmsStatusClass(message: SmsMessageForDisplay): string {
  const label = getSmsStatusLabel(message).toLowerCase()

  if (label === 'failed') return 'border-red-200 bg-red-50 text-red-700'
  if (label === 'delivered' || label === 'received') {
    return 'border-green-200 bg-green-50 text-green-700'
  }
  if (label === 'sent') return 'border-blue-200 bg-blue-50 text-blue-700'
  return 'border-gray-200 bg-gray-50 text-gray-700'
}

function getSmsError(message: SmsMessageForDisplay): string {
  const errorText = [message.errorCode, message.errorMessage].filter(Boolean).join(': ')
  const compact = errorText.replace(/\s+/g, ' ').trim()

  if (!compact) return 'N/A'
  return compact.length > 160 ? `${compact.slice(0, 157)}...` : compact
}

export function SearchSubmissionDetail({ submission }: SearchSubmissionDetailProps) {
  const router = useRouter()
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [isGuardianRemovalPending, setIsGuardianRemovalPending] = useState(false)
  const [isSupportTicketPending, setIsSupportTicketPending] = useState(false)
  const isActionDisabled = isLoading || isGuardianRemovalPending || isSupportTicketPending

  const [showApprovalDialog, setShowApprovalDialog] = useState(false)
  const [showDenialDialog, setShowDenialDialog] = useState(false)
  const [showMaybeDialog, setShowMaybeDialog] = useState(false)
  const [showManualDialog, setShowManualDialog] = useState(false)
  const [maybeError, setMaybeError] = useState<string | null>(null)

  const [patientFirstName, setPatientFirstName] = useState(submission.patientFirstName)
  const [patientLastName, setPatientLastName] = useState(submission.patientLastName)
  const [patientDateOfBirth, setPatientDateOfBirth] = useState(
    submission.patientDateOfBirth as string
  )
  const [guardianFirstName, setGuardianFirstName] = useState(submission.guardianFirstName || '')
  const [guardianLastName, setGuardianLastName] = useState(submission.guardianLastName || '')
  const [guardianDateOfBirth, setGuardianDateOfBirth] = useState(
    (submission.guardianDateOfBirth as string | null) || ''
  )
  const [recipient, setRecipient] = useState(submission.recipient)
  const [isAddingGuardian, setIsAddingGuardian] = useState(false)
  const showGuardianInformation =
    isAddingGuardian ||
    Boolean(guardianFirstName || guardianLastName) ||
    recipient === 'someone_else'
  const [email, setEmail] = useState(submission.email)
  const [phone, setPhone] = useState(submission.phone)
  const [state, setState] = useState(submission.state)
  const [notePurpose, setNotePurpose] = useState(submission.notePurpose)
  const [otherNotePurpose, setOtherNotePurpose] = useState(submission.otherNotePurpose || '')
  const [firstDayOff, setFirstDayOff] = useState(submission.firstDayOff as string)
  const [lastDayOff, setLastDayOff] = useState(submission.lastDayOff as string)
  const [absenceReason, setAbsenceReason] = useState(submission.absenceReason)
  const [otherAbsenceReason, setOtherAbsenceReason] = useState(submission.otherAbsenceReason || '')
  const [symptoms, setSymptoms] = useState<string[]>(
    Array.isArray(submission.symptoms) ? (submission.symptoms as string[]) : []
  )
  const [otherSymptomText, setOtherSymptomText] = useState(submission.otherSymptomText || '')
  const [additionalInformation, setAdditionalInformation] = useState(
    submission.additionalInformation || ''
  )

  const [evaluationDate, setEvaluationDate] = useState<string>(todayET())

  const [diagnosis, setDiagnosis] = useState('')

  const [withRestrictions, setWithRestrictions] = useState(false)
  const [emailChoice, setEmailChoice] = useState<ApprovalEmailChoice>(STANDARD_APPROVAL_EMAIL)
  const [amazonFormCondition, setAmazonFormCondition] = useState('')
  const editedFirstDay = parseDateOnly(firstDayOff)
  const editedLastDay = parseDateOnly(lastDayOff)
  const suggestedMaybeReason =
    editedFirstDay && editedLastDay && inclusiveDayCount(editedFirstDay, editedLastDay) > 7
      ? DATES_EXCEED_ALLOWED_RANGE_REASON
      : undefined
  const latestNoteVerification = submission.noteVerifications[0]

  const handleGuardianRemoved = () => {
    setRecipient('myself')
    setGuardianFirstName('')
    setGuardianLastName('')
    setGuardianDateOfBirth('')
  }

  const handleCancelEdit = () => {
    if (isAddingGuardian) {
      setIsAddingGuardian(false)
      setGuardianFirstName('')
      setGuardianLastName('')
      setGuardianDateOfBirth('')
    }
    setIsEditing(false)
  }

  const handleSave = async () => {
    setIsLoading(true)
    setError(null)
    setSuccess(null)

    const savedDateOfBirth = dayInput(patientDateOfBirth)
    const savedGuardianDateOfBirth = guardianDateOfBirth ? dayInput(guardianDateOfBirth) : null
    const savedFirstDayOff = dayInput(firstDayOff)
    const savedLastDayOff = dayInput(lastDayOff)
    if (
      !savedDateOfBirth ||
      !savedFirstDayOff ||
      !savedLastDayOff ||
      (guardianDateOfBirth && !savedGuardianDateOfBirth)
    ) {
      setError('Enter every date as a real calendar day, 1900 or later.')
      setIsLoading(false)
      return
    }

    try {
      const result = await updateSubmission(submission.id, {
        patientFirstName,
        patientLastName,
        patientDateOfBirth: savedDateOfBirth,
        ...(isAddingGuardian && { recipient: 'someone_else' as const }),
        guardianFirstName: guardianFirstName || null,
        guardianLastName: guardianLastName || null,
        guardianDateOfBirth: savedGuardianDateOfBirth,
        email,
        phone,
        state,
        notePurpose,
        otherNotePurpose: otherNotePurpose || null,
        firstDayOff: savedFirstDayOff,
        lastDayOff: savedLastDayOff,
        absenceReason,
        otherAbsenceReason: otherAbsenceReason || null,
        symptoms,
        otherSymptomText: otherSymptomText || null,
        additionalInformation: additionalInformation || null,
      })

      if (result.success) {
        setSuccess('Changes saved successfully!')
        if (isAddingGuardian) {
          setRecipient('someone_else')
          setIsAddingGuardian(false)
        }
        setIsEditing(false)
        router.refresh()
      } else {
        setError(result.error || 'Failed to save changes')
      }
    } catch {
      setError('An unexpected error occurred')
    } finally {
      setIsLoading(false)
    }
  }

  const handleApprove = async () => {
    setIsLoading(true)
    setError(null)

    try {
      const isReApproval = submission.status === SubmissionStatus.APPROVED
      const result = isReApproval
        ? await reApproveSubmission(
            submission.id,
            evaluationDate,
            diagnosis || undefined,
            withRestrictions,
            emailChoice,
            amazonFormCondition
          )
        : await approveSubmission(
            submission.id,
            evaluationDate,
            diagnosis || undefined,
            withRestrictions,
            emailChoice,
            amazonFormCondition
          )

      if (result.success) {
        setShowApprovalDialog(false)
        setSuccess(
          result.warning ||
            (isReApproval
              ? 'Submission re-approved successfully!'
              : 'Submission approved successfully!')
        )
        router.refresh()
      } else {
        setError(result.error || 'Failed to approve')
      }
    } catch {
      setError('An unexpected error occurred')
    } finally {
      setIsLoading(false)
    }
  }

  const handleDeny = async (denial: DenialChoice) => {
    setIsLoading(true)
    setError(null)

    try {
      const result =
        submission.status === SubmissionStatus.APPROVED
          ? await changeSubmissionStatus(submission.id, SubmissionStatus.DENIED, denial)
          : await denySubmission(submission.id, denial)

      if (result.success) {
        setShowDenialDialog(false)
        setSuccess(result.warning || 'Submission denied successfully!')
        router.refresh()
      } else {
        setError(result.error || 'Failed to deny')
      }
    } catch {
      setError('An unexpected error occurred')
    } finally {
      setIsLoading(false)
    }
  }

  const handleMaybe = async (input: MaybeSubmissionInput) => {
    setIsLoading(true)
    setMaybeError(null)

    try {
      const result = await changeSubmissionStatus(
        submission.id,
        SubmissionStatus.MAYBE,
        undefined,
        input
      )

      if (result.success) {
        setShowMaybeDialog(false)
        setSuccess(result.warning || 'Submission marked as Maybe!')
        router.refresh()
      } else {
        setMaybeError(result.error || 'Failed to mark as maybe')
      }
    } catch {
      setMaybeError('An unexpected error occurred')
    } finally {
      setIsLoading(false)
    }
  }

  const handleManual = async () => {
    setIsLoading(true)
    setError(null)

    try {
      const result = await changeSubmissionStatus(submission.id, SubmissionStatus.MANUAL)

      if (result.success) {
        setShowManualDialog(false)
        setSuccess('Submission marked as Manual!')
        router.refresh()
      } else {
        setError(result.error || 'Failed to mark as manual')
      }
    } catch {
      setError('An unexpected error occurred')
    } finally {
      setIsLoading(false)
    }
  }

  const handleCopyVerificationUrl = async () => {
    if (!latestNoteVerification) return

    await navigator.clipboard.writeText(latestNoteVerification.verificationUrl)
    setSuccess('Verification URL copied.')
  }

  const handleOpenSupportTicket = async () => {
    setIsSupportTicketPending(true)
    setError(null)
    setSuccess(null)

    try {
      const result = await createSupportTicketFromSubmission(submission.id)
      if (result.success) {
        router.push(`/admin/support/${result.ticketId}`)
      } else {
        setError(result.error || 'Failed to open support ticket')
      }
    } catch {
      setError('An unexpected error occurred')
    } finally {
      setIsSupportTicketPending(false)
    }
  }

  const formatDateTime = (date: Date | null) => {
    if (!date) return 'N/A'
    return formatInstantET(instantOf(date))
  }

  const showApproveButton = true
  const showDenyButton = submission.status !== SubmissionStatus.DENIED
  const showMaybeButton = submission.status !== SubmissionStatus.MAYBE
  const showManualButton = submission.status !== SubmissionStatus.MANUAL
  const showAfterVisitSummaryButton =
    submission.status === SubmissionStatus.APPROVED || submission.status === SubmissionStatus.DENIED

  const approveButtonText =
    submission.status === SubmissionStatus.APPROVED ? 'Re-Approve' : 'Approve'
  const approveDialogTitle =
    submission.status === SubmissionStatus.APPROVED
      ? 'Re-Approve Submission?'
      : 'Approve Submission?'
  const approveDialogDescription =
    submission.status === SubmissionStatus.APPROVED
      ? "This will generate a NEW doctor's note PDF and send a NEW email to the patient. Use this if you made edits that need to be reflected in the note."
      : "This will generate a doctor's note PDF and send it to the patient via email."
  const smsMessages = submission.smsMessages ?? []
  const smsConsentLabel = submission.smsOptOutAt
    ? 'Opted out'
    : submission.smsOptIn
      ? 'Opted in'
      : 'Not opted in'
  const smsConsentClass = submission.smsOptOutAt
    ? 'border-red-200 bg-red-50 text-red-700'
    : submission.smsOptIn
      ? 'border-green-200 bg-green-50 text-green-700'
      : 'border-gray-200 bg-gray-50 text-gray-700'

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-gray-500">Current Status:</span>
            <StatusBadge status={submission.status} size="md" />
          </div>
          <div className="flex flex-wrap gap-2">
            {showApproveButton && (
              <Button
                onClick={() => {
                  setEmailChoice(STANDARD_APPROVAL_EMAIL)
                  setAmazonFormCondition(submission.amazonFormCondition ?? '')
                  setShowApprovalDialog(true)
                }}
                disabled={isActionDisabled}
                className="h-10 bg-green-600 hover:bg-green-700 sm:h-8"
                size="sm"
              >
                {approveButtonText}
              </Button>
            )}
            {showDenyButton && (
              <Button
                onClick={() => setShowDenialDialog(true)}
                disabled={isActionDisabled}
                variant="destructive"
                size="sm"
                className="h-10 sm:h-8"
              >
                Deny
              </Button>
            )}
            {showMaybeButton && (
              <Button
                onClick={() => {
                  setMaybeError(null)
                  setShowMaybeDialog(true)
                }}
                disabled={isActionDisabled}
                variant="outline"
                size="sm"
                className="h-10 border-yellow-500 text-yellow-700 hover:bg-yellow-50 sm:h-8"
              >
                Maybe
              </Button>
            )}
            {showManualButton && (
              <Button
                onClick={() => setShowManualDialog(true)}
                disabled={isActionDisabled}
                variant="outline"
                size="sm"
                className="h-10 border-purple-500 text-purple-700 hover:bg-purple-50 sm:h-8"
              >
                Manual
              </Button>
            )}
            <Button
              onClick={handleOpenSupportTicket}
              disabled={isActionDisabled}
              variant="outline"
              size="sm"
              className="h-10 sm:h-8"
            >
              {isSupportTicketPending ? 'Opening...' : 'Support Ticket'}
            </Button>
            {showAfterVisitSummaryButton && (
              <AfterVisitSummaryButton
                submissionId={submission.id}
                freeTextAnswers={freeTextAnswers(submission)}
                disabled={isActionDisabled}
              />
            )}
          </div>

          <RemoveGuardianModeControl
            submissionId={submission.id}
            patientDateOfBirth={submission.patientDateOfBirth}
            recipient={recipient}
            guardianFirstName={guardianFirstName}
            guardianLastName={guardianLastName}
            guardianDateOfBirth={guardianDateOfBirth || null}
            disabled={isActionDisabled}
            onPendingChange={setIsGuardianRemovalPending}
            onRemoved={handleGuardianRemoved}
          />
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-green-200 bg-green-50 p-4">
          <p className="text-sm text-green-600">{success}</p>
        </div>
      )}

      <div className="flex justify-end">
        {!isEditing ? (
          <Button onClick={() => setIsEditing(true)} variant="outline">
            Edit Fields
          </Button>
        ) : (
          <div className="flex gap-2">
            <Button onClick={handleCancelEdit} variant="outline" disabled={isLoading}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={isLoading}>
              {isLoading ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        )}
      </div>

      <div className="space-y-6 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-gray-900">Patient Information</h2>
            <PatientHistoryPopup
              patientFirstName={submission.patientFirstName}
              patientLastName={submission.patientLastName}
              patientDateOfBirth={submission.patientDateOfBirth}
              email={submission.email}
              currentSubmissionId={submission.id}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2">
              <Label>First Name</Label>
              {isEditing ? (
                <Input
                  value={patientFirstName}
                  onChange={(e) => setPatientFirstName(e.target.value)}
                  disabled={isLoading}
                />
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">{patientFirstName}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Last Name</Label>
              {isEditing ? (
                <Input
                  value={patientLastName}
                  onChange={(e) => setPatientLastName(e.target.value)}
                  disabled={isLoading}
                />
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">{patientLastName}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Date of Birth</Label>
              {isEditing ? (
                <Input
                  type="date"
                  min={DATE_LIMITS.EARLIEST_DAY}
                  value={patientDateOfBirth}
                  onChange={(e) => setPatientDateOfBirth(e.target.value)}
                  disabled={isLoading}
                />
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">{patientDateOfBirth}</p>
              )}
            </div>
          </div>
        </div>

        {!showGuardianInformation && isEditing && (
          <div className="border-t pt-6">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsAddingGuardian(true)}
              disabled={isLoading}
            >
              Add guardian
            </Button>
          </div>
        )}

        {showGuardianInformation && (
          <div className="space-y-4 border-t pt-6">
            <h2 className="text-lg font-semibold text-gray-900">Guardian Information</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2">
                <Label>First Name</Label>
                {isEditing ? (
                  <Input
                    value={guardianFirstName}
                    onChange={(e) => setGuardianFirstName(e.target.value)}
                    disabled={isLoading}
                  />
                ) : (
                  <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
                    {guardianFirstName || 'N/A'}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label>Last Name</Label>
                {isEditing ? (
                  <Input
                    value={guardianLastName}
                    onChange={(e) => setGuardianLastName(e.target.value)}
                    disabled={isLoading}
                  />
                ) : (
                  <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
                    {guardianLastName || 'N/A'}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label>Date of Birth</Label>
                {isEditing ? (
                  <Input
                    type="date"
                    min={DATE_LIMITS.EARLIEST_DAY}
                    value={guardianDateOfBirth}
                    onChange={(e) => setGuardianDateOfBirth(e.target.value)}
                    disabled={isLoading}
                  />
                ) : (
                  <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
                    {guardianDateOfBirth || 'N/A'}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="space-y-4 border-t pt-6">
          <h2 className="text-lg font-semibold text-gray-900">Contact Information</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Email</Label>
              {isEditing ? (
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={isLoading}
                />
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm break-all">
                  <a href={`mailto:${email}`} className="text-blue-600 hover:underline">
                    {email}
                  </a>
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Phone</Label>
              {isEditing ? (
                <Input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  disabled={isLoading}
                />
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">{phone}</p>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-4 border-t pt-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-lg font-semibold text-gray-900">SMS Log</h2>
            <span
              className={`inline-flex w-fit rounded-full border px-2.5 py-1 text-xs font-medium ${smsConsentClass}`}
            >
              {smsConsentLabel}
            </span>
          </div>

          {submission.smsOptOutAt && (
            <p className="text-sm text-gray-600">
              Opted out {formatDateTime(submission.smsOptOutAt)}.
            </p>
          )}

          {smsMessages.length === 0 ? (
            <p className="rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-600">
              No SMS messages yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-gray-200">
              <table className="min-w-full divide-y divide-gray-200 text-sm">
                <thead className="bg-gray-50 text-left text-xs font-medium text-gray-500 uppercase">
                  <tr>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Direction</th>
                    <th className="px-3 py-2">Sent/Received</th>
                    <th className="px-3 py-2">Finalized</th>
                    <th className="px-3 py-2">Provider Status</th>
                    <th className="px-3 py-2">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {smsMessages.map((message) => {
                    const eventTime =
                      message.direction.toLowerCase() === 'inbound'
                        ? message.receivedAt
                        : message.sentAt
                    const statusLabel = getSmsStatusLabel(message)
                    const providerStatus = message.providerStatus?.trim()
                    const showRawProviderStatus =
                      providerStatus && providerStatus.toLowerCase() !== statusLabel.toLowerCase()

                    return (
                      <tr key={message.id}>
                        <td className="px-3 py-2 font-medium whitespace-nowrap text-gray-900">
                          {formatSmsLabel(message.type)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-gray-700">
                          {formatSmsLabel(message.direction)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-gray-700">
                          {formatDateTime(eventTime || message.createdAt)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-gray-700">
                          {formatDateTime(message.finalizedAt)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${getSmsStatusClass(message)}`}
                          >
                            {statusLabel}
                          </span>
                          {showRawProviderStatus && (
                            <span className="ml-2 font-mono text-xs text-gray-500">
                              {providerStatus}
                            </span>
                          )}
                        </td>
                        <td className="max-w-[18rem] px-3 py-2 break-words text-gray-700">
                          {getSmsError(message)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-4 border-t pt-6">
          <h2 className="text-lg font-semibold text-gray-900">Note Details</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>State</Label>
              {isEditing ? (
                <Select value={state} onValueChange={setState} disabled={isLoading}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {AVAILABLE_STATES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">{state}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Note Purpose</Label>
              {isEditing ? (
                <Select value={notePurpose} onValueChange={setNotePurpose} disabled={isLoading}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(NOTE_PURPOSES).map(([value, { label }]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
                  {notePurposeAnswer(notePurpose, otherNotePurpose)}
                </p>
              )}
            </div>
            {wantsAmazonForm({ ...submission, notePurpose }) && (
              <div className="space-y-2">
                <Label>Amazon form</Label>
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">Requested</p>
              </div>
            )}
            {notePurpose === 'travel' && submission.travelInsuranceClaim && (
              <div className="space-y-2">
                <Label>Insurance claim</Label>
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
                  {insuranceClaimAnswer(submission.travelInsuranceClaim)}
                </p>
              </div>
            )}
            {isEditing && notePurpose === 'other' && (
              <div className="space-y-2 sm:col-span-2">
                <Label>Other Purpose</Label>
                <Input
                  value={otherNotePurpose}
                  onChange={(e) => setOtherNotePurpose(e.target.value)}
                  disabled={isLoading}
                />
              </div>
            )}
            <div className="space-y-2 sm:col-span-2">
              <Label>Evaluation Date (for PDF)</Label>
              <Input
                type="date"
                min={DATE_LIMITS.EARLIEST_DAY}
                value={evaluationDate}
                onChange={(e) => setEvaluationDate(e.target.value)}
                disabled={isLoading}
              />
              <p className="text-muted-foreground text-xs">
                This date appears as &quot;Date Issued&quot; on the PDF. Not stored in database.
              </p>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Diagnosis (optional)</Label>
              <Textarea
                value={diagnosis}
                onChange={(e) => setDiagnosis(e.target.value)}
                placeholder=""
                rows={2}
                disabled={isLoading}
              />
              <p className="text-muted-foreground text-xs">
                Appears after &quot;due to a medical condition&quot; on the PDF. Leave blank for
                default text. Not stored in database.
              </p>
            </div>
            <div className="flex items-center gap-2 sm:col-span-2">
              <Switch
                id="restrictions-toggle"
                checked={withRestrictions}
                onCheckedChange={setWithRestrictions}
                disabled={isLoading}
              />
              <Label htmlFor="restrictions-toggle" className="text-sm">
                Include &quot;with no restrictions&quot; in PDF
              </Label>
            </div>
          </div>
        </div>

        <div className="space-y-4 border-t pt-6">
          <h2 className="text-lg font-semibold text-gray-900">Absence Dates</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>First Day Off</Label>
              {isEditing ? (
                <Input
                  type="date"
                  min={DATE_LIMITS.EARLIEST_DAY}
                  value={firstDayOff}
                  onChange={(e) => setFirstDayOff(e.target.value)}
                  disabled={isLoading}
                />
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">{firstDayOff}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Last Day Off</Label>
              {isEditing ? (
                <Input
                  type="date"
                  min={DATE_LIMITS.EARLIEST_DAY}
                  value={lastDayOff}
                  onChange={(e) => setLastDayOff(e.target.value)}
                  disabled={isLoading}
                />
              ) : (
                <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">{lastDayOff}</p>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-4 border-t pt-6">
          <h2 className="text-lg font-semibold text-gray-900">Absence Reason</h2>
          <div className="space-y-2">
            <Label>Reason</Label>
            {isEditing ? (
              <Select value={absenceReason} onValueChange={setAbsenceReason} disabled={isLoading}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ABSENCE_REASONS.map((reason) => (
                    <SelectItem key={reason} value={reason}>
                      {reason}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
                {absenceReasonAnswer(absenceReason, otherAbsenceReason)}
              </p>
            )}
          </div>
          {absenceReason === "Doctor's appointment" && submission.appointmentType && (
            <div className="space-y-2">
              <Label>Appointment type</Label>
              <p className="rounded-md bg-gray-50 px-3 py-2 text-sm break-words">
                {submission.appointmentType}
              </p>
            </div>
          )}
          {absenceReason === 'Accident or injury' && submission.injuryBodyPart && (
            <div className="space-y-2">
              <Label>Injured body part</Label>
              <p className="rounded-md bg-gray-50 px-3 py-2 text-sm break-words">
                {submission.injuryBodyPart}
              </p>
            </div>
          )}
          {absenceReason === 'Taking care of someone' && submission.caregiverMedicalIssue && (
            <div className="space-y-2">
              <Label>Care recipient&apos;s medical issue</Label>
              <p className="rounded-md bg-gray-50 px-3 py-2 text-sm break-words">
                {submission.caregiverMedicalIssue}
              </p>
            </div>
          )}
          {isEditing && absenceReason === 'Other' && (
            <div className="space-y-2">
              <Label>Other Reason</Label>
              <Input
                value={otherAbsenceReason}
                onChange={(e) => setOtherAbsenceReason(e.target.value)}
                disabled={isLoading}
              />
            </div>
          )}
        </div>

        <div className="space-y-4 border-t pt-6">
          <h2 className="text-lg font-semibold text-gray-900">Symptoms</h2>
          <div className="space-y-2">
            <Label>Symptoms (comma-separated)</Label>
            {isEditing ? (
              <Input
                value={symptoms.join(', ')}
                onChange={(e) =>
                  setSymptoms(
                    e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
                  )
                }
                disabled={isLoading}
                placeholder="e.g., Fever, Cough, Headache"
              />
            ) : (
              <p className="rounded-md bg-gray-50 px-3 py-2 text-sm">
                {symptoms.length > 0
                  ? symptomAnswers(symptoms, otherSymptomText).join(', ')
                  : 'None specified'}
              </p>
            )}
          </div>
          {isEditing && symptoms.includes('Other') && (
            <div className="space-y-2">
              <Label>Other Symptom</Label>
              <Input
                value={otherSymptomText}
                onChange={(e) => setOtherSymptomText(e.target.value)}
                disabled={isLoading}
              />
            </div>
          )}
        </div>

        <div className="space-y-4 border-t pt-6">
          <h2 className="text-lg font-semibold text-gray-900">Additional Information</h2>
          <div className="space-y-2">
            {isEditing ? (
              <Textarea
                value={additionalInformation}
                onChange={(e) => setAdditionalInformation(e.target.value)}
                disabled={isLoading}
                rows={4}
                placeholder="Any additional information..."
              />
            ) : (
              <p className="min-h-[60px] rounded-md bg-gray-50 px-3 py-2 text-sm whitespace-pre-wrap">
                {additionalInformation || 'None'}
              </p>
            )}
          </div>
        </div>
      </div>

      {latestNoteVerification && (
        <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-lg font-semibold text-gray-900">Note Verification</h2>
            <Button onClick={handleCopyVerificationUrl} variant="outline" size="sm">
              Copy URL
            </Button>
          </div>
          <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="font-medium text-gray-500">Medical Record #</dt>
              <dd className="mt-1 font-mono break-all text-gray-900">
                {latestNoteVerification.medicalRecordNumber}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-gray-500">Verification Status</dt>
              <dd className="mt-1 text-gray-900">{latestNoteVerification.status}</dd>
            </div>
            <div>
              <dt className="font-medium text-gray-500">Verification URL</dt>
              <dd className="mt-1 font-mono break-all text-gray-900">
                {latestNoteVerification.verificationUrl}
              </dd>
            </div>
          </dl>
        </div>
      )}

      <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 sm:p-6">
        <h2 className="mb-4 text-lg font-semibold text-gray-900">Submission Details</h2>
        <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="font-medium text-gray-500">Submission ID</dt>
            <dd className="mt-1 font-mono break-all text-gray-900">{submission.id}</dd>
          </div>
          <div>
            <dt className="font-medium text-gray-500">Payment ID</dt>
            <dd className="mt-1 font-mono break-all text-gray-900">
              {submission.stripePaymentIntentId || 'N/A'}
            </dd>
          </div>
          <div>
            <dt className="font-medium text-gray-500">Created</dt>
            <dd className="mt-1 text-gray-900">{formatDateTime(submission.createdAt)}</dd>
          </div>
          <div>
            <dt className="font-medium text-gray-500">Last Updated</dt>
            <dd className="mt-1 text-gray-900">{formatDateTime(submission.updatedAt)}</dd>
          </div>
          <div>
            <dt className="font-medium text-gray-500">Reviewed At</dt>
            <dd className="mt-1 text-gray-900">{formatDateTime(submission.reviewedAt)}</dd>
          </div>
          {submission.denialReason && (
            <div>
              <dt className="font-medium text-gray-500">Denial Reason</dt>
              <dd className="mt-1 text-gray-900">
                {formatDenialReason(submission.denialReason, submission.denialNote)}
              </dd>
            </div>
          )}
          {submission.stripeRefundId && (
            <div>
              <dt className="font-medium text-gray-500">Refund ID</dt>
              <dd className="mt-1 font-mono break-all text-gray-900">
                {submission.stripeRefundId}
              </dd>
            </div>
          )}
        </dl>
      </div>

      <Dialog open={showApprovalDialog} onOpenChange={setShowApprovalDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{approveDialogTitle}</DialogTitle>
            <DialogDescription>{approveDialogDescription}</DialogDescription>
          </DialogHeader>
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <strong>Error:</strong> {error}
            </div>
          )}
          <AmazonFormAnswer
            order={submission}
            value={amazonFormCondition}
            onChange={setAmazonFormCondition}
            disabled={isActionDisabled}
          />
          {submission.status !== SubmissionStatus.MANUAL && (
            <ApprovalEmailSelect
              value={emailChoice}
              onChange={setEmailChoice}
              disabled={isActionDisabled}
            />
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowApprovalDialog(false)}
              disabled={isActionDisabled}
            >
              Cancel
            </Button>
            <Button
              onClick={handleApprove}
              disabled={isActionDisabled || needsAmazonAnswer(submission, amazonFormCondition)}
              className="bg-green-600 hover:bg-green-700"
            >
              {isLoading ? 'Processing...' : `${approveButtonText} & Send PDF`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SelectDenialDialog
        open={showDenialDialog}
        onOpenChange={setShowDenialDialog}
        onConfirm={handleDeny}
        isLoading={isLoading}
        error={error}
        title="Deny Submission?"
        description={
          submission.status === SubmissionStatus.APPROVED && submission.stripeRefundId
            ? 'This submission was already refunded. No additional refund will be processed.'
            : 'This will process a full refund and send a denial notification to the patient.'
        }
        confirmLabel="Deny & Refund"
      />

      <MaybeReasonDialog
        open={showMaybeDialog}
        onOpenChange={setShowMaybeDialog}
        onConfirm={handleMaybe}
        isLoading={isLoading}
        error={maybeError}
        defaultReason={suggestedMaybeReason}
        canSendEmail={submission.status === SubmissionStatus.PENDING_REVIEW}
      />

      <Dialog open={showManualDialog} onOpenChange={setShowManualDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark as Manual?</DialogTitle>
            <DialogDescription>
              This will move the submission to Manual handling. When approved or denied from Manual
              status, no automated emails or refunds will be processed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowManualDialog(false)}
              disabled={isLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={handleManual}
              disabled={isLoading}
              className="border-purple-500 bg-purple-50 text-purple-700 hover:bg-purple-100"
            >
              {isLoading ? 'Processing...' : 'Mark as Manual'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
