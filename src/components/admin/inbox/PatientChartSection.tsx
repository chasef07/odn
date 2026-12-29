import Link from 'next/link'
import type { ReactNode } from 'react'
import { wantsAmazonForm } from '@/lib/amazon-form'
import { StatusBadge } from '@/components/admin/StatusBadge'
import { refundState } from '@/db/submission-lifecycle'
import type { Submission } from '@/db/types'
import { chartHref } from '@/lib/admin-utils'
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
import { formatDollars } from '@/lib/email-agent/decisions'
import {
  absenceReasonAnswer,
  insuranceClaimAnswer,
  notePurposeAnswer,
  symptomAnswers,
} from '@/lib/intake-answers'

export function PatientChartSection({
  submission,
  issueId = null,
  children,
}: {
  submission: Submission
  issueId?: string | null
  children?: ReactNode
}) {
  const today = todayUTC()
  const patientDob = dateOnlyFromUtcDate(submission.patientDateOfBirth)
  const guardianDob = submission.guardianDateOfBirth
    ? dateOnlyFromUtcDate(submission.guardianDateOfBirth)
    : null
  const firstDayOff = dateOnlyFromUtcDate(submission.firstDayOff)
  const lastDayOff = dateOnlyFromUtcDate(submission.lastDayOff)
  const dayCount = inclusiveDayCount(firstDayOff, lastDayOff)
  const symptoms = symptomAnswers(submission.symptoms, submission.otherSymptomText)
  const hasGuardian =
    submission.recipient === 'someone_else' && Boolean(submission.guardianFirstName)
  const refund = refundState(submission.stripeRefundId)

  return (
    <section aria-label="Patient chart" className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">Patient chart</h2>
          <StatusBadge status={submission.status} size="sm" />
          <span className="text-muted-foreground font-mono text-xs">
            #{submission.id.slice(0, 8).toUpperCase()}
          </span>
        </div>
        <Link href={chartHref(submission.id, issueId)} className="text-xs underline">
          Open full patient chart
        </Link>
      </div>

      <div className="grid gap-4 text-sm sm:grid-cols-2">
        <div className="space-y-1">
          <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Patient Information
          </h3>
          <p>
            <span className="text-muted-foreground">Name: </span>
            {submission.patientFirstName} {submission.patientLastName}
          </p>
          <p>
            <span className="text-muted-foreground">DOB: </span>
            {formatDateOnly(patientDob)} (Age {ageOn(patientDob, today)})
          </p>
          <p>
            <span className="text-muted-foreground">Email: </span>
            <span className="break-all">{submission.email}</span>
          </p>
          <p>
            <span className="text-muted-foreground">Phone: </span>
            {submission.phone}
          </p>
          <p>
            <span className="text-muted-foreground">State: </span>
            {submission.state}
          </p>
          {hasGuardian && (
            <div className="mt-2 border-t pt-2">
              <p className="text-muted-foreground text-xs font-semibold uppercase">Guardian</p>
              <p>
                {submission.guardianFirstName} {submission.guardianLastName}
                {guardianDob && ` · DOB ${formatDateOnly(guardianDob)}`}
              </p>
            </div>
          )}
        </div>

        <div className="space-y-1">
          <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
            Note &amp; Clinical Details
          </h3>
          <p>
            <span className="text-muted-foreground">Purpose: </span>
            {notePurposeAnswer(submission.notePurpose, submission.otherNotePurpose)}
          </p>
          {wantsAmazonForm(submission) && (
            <p>
              <span className="text-muted-foreground">Amazon form: </span>
              Requested
            </p>
          )}
          {submission.notePurpose === 'travel' && submission.travelInsuranceClaim && (
            <p>
              <span className="text-muted-foreground">Insurance claim: </span>
              {insuranceClaimAnswer(submission.travelInsuranceClaim)}
            </p>
          )}
          <p>
            <span className="text-muted-foreground">Dates: </span>
            {formatDateOnlyRange(firstDayOff, lastDayOff)} ({dayCount}{' '}
            {dayCount === 1 ? 'day' : 'days'})
          </p>
          <p>
            <span className="text-muted-foreground">Reason: </span>
            {absenceReasonAnswer(submission.absenceReason, submission.otherAbsenceReason)}
          </p>
          {submission.absenceReason === "Doctor's appointment" && submission.appointmentType && (
            <p>
              <span className="text-muted-foreground">Appointment type: </span>
              {submission.appointmentType}
            </p>
          )}
          {submission.absenceReason === 'Accident or injury' && submission.injuryBodyPart && (
            <p>
              <span className="text-muted-foreground">Injured body part: </span>
              {submission.injuryBodyPart}
            </p>
          )}
          {submission.absenceReason === 'Taking care of someone' &&
            submission.caregiverMedicalIssue && (
              <p>
                <span className="text-muted-foreground">Care recipient&apos;s issue: </span>
                {submission.caregiverMedicalIssue}
              </p>
            )}
          {symptoms.length > 0 && (
            <p>
              <span className="text-muted-foreground">Symptoms: </span>
              {symptoms.join(', ')}
            </p>
          )}
          {submission.approvalDiagnosis && (
            <p>
              <span className="text-muted-foreground">Diagnosis: </span>
              {submission.approvalDiagnosis}
            </p>
          )}
          {submission.approvalWithRestrictions && (
            <p>
              <span className="text-muted-foreground">Restrictions: </span>
              With work/school restrictions
            </p>
          )}
          {submission.additionalInformation && (
            <p className="whitespace-pre-wrap">
              <span className="text-muted-foreground">Additional info: </span>
              {submission.additionalInformation}
            </p>
          )}
          <p className="text-muted-foreground pt-1 text-xs">
            Submitted {formatInstantET(instantOf(submission.createdAt))}
            {submission.paymentAmount ? ` · Paid ${formatDollars(submission.paymentAmount)}` : ''}
            {refund === 'refunded' ? ' · Refunded' : ''}
            {refund === 'reserved' ? ' · Refund pending' : ''}
          </p>
        </div>
      </div>
      {children}
    </section>
  )
}
