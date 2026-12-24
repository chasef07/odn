'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Check, HelpCircle, Undo2, X } from 'lucide-react'
import type { MaybeSubmissionInput } from '@/app/admin/_actions/maybe'
import {
  resolveIssue,
  type InlineNoteEdits,
  type ResolveIssueOptions,
} from '@/app/admin/changes/actions'
import { MaybeReasonDialog } from '@/components/admin/MaybeReasonDialog'
import { SelectDenialDialog } from '@/components/admin/SelectDenialDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { SubmissionStatus, type DenialChoice } from '@/db/types'
import {
  daysOff,
  type DoctorIssueKind,
  type IssueAction,
  type IssueKind,
} from '@/lib/email-agent/decisions'
import type { BeforeAfter } from '@/lib/email-agent/inbox'
import { inclusiveDayCount, parseDateOnly } from '@/lib/dates'
import { ABSENCE_REASONS, NOTE_PURPOSES, SYMPTOMS_BY_REASON } from '@/lib/form-constants'

type Choice = { label: string; explains: string }

const CLOSES = 'Then the case closes.'

const STANDARD_DENY_STATUSES: ReadonlySet<SubmissionStatus> = new Set([
  SubmissionStatus.PENDING_REVIEW,
  SubmissionStatus.MAYBE,
  SubmissionStatus.MANUAL,
])

function refundChoice(kind: IssueKind): Choice {
  const voids = kind === 'refund' ? ', voids the note,' : ''
  return {
    label: 'Refund',
    explains: `Refunds the payment through Stripe${voids} and sends the patient one email in their thread. ${CLOSES}`,
  }
}

function approveChoice(
  kind: IssueKind,
  canRefund: boolean,
  orderStatus: SubmissionStatus | null
): Choice | null {
  switch (kind) {
    case 'refund':
      return canRefund ? refundChoice(kind) : null
    case 'dates':
    case 'note':
      if (orderStatus === SubmissionStatus.APPROVED) {
        return {
          label: 'Approve',
          explains: `Saves your note edits, issues and sends the updated note via the normal note email (no extra reply), and closes this case.`,
        }
      }
      if (orderStatus !== null) {
        return {
          label: 'Approve',
          explains: `Saves your note edits, approves the order, sends the normal note email (no extra reply), and closes this case.`,
        }
      }
      return {
        label: 'Approve',
        explains: `Opens a box to write your answer and emails it in the patient's thread. ${CLOSES}`,
      }
    case 'question':
      return {
        label: 'Approve',
        explains: `Opens a box to write your answer and emails it in the patient's thread. ${CLOSES}`,
      }
    case 'handOff':
      return {
        label: 'Answer the patient',
        explains: `Emails your answer in the patient's thread. ${CLOSES}`,
      }
  }
}

function denyChoice(kind: DoctorIssueKind, usesStandardDeny: boolean): Choice {
  if (usesStandardDeny) {
    return {
      label: 'Deny',
      explains: `Opens the standard denial reason picker, refunds the payment, sends the normal denial email (no extra reply), and closes this case.`,
    }
  }
  switch (kind) {
    case 'refund':
      return {
        label: 'Deny',
        explains: `No refund. Keeps the note valid. Opens an editable decline message before sending. ${CLOSES}`,
      }
    case 'dates':
    case 'note':
      return {
        label: 'Deny',
        explains: `No refund. Keeps the current note valid. Opens an editable decline message before sending. ${CLOSES}`,
      }
    case 'question':
      return {
        label: 'Deny',
        explains: `Opens an editable decline message before sending. ${CLOSES}`,
      }
  }
}

function maybeChoice(usesStandardMaybe: boolean): Choice {
  if (usesStandardMaybe) {
    return {
      label: 'Maybe',
      explains:
        'Opens the standard Maybe reason picker and sends the normal Maybe email. Their answer comes back to this queue.',
    }
  }
  return {
    label: 'Maybe',
    explains:
      'Opens an editable message to ask the patient for more info in their thread. Their answer comes back to this queue.',
  }
}

type Open = 'approve' | 'deny' | 'askInfo' | 'confirmRefund' | null

