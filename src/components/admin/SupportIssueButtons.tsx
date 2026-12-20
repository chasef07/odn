'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Check, HelpCircle, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { resolveIssue } from '@/app/admin/changes/actions'
import { type DoctorIssueKind, type IssueAction, type IssueKind } from '@/lib/email-agent/decisions'

type Choice = { label: string; explains: string }

const CLOSES = 'Then the case closes.'

function approveChoice(kind: DoctorIssueKind, refundLabel: string | null): Choice | null {
  switch (kind) {
    case 'refund':
      return refundLabel
        ? {
            label: refundLabel,
            explains: `Refunds the payment through Stripe, voids the note, and sends the patient one email in their thread. ${CLOSES}`,
          }
        : null
    case 'dates':
      return {
        label: 'Change dates and send new note',
        explains: `Issues a new note with the requested dates (the old note stops verifying), emails the patient the new note, and replies in their thread. ${CLOSES}`,
      }
    case 'question':
      return {
        label: 'Send answer to patient',
        explains: `Emails your answer to the patient in their thread. ${CLOSES}`,
      }
  }
}

const DENY: Record<DoctorIssueKind, Choice> = {
  refund: {
    label: 'Deny and email patient',
    explains: `No refund. Emails the patient that the doctor cannot refund this request; the order is not changed. ${CLOSES}`,
  },
  dates: {
    label: 'Deny and email patient',
    explains: `The note stays as it is. Emails the patient that the doctor cannot change the dates. ${CLOSES}`,
  },
  question: {
    label: 'Decline and email patient',
    explains: `Emails the patient that the doctor is not able to help with this request. ${CLOSES}`,
  },
}

const ASK: Choice = {
  label: 'Ask patient for more info',
  explains:
    "Opens a prewritten message you can edit, then emails it in the patient's thread. Their answer comes back to this queue.",
}

type Open = 'approve' | 'askInfo' | 'confirmRefund' | null

export function SupportIssueButtons({
  requestId,
  kind,
  refundLabel,
  canAskForInfo,
  askText,
  nextHref = null,
}: {
  requestId: string
  kind: IssueKind
  refundLabel: string | null
  canAskForInfo: boolean
  askText: string
  nextHref?: string | null
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<Open>(null)
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<string | null>(null)

  function run(action: IssueAction, message = '') {
    setError(null)
    startTransition(async () => {
      const result = await resolveIssue(requestId, action, message)
      if (!result.ok) {
        setError(result.error)
        router.refresh()
        return
      }
      setOpen(null)
      setText('')
      if (result.warning !== null) setSaved(result.warning)
      else if (nextHref) router.push(nextHref)
      else router.refresh()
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

  if (kind === 'handOff') {
    return (
      <div className="flex flex-col gap-2">
        <div>
          <Button size="sm" disabled={pending} onClick={() => run('handled')}>
            Mark as handled
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">Sends nothing to the patient.</p>
        {failure}
      </div>
    )
  }

  const approve = approveChoice(kind, refundLabel)
  const deny = DENY[kind]

  if (open === 'confirmRefund' && approve) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-red-200 bg-red-50 p-3">
        <p className="text-sm font-medium">{approve.label}?</p>
        <p className="text-sm">{approve.explains} It cannot be undone.</p>
        <div className="flex gap-2">
          <Button variant="destructive" disabled={pending} onClick={() => run('approve')}>
            Yes, {approve.label}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(null)}>
            Cancel
          </Button>
        </div>
        {failure}
      </div>
    )
  }

  if (open === 'askInfo' || open === 'approve') {
    const asking = open === 'askInfo'
    const explains = asking ? ASK.explains : approve?.explains
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">{explains}</p>
        <Textarea
          aria-label={asking ? 'Message to the patient' : 'Your answer to the patient'}
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={4}
          className="bg-white"
        />
        <div className="flex gap-2">
          <Button disabled={pending} onClick={() => run(open, text)}>
            {asking ? 'Email this to patient' : 'Send answer to patient'}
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
    if (kind === 'refund') setOpen('confirmRefund')
    else if (kind === 'question') {
      setText('')
      setOpen('approve')
    } else run('approve')
  }

  return (
    <div className="flex flex-col gap-3">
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
          onClick={() => run('deny')}
        />
        {canAskForInfo && (
          <ChoiceRow
            choice={ASK}
            icon={<HelpCircle className="h-4 w-4" />}
            className="bg-amber-500 text-white hover:bg-amber-600"
            disabled={pending}
            onClick={() => {
              setText(askText)
              setOpen('askInfo')
            }}
          />
        )}
      </ul>
      {failure}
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
