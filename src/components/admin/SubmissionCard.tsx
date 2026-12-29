import { wantsAmazonForm } from '@/lib/amazon-form'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { PatientHistoryPopup } from '@/components/admin/PatientHistoryPopup'
import { RemoveGuardianModeControl } from '@/components/admin/RemoveGuardianModeControl'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { Submission } from '@/db/types'
import {
  ageOn,
  dateOnlyFromUtcDate,
  formatDateOnly,
  formatDateOnlyRange,
  formatInstantET,
  inclusiveDayCount,
  instantOf,
  todayUTC,
} from '@/lib/dates'
import { DATE_LIMITS } from '@/lib/validation-constants'
import {
  absenceReasonAnswer,
  insuranceClaimAnswer,
  notePurposeAnswer,
  symptomAnswers,
} from '@/lib/intake-answers'

interface SubmissionCardProps {
  submission: Submission
  currentIndex: number
  totalCount: number
  evaluationDate?: string
  onEvaluationDateChange?: (value: string) => void
  diagnosis?: string
  onDiagnosisChange?: (value: string) => void
  withRestrictions?: boolean
  onWithRestrictionsChange?: (value: boolean) => void
  onGuardianRemovalPendingChange?: (isPending: boolean) => void
  onGuardianRemoved?: () => void
  notePurposeOptions?: { value: string; label: string }[]
  absenceReasonOptions?: string[]
  selectedNotePurpose?: string
  selectedAbsenceReason?: string
  onNotePurposeChange?: (value: string) => void
  onAbsenceReasonChange?: (value: string) => void
  onClassificationSave?: () => void
  classificationError?: string | null
  isClassificationDirty?: boolean
  isClassificationSaving?: boolean
  isClassificationDisabled?: boolean
}