export function SupportIssueButtons({
  requestId,
  kind,
  orderStatus = null,
  initialNoteEdits = null,
  changes = [],
  canRefund,
  orderGuessed = false,
  canAskForInfo,
  askText,
  declineText = '',
  nextHref = null,
}: {
  requestId: string
  kind: IssueKind
  orderStatus?: SubmissionStatus | null
  initialNoteEdits?: InlineNoteEdits | null
  changes?: BeforeAfter[]
  canRefund: boolean
  orderGuessed?: boolean
  canAskForInfo: boolean
  askText: string
  declineText?: string
  nextHref?: string | null
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<Open>(null)
  const [denialDialogOpen, setDenialDialogOpen] = useState(false)
  const [maybeDialogOpen, setMaybeDialogOpen] = useState(false)
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [noteEdits, setNoteEdits] = useState<InlineNoteEdits | null>(initialNoteEdits)

  const usesStandardDeny =
    kind !== 'refund' && orderStatus !== null && STANDARD_DENY_STATUSES.has(orderStatus)
  const usesStandardMaybe = kind !== 'refund' && orderStatus === SubmissionStatus.PENDING_REVIEW
  const hasInlineNote = noteEdits !== null && (kind === 'dates' || kind === 'note')

  function run(action: IssueAction, message = '', options?: ResolveIssueOptions) {
    setError(null)
    startTransition(async () => {
      const result = await resolveIssue(requestId, action, message, options)
      if (!result.ok) {
        setError(result.error)
        router.refresh()
        return
      }
      setOpen(null)
      setDenialDialogOpen(false)
      setMaybeDialogOpen(false)
      setText('')
      if (result.warning !== null) setSaved(result.warning)
      else if (nextHref) router.push(nextHref)
      else router.refresh()
    })
  }

  function updateEdit<K extends keyof InlineNoteEdits>(field: K, value: InlineNoteEdits[K]) {
    setNoteEdits((current) => (current ? { ...current, [field]: value } : current))
  }

  function toggleSymptom(symptom: string) {
    setNoteEdits((current) => {
      if (!current) return current
      const existing = current.symptoms ?? []
      const next = existing.includes(symptom)
        ? existing.filter((item) => item !== symptom)
        : [...existing, symptom]
      return { ...current, symptoms: next }
    })
  }

  const failure = error && (
    <p role="alert" className="text-destructive text-sm">
      {error}
    </p>
  )

  if (saved !== null) {
    return (
      <div
        role="status"
        className="flex flex-col gap-2 rounded-md border border-red-300 bg-red-50 p-3"
      >
        <p className="text-sm font-medium">Decision saved.</p>
        <p className="text-sm">{saved}</p>
        <div className="flex gap-2">
          {nextHref && (
            <Button size="sm" onClick={() => router.push(nextHref)}>
              Next issue
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSaved(null)
              router.refresh()
            }}
          >
            Show the case now
          </Button>
        </div>
      </div>
    )
  }

  const refund = canRefund ? refundChoice(kind) : null

  if (open === 'confirmRefund' && refund) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-red-200 bg-red-50 p-3">
        <p className="text-sm font-medium">{refund.label}?</p>
        <p className="text-sm">{refund.explains} It cannot be undone.</p>
        {orderGuessed && (
          <p role="alert" className="text-sm font-medium">
            The agent guessed which order this email is about. Check that this is the right order
            before you refund it.
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() => run(kind === 'refund' ? 'approve' : 'refund')}
          >
            Yes, refund
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(null)}>
            Cancel
          </Button>
        </div>
        {failure}
      </div>
    )
  }

  const maybeRefund = refund && kind !== 'refund' && (
    <ChoiceRow
      choice={refund}
      icon={<Undo2 className="h-4 w-4" />}
      className="border border-red-600 bg-white text-red-700 hover:bg-red-50"
      disabled={pending}
      onClick={() => {
        setError(null)
        setOpen('confirmRefund')
      }}
    />
  )

  if (kind === 'handOff' && open !== 'approve') {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <Button size="sm" disabled={pending} onClick={() => setOpen('approve')}>
            Answer the patient
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run('handled')}>
            Mark as handled
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          Mark as handled sends nothing to the patient.
        </p>
        {maybeRefund && <ul>{maybeRefund}</ul>}
        {failure}
      </div>
    )
  }

  const approve = approveChoice(kind, canRefund, orderStatus)
  const deny = denyChoice(kind === 'handOff' ? 'question' : kind, usesStandardDeny)
  const maybe = maybeChoice(usesStandardMaybe)

  if (open === 'askInfo' || open === 'approve' || open === 'deny') {
    const labelMap: Record<
      'askInfo' | 'approve' | 'deny',
      { aria: string; submit: string; info: string }
    > = {
      askInfo: {
        aria: 'Message to the patient',
        submit: 'Email this to patient',
        info: maybe.explains,
      },
      approve: {
        aria: 'Your answer to the patient',
        submit: 'Send answer to patient',
        info: approve?.explains ?? '',
      },
      deny: {
        aria: 'Decline message to the patient',
        submit: 'Send decline & close',
        info: deny.explains,
      },
    }
    const dialog = labelMap[open]
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">{dialog.info}</p>
        <Textarea
          aria-label={dialog.aria}
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={4}
          className="bg-white"
        />
        <div className="flex gap-2">
          <Button
            disabled={pending || !text.trim()}
            variant={open === 'deny' ? 'destructive' : 'default'}
            onClick={() => run(open, text)}
          >
            {dialog.submit}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(null)}>
            Cancel
          </Button>
        </div>
        {failure}
      </div>
    )
  }

  function chooseApprove() {
    if (kind === 'refund') {
      setOpen('confirmRefund')
      return
    }
    if (hasInlineNote && noteEdits) {
      run('approve', '', { noteEdits })
      return
    }
    if (kind === 'question' || (kind === 'note' && orderStatus === null)) {
      setText('')
      setOpen('approve')
      return
    }
    run('approve')
  }

  function chooseDeny() {
    setError(null)
    if (usesStandardDeny) {
      setDenialDialogOpen(true)
      return
    }
    setText(declineText)
    setOpen('deny')
  }

  function chooseMaybe() {
    setError(null)
    if (usesStandardMaybe) {
      setMaybeDialogOpen(true)
      return
    }
    setText(askText)
    setOpen('askInfo')
  }

  function handleDenialConfirm(denial: DenialChoice) {
    run('deny', '', { denial })
  }

  function handleMaybeConfirm(maybeInput: MaybeSubmissionInput) {
    run('askInfo', '', { maybe: maybeInput })
  }

  const symptomChoices = noteEdits
    ? [
        ...new Set([
          ...(SYMPTOMS_BY_REASON[noteEdits.absenceReason ?? 'Feeling sick'] ??
            SYMPTOMS_BY_REASON['Feeling sick']),
          ...(initialNoteEdits?.symptoms ?? []),
        ]),
      ]
    : []

  const first = noteEdits && parseDateOnly(noteEdits.firstDayOff)
  const last = noteEdits && parseDateOnly(noteEdits.lastDayOff)
  const dayCount =
    first && last && last >= first ? ` · ${daysOff(inclusiveDayCount(first, last))}` : ''

  function was(label: string): ReactNode {
    const change = changes.find((found) => found.label === label && found.before !== found.after)
    return change && <p className="text-muted-foreground text-xs">Was {change.before}</p>
  }

  return (
    <div className="flex flex-col gap-3">
      {hasInlineNote && noteEdits && (
        <section
          aria-label="Note edits"
          className="flex flex-col gap-3 rounded-md border border-gray-200 bg-gray-50 p-3"
        >
          <p className="text-xs font-semibold tracking-wide text-gray-600 uppercase">
            Note details{dayCount} (saved when you click Approve)
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor={`first-day-${requestId}`}>First day off</Label>
              <Input
                id={`first-day-${requestId}`}
                type="date"
                value={noteEdits.firstDayOff}
                onChange={(event) => updateEdit('firstDayOff', event.target.value)}
                disabled={pending}
                className="bg-white"
              />
              {was('First day off')}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`last-day-${requestId}`}>Last day off</Label>
              <Input
                id={`last-day-${requestId}`}
                type="date"
                value={noteEdits.lastDayOff}
                onChange={(event) => updateEdit('lastDayOff', event.target.value)}
                disabled={pending}
                className="bg-white"
              />
              {was('Last day off')}
            </div>
            <div className="space-y-1">
              <Label htmlFor={`eval-date-${requestId}`}>Evaluation date</Label>
              <Input
                id={`eval-date-${requestId}`}
                type="date"
                value={noteEdits.evaluationDate}
                onChange={(event) => updateEdit('evaluationDate', event.target.value)}
                disabled={pending}
                className="bg-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
            <div className="space-y-1">
              <Label htmlFor={`diagnosis-${requestId}`}>Diagnosis</Label>
              <Input
                id={`diagnosis-${requestId}`}
                type="text"
                value={noteEdits.diagnosis}
                onChange={(event) => updateEdit('diagnosis', event.target.value)}
                placeholder="Optional diagnosis on the note"
                disabled={pending}
                className="bg-white"
              />
              {was('Diagnosis')}
            </div>
            <div className="flex items-center gap-2 pb-2">
              <Switch
                id={`restrictions-${requestId}`}
                checked={noteEdits.withRestrictions}
                onCheckedChange={(checked) => updateEdit('withRestrictions', checked)}
                disabled={pending}
              />
              <Label htmlFor={`restrictions-${requestId}`}>Include restrictions</Label>
            </div>
          </div>

          {kind === 'note' ? (
            <SymptomFields
              requestId={requestId}
              noteEdits={noteEdits}
              symptomChoices={symptomChoices}
              pending={pending}
              toggleSymptom={toggleSymptom}
              updateEdit={updateEdit}
            />
          ) : (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-gray-700">
                Edit symptoms &amp; patient details
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                <SymptomFields
                  requestId={requestId}
                  noteEdits={noteEdits}
                  symptomChoices={symptomChoices}
                  pending={pending}
                  toggleSymptom={toggleSymptom}
                  updateEdit={updateEdit}
                />
                <PatientDetailFields
                  requestId={requestId}
                  noteEdits={noteEdits}
                  pending={pending}
                  updateEdit={updateEdit}
                />
              </div>
            </details>
          )}

          {kind === 'note' && (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-gray-700">
                Edit patient &amp; note details
              </summary>
              <div className="mt-3">
                <PatientDetailFields
                  requestId={requestId}
                  noteEdits={noteEdits}
                  pending={pending}
                  updateEdit={updateEdit}
                />
              </div>
            </details>
          )}
        </section>
      )}

      <ul className="flex flex-col gap-3">
        {approve && (
          <ChoiceRow
            choice={approve}
            icon={<Check className="h-4 w-4" />}
            className="bg-green-600 text-white hover:bg-green-700"
            disabled={pending}
            onClick={chooseApprove}
          />
        )}
        <ChoiceRow
          choice={deny}
          icon={<X className="h-4 w-4" />}
          className="bg-red-600 text-white hover:bg-red-700"
          disabled={pending}
          onClick={chooseDeny}
        />
        {canAskForInfo && (
          <ChoiceRow
            choice={maybe}
            icon={<HelpCircle className="h-4 w-4" />}
            className="bg-amber-500 text-white hover:bg-amber-600"
            disabled={pending}
            onClick={chooseMaybe}
          />
        )}
        {maybeRefund}
      </ul>
      {failure}

      {usesStandardDeny && (
        <SelectDenialDialog
          open={denialDialogOpen}
          onOpenChange={setDenialDialogOpen}
          onConfirm={handleDenialConfirm}
          isLoading={pending}
          error={error}
          title="Deny & Refund Submission"
          description="Select the denial reason. This will issue a refund, send the normal denial email, and close this support case."
          confirmLabel="Deny & Refund"
        />
      )}

      {usesStandardMaybe && (
        <MaybeReasonDialog
          open={maybeDialogOpen}
          onOpenChange={setMaybeDialogOpen}
          onConfirm={handleMaybeConfirm}
          isLoading={pending}
          error={error}
        />
      )}
    </div>
  )
}

