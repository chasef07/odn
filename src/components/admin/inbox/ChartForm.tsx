'use client'

import { useState } from 'react'
import { updateChart, type SeenOnScreen } from '@/app/admin/changes/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { inclusiveDayCount, parseDateOnly } from '@/lib/dates'
import { daysOff } from '@/lib/email-agent/decisions'
import { ABSENCE_REASONS, NOTE_PURPOSES, SYMPTOMS_BY_REASON } from '@/lib/form-constants'
import type { ChartEdits } from './chart-edits'
import { useChart } from './ChartEdits'
import { useNotice } from './DecisionNotices'
import { REFUND_STAYS_OPEN } from './refund-reason'
import { useDecision } from './useDecision'

type TextField = Exclude<keyof ChartEdits, 'symptoms' | 'withRestrictions'>

export function ChartForm({
  requestId,
  seen,
  send = null,
  refundStaysOpen = false,
  nextHref = null,
}: {
  requestId: string
  seen: SeenOnScreen
  send?: { label: string; explains: string } | null
  refundStaysOpen?: boolean
  nextHref?: string | null
}) {
  const chart = useChart()
  const { router, pending, run } = useDecision()
  const notify = useNotice()
  const [note, setNote] = useState<string | null>(null)
  if (!chart) return null
  const { saved, edits, update } = chart

  function save(sending: boolean) {
    setNote(null)
    run(
      () => updateChart(requestId, seen, edits, sending),
      (warning) => {
        if (warning !== null) notify({ text: warning, nextHref: null })
        else {
          setNote(
            sending
              ? 'Note sent to the patient. The request is still open for you to decide.'
              : 'Chart saved. Nothing was sent to the patient.'
          )
        }
        if (sending && warning === null && nextHref) router.push(nextHref)
        else router.refresh()
      }
    )
  }

  function field(name: TextField, label: string, type: 'text' | 'date' | 'email' = 'text') {
    const id = `${name}-${requestId}`
    return (
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          type={type}
          value={edits[name]}
          onChange={(event) => update(name, event.target.value)}
          disabled={pending}
          className="bg-white"
        />
        {name !== 'evaluationDate' && edits[name] !== saved[name] && (
          <p className="text-xs break-words text-amber-800">Was {saved[name] || 'empty'}</p>
        )}
      </div>
    )
  }

  function choice(name: TextField, label: string, options: [string, string][]) {
    const id = `${name}-${requestId}`
    const known = options.some(([value]) => value === edits[name])
    return (
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <select
          id={id}
          value={edits[name]}
          onChange={(event) => update(name, event.target.value)}
          disabled={pending}
          className="h-9 w-full rounded-md border border-gray-300 bg-white px-2 text-sm"
        >
          {!known && <option value={edits[name]}>{edits[name]}</option>}
          {options.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </div>
    )
  }

  const first = parseDateOnly(edits.firstDayOff)
  const last = parseDateOnly(edits.lastDayOff)
  const days = first && last && last >= first ? ` · ${daysOff(inclusiveDayCount(first, last))}` : ''
  const symptomChoices = [
    ...new Set([
      ...(SYMPTOMS_BY_REASON[edits.absenceReason] ?? SYMPTOMS_BY_REASON['Feeling sick']),
      ...saved.symptoms,
    ]),
  ]

  return (
    <section
      aria-label="Note edits"
      className="my-3 flex flex-col gap-3 rounded-md border border-gray-200 bg-gray-50 p-3"
    >
      <p className="text-xs font-semibold tracking-wide text-gray-600 uppercase">
        Edit the chart{days}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {field('firstDayOff', 'First day off', 'date')}
        {field('lastDayOff', 'Last day off', 'date')}
        {field('evaluationDate', 'Evaluation date', 'date')}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
        {field('diagnosis', 'Diagnosis')}
        <div className="flex items-center gap-2 pb-2">
          <Switch
            id={`restrictions-${requestId}`}
            checked={edits.withRestrictions}
            onCheckedChange={(checked) => update('withRestrictions', checked)}
            disabled={pending}
          />
          <Label htmlFor={`restrictions-${requestId}`}>Include restrictions</Label>
        </div>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-gray-700">
          Name, email, date of birth, symptoms and reason
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field('patientFirstName', 'Patient first name')}
            {field('patientLastName', 'Patient last name')}
            {field('email', 'Email', 'email')}
            {field('patientDateOfBirth', 'Date of birth', 'date')}
            {choice(
              'notePurpose',
              'Note purpose',
              Object.entries(NOTE_PURPOSES).map(([value, info]) => [value, info.label])
            )}
            {choice(
              'absenceReason',
              'Absence reason',
              ABSENCE_REASONS.map((reason) => [reason, reason])
            )}
          </div>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="mb-1 text-sm font-medium">Symptoms</legend>
            {symptomChoices.map((symptom) => {
              const active = edits.symptoms.includes(symptom)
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
                    onChange={() =>
                      update(
                        'symptoms',
                        active
                          ? edits.symptoms.filter((item) => item !== symptom)
                          : [...edits.symptoms, symptom]
                      )
                    }
                    disabled={pending}
                  />
                  {symptom}
                </label>
              )
            })}
          </fieldset>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field('otherSymptomText', 'Other symptom')}
            {field('additionalInformation', 'Additional information')}
          </div>
        </div>
      </details>
      <div className="flex flex-col gap-2">
        {send && (
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
            <Button className="shrink-0" disabled={pending} onClick={() => save(true)}>
              {send.label}
            </Button>
            <span className="text-muted-foreground text-sm">
              {refundStaysOpen && (
                <span className="font-medium text-amber-800">{REFUND_STAYS_OPEN} </span>
              )}
              {send.explains}
            </span>
          </div>
        )}
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <Button
            size="sm"
            variant="outline"
            className="shrink-0"
            disabled={pending}
            onClick={() => save(false)}
          >
            Save chart only
          </Button>
          <span className="text-muted-foreground text-xs">
            Sends nothing. Evaluation date, diagnosis and restrictions are kept only when a note is
            sent.
          </span>
        </div>
      </div>
      {note && (
        <p role="status" className="text-sm font-medium">
          {note}
        </p>
      )}
    </section>
  )
}