export function SubmissionCard({
  submission,
  currentIndex,
  totalCount,
  evaluationDate,
  onEvaluationDateChange,
  diagnosis,
  onDiagnosisChange,
  withRestrictions,
  onWithRestrictionsChange,
  onGuardianRemovalPendingChange,
  onGuardianRemoved,
  notePurposeOptions,
  absenceReasonOptions,
  selectedNotePurpose,
  selectedAbsenceReason,
  onNotePurposeChange,
  onAbsenceReasonChange,
  onClassificationSave,
  classificationError,
  isClassificationDirty = false,
  isClassificationSaving = false,
  isClassificationDisabled = false,
}: SubmissionCardProps) {
  const today = todayUTC()
  const patientDateOfBirth = dateOnlyFromUtcDate(submission.patientDateOfBirth)
  const guardianDateOfBirth = submission.guardianDateOfBirth
    ? dateOnlyFromUtcDate(submission.guardianDateOfBirth)
    : null
  const firstDayOff = dateOnlyFromUtcDate(submission.firstDayOff)
  const lastDayOff = dateOnlyFromUtcDate(submission.lastDayOff)
  const patientAge = ageOn(patientDateOfBirth, today)
  const dateRange = formatDateOnlyRange(firstDayOff, lastDayOff)
  const dayCount = inclusiveDayCount(firstDayOff, lastDayOff)
  const hasGuardian = submission.recipient === 'someone_else'

  const symptoms = symptomAnswers(submission.symptoms, submission.otherSymptomText)
  const canEditClassification =
    notePurposeOptions &&
    absenceReasonOptions &&
    selectedNotePurpose &&
    selectedAbsenceReason &&
    onNotePurposeChange &&
    onAbsenceReasonChange &&
    onClassificationSave

  return (
    <Card className="mx-auto w-full max-w-2xl">
      <CardHeader className="border-b py-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-semibold">Submission Review</CardTitle>
          <span className="text-muted-foreground text-xs">
            {currentIndex + 1} of {totalCount}
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-2.5 py-3">
        <div className="space-y-1.5">
          <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Patient Information
          </h3>
          <div className="space-y-1 text-sm sm:text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-muted-foreground">Name: </span>
              <span>
                {submission.patientFirstName} {submission.patientLastName}
              </span>
              <PatientHistoryPopup
                patientFirstName={submission.patientFirstName}
                patientLastName={submission.patientLastName}
                patientDateOfBirth={patientDateOfBirth}
                email={submission.email}
                currentSubmissionId={submission.id}
              />
            </div>
            <div>
              <span className="text-muted-foreground">DOB: </span>
              <span>
                {formatDateOnly(patientDateOfBirth)} (Age {patientAge})
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">Email: </span>
              <a
                href={`mailto:${submission.email}`}
                className="break-all text-blue-600 hover:underline"
              >
                {submission.email}
              </a>
            </div>
            <div>
              <span className="text-muted-foreground">Phone: </span>
              <span className="whitespace-nowrap">{submission.phone}</span>
            </div>
            <div>
              <span className="text-muted-foreground">State: </span>
              <span>{submission.state}</span>
            </div>
          </div>
        </div>

        {hasGuardian && submission.guardianFirstName && (
          <div className="space-y-1.5 border-t pt-2">
            <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              Guardian Information
            </h3>
            <div className="space-y-1 text-sm sm:text-xs">
              <div>
                <span className="text-muted-foreground">Name: </span>
                <span>
                  {submission.guardianFirstName} {submission.guardianLastName}
                </span>
              </div>
              {guardianDateOfBirth && (
                <div>
                  <span className="text-muted-foreground">DOB: </span>
                  <span>
                    {formatDateOnly(guardianDateOfBirth)} (Age {ageOn(guardianDateOfBirth, today)})
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        <RemoveGuardianModeControl
          submissionId={submission.id}
          patientDateOfBirth={patientDateOfBirth}
          recipient={submission.recipient}
          guardianFirstName={submission.guardianFirstName}
          guardianLastName={submission.guardianLastName}
          guardianDateOfBirth={guardianDateOfBirth}
          onPendingChange={onGuardianRemovalPendingChange}
          onRemoved={onGuardianRemoved}
        />

        <div className="space-y-1.5 border-t pt-2">
          <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Note Request
          </h3>
          <div className="space-y-1 text-sm break-words sm:text-xs">
            <div>
              <span className="text-muted-foreground">Purpose: </span>
              <span>{notePurposeAnswer(submission.notePurpose, submission.otherNotePurpose)}</span>
            </div>
            {wantsAmazonForm(submission) && (
              <div>
                <span className="text-muted-foreground">Amazon form: </span>
                <span>Requested</span>
              </div>
            )}
            {submission.notePurpose === 'travel' && submission.travelInsuranceClaim && (
              <div>
                <span className="text-muted-foreground">Insurance claim: </span>
                <span>{insuranceClaimAnswer(submission.travelInsuranceClaim)}</span>
              </div>
            )}
            <div>
              <span className="text-muted-foreground">Dates: </span>
              <span>
                {dateRange} ({dayCount} {dayCount === 1 ? 'day' : 'days'})
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">Reason: </span>
              <span>
                {absenceReasonAnswer(submission.absenceReason, submission.otherAbsenceReason)}
              </span>
            </div>
            {submission.absenceReason === "Doctor's appointment" && submission.appointmentType && (
              <div>
                <span className="text-muted-foreground">Appointment type: </span>
                <span className="break-words">{submission.appointmentType}</span>
              </div>
            )}
            {submission.absenceReason === 'Accident or injury' && submission.injuryBodyPart && (
              <div>
                <span className="text-muted-foreground">Injured body part: </span>
                <span className="break-words">{submission.injuryBodyPart}</span>
              </div>
            )}
            {submission.absenceReason === 'Taking care of someone' &&
              submission.caregiverMedicalIssue && (
                <div>
                  <span className="text-muted-foreground">
                    Care recipient&apos;s medical issue:{' '}
                  </span>
                  <span className="break-words">{submission.caregiverMedicalIssue}</span>
                </div>
              )}
            {symptoms.length > 0 && (
              <div>
                <span className="text-muted-foreground">Symptoms: </span>
                <span>{symptoms.join(', ')}</span>
              </div>
            )}
            {submission.additionalInformation && (
              <div>
                <span className="text-muted-foreground">Additional Info: </span>
                <span className="break-words whitespace-pre-wrap italic">
                  {submission.additionalInformation}
                </span>
              </div>
            )}
          </div>
        </div>

        {canEditClassification && (
          <div className="space-y-2 border-t pt-2">
            <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              Correct Classification
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <div className="space-y-1">
                <Label htmlFor="review-note-purpose" className="text-muted-foreground text-xs">
                  Purpose
                </Label>
                <Select
                  value={selectedNotePurpose}
                  onValueChange={onNotePurposeChange}
                  disabled={isClassificationDisabled}
                >
                  <SelectTrigger
                    id="review-note-purpose"
                    className="h-8 max-w-full text-sm sm:text-xs"
                  >
                    <SelectValue placeholder="Purpose" />
                  </SelectTrigger>
                  <SelectContent>
                    {notePurposeOptions.map(({ value, label }) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="review-absence-reason" className="text-muted-foreground text-xs">
                  Reason
                </Label>
                <Select
                  value={selectedAbsenceReason}
                  onValueChange={onAbsenceReasonChange}
                  disabled={isClassificationDisabled}
                >
                  <SelectTrigger
                    id="review-absence-reason"
                    className="h-8 max-w-full text-sm sm:text-xs"
                  >
                    <SelectValue placeholder="Reason" />
                  </SelectTrigger>
                  <SelectContent>
                    {absenceReasonOptions.map((reason) => (
                      <SelectItem key={reason} value={reason}>
                        {reason}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                size="sm"
                className="h-10 sm:h-8"
                onClick={onClassificationSave}
                disabled={isClassificationDisabled || !isClassificationDirty}
              >
                {isClassificationSaving ? 'Saving...' : 'Save'}
              </Button>
            </div>
            {classificationError && (
              <p className="text-xs font-medium text-red-600">{classificationError}</p>
            )}
          </div>
        )}

        {(onEvaluationDateChange || onDiagnosisChange || onWithRestrictionsChange) && (
          <div className="space-y-2 border-t pt-2">
            <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
              PDF Options
            </h3>

            {onEvaluationDateChange && (
              <div className="space-y-1">
                <Label htmlFor="evaluationDate" className="text-muted-foreground text-xs">
                  Evaluation Date
                </Label>
                <Input
                  id="evaluationDate"
                  type="date"
                  min={DATE_LIMITS.EARLIEST_DAY}
                  value={evaluationDate ?? ''}
                  onChange={(e) => onEvaluationDateChange(e.target.value)}
                  className="h-10 text-base sm:h-8 sm:text-sm"
                />
              </div>
            )}

            {onDiagnosisChange && (
              <div className="space-y-1">
                <Label htmlFor="diagnosis" className="text-muted-foreground text-xs">
                  Diagnosis (optional)
                </Label>
                <Textarea
                  id="diagnosis"
                  value={diagnosis ?? ''}
                  onChange={(e) => onDiagnosisChange(e.target.value)}
                  placeholder=""
                  rows={2}
                  className="text-base sm:text-sm"
                />
              </div>
            )}

            {onWithRestrictionsChange && (
              <div className="flex items-center gap-2 pt-1">
                <Switch
                  id="card-restrictions-toggle"
                  checked={withRestrictions ?? false}
                  onCheckedChange={onWithRestrictionsChange}
                />
                <Label
                  htmlFor="card-restrictions-toggle"
                  className="text-muted-foreground text-sm sm:text-xs"
                >
                  Include &quot;with no restrictions&quot; in PDF
                </Label>
              </div>
            )}
          </div>
        )}

        <div className="space-y-1.5 border-t pt-2">
          <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Submitted
          </h3>
          <p className="text-xs">{formatInstantET(instantOf(submission.createdAt))}</p>
        </div>
      </CardContent>
    </Card>
  )
}