function SymptomFields({
  requestId,
  noteEdits,
  symptomChoices,
  pending,
  toggleSymptom,
  updateEdit,
}: {
  requestId: string
  noteEdits: InlineNoteEdits
  symptomChoices: string[]
  pending: boolean
  toggleSymptom: (symptom: string) => void
  updateEdit: <K extends keyof InlineNoteEdits>(field: K, value: InlineNoteEdits[K]) => void
}) {
  const selected = noteEdits.symptoms ?? []
  return (
    <div className="flex flex-col gap-3">
      <div className="space-y-1">
        <Label>Symptoms</Label>
        <div className="flex flex-wrap gap-2">
          {symptomChoices.map((symptom) => {
            const active = selected.includes(symptom)
            return (
              <label
                key={symptom}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 text-xs ${
                  active
                    ? 'border-blue-600 bg-blue-50 text-blue-900'
                    : 'border-gray-300 bg-white text-gray-700'
                }`}
              >
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() => toggleSymptom(symptom)}
                  disabled={pending}
                />
                {symptom}
              </label>
            )
          })}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`other-symptom-${requestId}`}>Other symptom</Label>
          <Input
            id={`other-symptom-${requestId}`}
            type="text"
            value={noteEdits.otherSymptomText ?? ''}
            onChange={(event) => updateEdit('otherSymptomText', event.target.value)}
            placeholder="Optional custom symptom"
            disabled={pending}
            className="bg-white"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`additional-info-${requestId}`}>Additional information</Label>
          <Input
            id={`additional-info-${requestId}`}
            type="text"
            value={noteEdits.additionalInformation ?? ''}
            onChange={(event) => updateEdit('additionalInformation', event.target.value)}
            placeholder="Optional note details"
            disabled={pending}
            className="bg-white"
          />
        </div>
      </div>
    </div>
  )
}

function PatientDetailFields({
  requestId,
  noteEdits,
  pending,
  updateEdit,
}: {
  requestId: string
  noteEdits: InlineNoteEdits
  pending: boolean
  updateEdit: <K extends keyof InlineNoteEdits>(field: K, value: InlineNoteEdits[K]) => void
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1">
        <Label htmlFor={`first-name-${requestId}`}>Patient first name</Label>
        <Input
          id={`first-name-${requestId}`}
          type="text"
          value={noteEdits.patientFirstName ?? ''}
          onChange={(event) => updateEdit('patientFirstName', event.target.value)}
          disabled={pending}
          className="bg-white"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`last-name-${requestId}`}>Patient last name</Label>
        <Input
          id={`last-name-${requestId}`}
          type="text"
          value={noteEdits.patientLastName ?? ''}
          onChange={(event) => updateEdit('patientLastName', event.target.value)}
          disabled={pending}
          className="bg-white"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`note-purpose-${requestId}`}>Note purpose</Label>
        <select
          id={`note-purpose-${requestId}`}
          value={noteEdits.notePurpose ?? 'work'}
          onChange={(event) => updateEdit('notePurpose', event.target.value)}
          disabled={pending}
          className="h-9 w-full rounded-md border border-gray-300 bg-white px-2 text-sm"
        >
          {Object.entries(NOTE_PURPOSES).map(([key, info]) => (
            <option key={key} value={key}>
              {info.label}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`absence-reason-${requestId}`}>Absence reason</Label>
        <select
          id={`absence-reason-${requestId}`}
          value={noteEdits.absenceReason ?? 'Feeling sick'}
          onChange={(event) => updateEdit('absenceReason', event.target.value)}
          disabled={pending}
          className="h-9 w-full rounded-md border border-gray-300 bg-white px-2 text-sm"
        >
          {ABSENCE_REASONS.map((reason) => (
            <option key={reason} value={reason}>
              {reason}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

function ChoiceRow({
  choice,
  icon,
  className,
  disabled,
  onClick,
}: {
  choice: Choice
  icon: ReactNode
  className: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <li className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
      <Button
        className={`shrink-0 gap-1 sm:w-72 ${className}`}
        disabled={disabled}
        onClick={onClick}
      >
        {icon}
        {choice.label}
      </Button>
      <span className="text-muted-foreground text-sm">{choice.explains}</span>
    </li>
  )
}
