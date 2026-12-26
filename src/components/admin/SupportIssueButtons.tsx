'use client'

import { useState, type ReactNode } from 'react'
import { Check, HelpCircle, Undo2, X } from 'lucide-react'
import type { MaybeSubmissionInput } from '@/app/admin/_actions/maybe'
import {
  resolveIssue,
  tellPatient,
  type ResolveIssueOptions,
  type SeenOnScreen,
} from '@/app/admin/changes/actions'
import { useNotice } from '@/components/admin/inbox/DecisionNotices'
import { useChart } from '@/components/admin/inbox/ChartEdits'
import { useDecision } from '@/components/admin/inbox/useDecision'
import { MaybeReasonDialog } from '@/components/admin/MaybeReasonDialog'
import { SelectDenialDialog } from '@/components/admin/SelectDenialDialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  SubmissionStatus,
  type ChangeRequestKind,
  type DenialChoice,
  type DenialReasonChoice,
} from '@/db/types'
import {
  isNoteIssue,
  type DoctorIssueKind,
  type IssueAction,
  type IssueKind,
} from '@/lib/email-agent/decisions'
import { REQUEST_KIND_LABELS } from '@/lib/email-agent/labels'
import { mentionsRefund, REFUND_STAYS_OPEN } from '@/components/admin/inbox/refund-reason'
import { wroteSinceText } from '@/components/admin/inbox/wrote-since'

type Choice = { label: string; explains: string; warning?: string }

function listOf(kinds: ChangeRequestKind[]): string {
  return kinds.map((kind) => REQUEST_KIND_LABELS[kind]).join(', ')
}

function afterwards(othersLeft: number, unsure = false): string {
  if (othersLeft === 0) {
    return unsure ? 'The case closes once nothing is left open.' : 'Then the case closes.'
  }
  return `${othersLeft} other ${othersLeft === 1 ? 'request' : 'requests'} on this case ${othersLeft === 1 ? 'stays' : 'stay'} open.`
}

const STANDARD_DENY_STATUSES: ReadonlySet<SubmissionStatus> = new Set([
  SubmissionStatus.PENDING_REVIEW,
  SubmissionStatus.MAYBE,
  SubmissionStatus.MANUAL,
])

function refundChoice(
  voidsNote: boolean,
  alreadyRefunded: boolean,
  refundPending: boolean,
  alsoSettles: ChangeRequestKind[],
  closes: string
): Choice {
  const siblings =
    alsoSettles.length > 0 ? ` Also settles on this order: ${listOf(alsoSettles)}.` : ''
  if (refundPending) {
    return {
      label: 'Finish refund',
      warning: 'A refund was started, but Stripe did not confirm it.',
      explains: `Checks Stripe first. If the refund went through, it is recorded; if not, it is sent again. It cannot refund twice. Then voids the note and sends the patient one email in their thread.${siblings} ${closes}`,
    }
  }
  if (alreadyRefunded) {
    return {
      label: 'Tell patient',
      explains: `This order is already refunded. Refunds nothing more, and sends the patient the refund email in their thread.${siblings} ${closes}`,
    }
  }
  const voids = voidsNote ? ', voids the note,' : ''
  return {
    label: 'Refund',
    explains: `Refunds the payment through Stripe${voids} and sends the patient one email in their thread.${siblings} ${closes}`,
  }
}

function approveChoice(
  kind: Exclude<IssueKind, 'refund'>,
  orderStatus: SubmissionStatus | null,
  alsoSettles: ChangeRequestKind[],
  closes: string
): Choice | null {
  const siblings =
    alsoSettles.length > 0
      ? ` Also marks as done on this order, if the note now answers it: ${listOf(alsoSettles)}.`
      : ''
  switch (kind) {
    case 'dates':
    case 'note':
      if (orderStatus === SubmissionStatus.APPROVED) {
        return {
          label: 'Approve',
          explains: `Saves the chart and sends the updated note in the normal note email.${siblings} ${closes}`,
        }
      }
      if (orderStatus === SubmissionStatus.MANUAL) {
        return {
          label: 'Approve',
          explains: `Saves the chart and marks the Manual order approved. Sends no note and no email. ${closes}`,
        }
      }
      if (orderStatus !== null) {
        return {
          label: 'Approve',
          explains: `Saves the chart, approves the order and sends the normal note email.${siblings} ${closes}`,
        }
      }
      return {
        label: 'Approve',
        explains: `Opens a box to write your answer and emails it in the patient's thread. ${closes}`,
      }
    case 'question':
      return {
        label: 'Approve',
        explains: `Opens a box to write your answer and emails it in the patient's thread. ${closes}`,
      }
    case 'handOff':
      return {
        label: 'Answer the patient',
        explains: `Emails your answer in the patient's thread. ${closes}`,
      }
  }
}

function denyChoice(
  kind: DoctorIssueKind,
  usesStandardDeny: boolean,
  isManual: boolean,
  alsoSettles: ChangeRequestKind[],
  closes: string
): Choice {
  const siblings =
    alsoSettles.length > 0 ? ` Also settles on this order: ${listOf(alsoSettles)}.` : ''
  if (usesStandardDeny && isManual) {
    return {
      label: 'Deny',
      explains: `Marks the Manual order denied, with a reason. No refund and no email.${siblings} ${closes}`,
    }
  }
  if (usesStandardDeny) {
    return {
      label: 'Deny',
      explains: `Denies the order with a reason, refunds the payment and sends the normal denial email.${siblings} ${closes}`,
    }
  }
  switch (kind) {
    case 'refund':
      return {
        label: 'Deny',
        explains: `No refund. Keeps the note valid. Opens an editable decline message before sending. ${closes}`,
      }
    case 'dates':
    case 'note':
      return {
        label: 'Deny',
        explains: `No refund. Keeps the current note valid. Opens an editable decline message before sending. ${closes}`,
      }
    case 'question':
      return {
        label: 'Deny',
        explains: `Opens an editable decline message before sending. ${closes}`,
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
  seen,
  sameOrder = [],
  elsewhere = 0,
  wroteSince = 0,
  canRefund,
  alreadyRefunded = false,
  refundPending = false,
  refundStaysOpen = false,
  refundReason = 'Refund (Customer)',
  refundRecorded = false,
  needsLook = false,
  orderGuessed = false,
  canAskForInfo,
  askText,
  declineText = '',
  nextHref = null,
}: {
  requestId: string
  kind: IssueKind
  orderStatus?: SubmissionStatus | null
  seen: SeenOnScreen
  sameOrder?: ChangeRequestKind[]
  elsewhere?: number
  wroteSince?: number
  canRefund: boolean
  alreadyRefunded?: boolean
  refundPending?: boolean
  refundStaysOpen?: boolean
  refundReason?: DenialReasonChoice
  refundRecorded?: boolean
  needsLook?: boolean
  orderGuessed?: boolean
  canAskForInfo: boolean
  askText: string
  declineText?: string
  nextHref?: string | null
}) {
  const { router, pending, error, setError, run: decide } = useDecision()
  const chart = useChart()
  const [open, setOpen] = useState<Open>(null)
  const [denialDialogOpen, setDenialDialogOpen] = useState(false)
  const [maybeDialogOpen, setMaybeDialogOpen] = useState(false)
  const [text, setText] = useState('')
  const [extra, setExtra] = useState('')
  const [waits, setWaits] = useState(true)
  const [promised, setPromised] = useState<'approve' | 'written' | null>(null)
  const notify = useNotice()

  const usesStandardDeny =
    kind !== 'refund' && orderStatus !== null && STANDARD_DENY_STATUSES.has(orderStatus)
  const usesStandardMaybe = kind !== 'refund' && orderStatus === SubmissionStatus.PENDING_REVIEW
  const noteEdits = kind === 'dates' || kind === 'note' ? (chart?.edits ?? null) : null
  const others = sameOrder.length + elsewhere
  const settledByNote =
    noteEdits && orderStatus !== SubmissionStatus.MANUAL ? sameOrder.filter(isNoteIssue) : []
  const settledByRefund = sameOrder.filter((other) => isNoteIssue(other) || other === 'REFUND')
  const isManual = orderStatus === SubmissionStatus.MANUAL
  const settledByDeny = !usesStandardDeny
    ? []
    : isManual
      ? sameOrder.filter(isNoteIssue)
      : settledByRefund

  function run(action: IssueAction, message = '', options?: ResolveIssueOptions) {
    decide(
      () => resolveIssue(requestId, action, seen, message, options),
      (warning) => {
        setOpen(null)
        setDenialDialogOpen(false)
        setMaybeDialogOpen(false)
        setText('')
        if (warning !== null) notify({ text: `Decision saved. ${warning}`, nextHref })
        else if (nextHref) router.push(nextHref)
        else router.refresh()
      }
    )
  }

  function tell() {
    decide(
      () => tellPatient(requestId, seen, text),
      () => {
        setOpen(null)
        setText('')
        router.refresh()
      }
    )
  }

  function promisesRefund(written: string) {
    return !refundRecorded && written !== askText && mentionsRefund(written)
  }

  const approvalMessage = isManual ? '' : extra

  function sendApproval() {
    if (noteEdits) run('approve', approvalMessage, { noteEdits })
  }

  function sendWritten() {
    if (open === 'askInfo' && !waits) tell()
    else if (open === 'approve' || open === 'askInfo' || open === 'deny') run(open, text)
  }

  const refund = canRefund
    ? refundChoice(
        kind === 'refund' || orderStatus === SubmissionStatus.APPROVED,
        alreadyRefunded,
        refundPending,
        settledByRefund,
        afterwards(others - settledByRefund.length)
      )
    : null

  const refundWarnings = (
    <>
      {wroteSince > 0 && (
        <p role="alert" className="text-sm font-medium">
          {wroteSinceText(wroteSince)}
        </p>
      )}
      {orderGuessed && (
        <p role="alert" className="text-sm font-medium">
          The agent guessed which order this email is about. Check that this is the right order
          before you refund it.
        </p>
      )}
    </>
  )
  const needsNoReason = alreadyRefunded || refundPending
  const refundDialog = refund && !needsNoReason && (
    <SelectDenialDialog
      open={open === 'confirmRefund'}
      onOpenChange={(opened) => setOpen(opened ? 'confirmRefund' : null)}
      onConfirm={(denial) => run(kind === 'refund' ? 'approve' : 'refund', '', { denial })}
      isLoading={pending}
      error={error}
      title="Refund?"
      description={`${refund.explains} It cannot be undone.`}
      confirmLabel="Yes, refund"
      defaultReason={refundReason}
    >
      {refundWarnings}
    </SelectDenialDialog>
  )

  if (open === 'confirmRefund' && refund && needsNoReason) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-red-200 bg-red-50 p-3">
        <p className="text-sm">{refund.explains}</p>
        {refundWarnings}
        <div className="flex gap-2">
          <Button disabled={pending} onClick={() => run(kind === 'refund' ? 'approve' : 'refund')}>
            {refundPending ? 'Yes, finish refund' : 'Yes, send it'}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(null)}>
            Cancel
          </Button>
        </div>
      </div>
    )
  }

  if (promised) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 p-3">
        <p role="alert" className="text-sm font-medium">
          Your message mentions a refund, but no refund is recorded here. Sending this refunds
          nothing.{refund && ' To refund, go back and choose Refund.'}
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setPromised(null)
              if (promised === 'approve') sendApproval()
              else sendWritten()
            }}
          >
            Send without refunding
          </Button>
          <Button onClick={() => setPromised(null)}>Go back</Button>
        </div>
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
        {refundDialog}
      </div>
    )
  }

  const approve =
    kind === 'refund'
      ? refund
      : approveChoice(
          kind,
          orderStatus,
          settledByNote,
          afterwards(others - settledByNote.length, settledByNote.length > 0)
        )
  const deny = denyChoice(
    kind === 'handOff' ? 'question' : kind,
    usesStandardDeny,
    isManual,
    settledByDeny,
    afterwards(others - settledByDeny.length)
  )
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
        {open === 'askInfo' && (
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="sr-only">What happens after this message</legend>
            <label className="flex items-center gap-2">
              <input type="radio" checked={waits} onChange={() => setWaits(true)} />
              Wait for their answer
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={!waits}
                disabled={needsLook}
                onChange={() => setWaits(false)}
              />
              {needsLook
                ? 'No answer needed: decide the "Needs a look" item on this case first'
                : 'No answer needed: this request stays here for you to decide'}
            </label>
          </fieldset>
        )}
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
            onClick={() => {
              if (!(open === 'deny' && kind === 'refund') && promisesRefund(text)) {
                setPromised('written')
              } else sendWritten()
            }}
          >
            {dialog.submit}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(null)}>
            Cancel
          </Button>
        </div>
      </div>
    )
  }

  function chooseApprove() {
    if (kind === 'refund') {
      setOpen('confirmRefund')
      return
    }
    if (noteEdits) {
      if (promisesRefund(approvalMessage)) setPromised('approve')
      else sendApproval()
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
    setWaits(true)
    setOpen('askInfo')
  }

  function handleDenialConfirm(denial: DenialChoice) {
    run('deny', '', { denial })
  }

  function handleMaybeConfirm(maybeInput: MaybeSubmissionInput) {
    run('askInfo', '', { maybe: maybeInput })
  }

  const noteBlocked = refundPending && (kind === 'dates' || kind === 'note')

  return (
    <div className="flex flex-col gap-3">
      {noteBlocked && !canRefund && (
        <p className="text-sm font-medium text-amber-800">
          A refund of this order was started, but Stripe did not confirm it. Choose Finish refund on
          the refund request.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {approve && !noteBlocked && (
          <ChoiceRow
            choice={
              noteEdits && refundStaysOpen ? { ...approve, warning: REFUND_STAYS_OPEN } : approve
            }
            icon={<Check className="h-4 w-4" />}
            className="bg-green-600 text-white hover:bg-green-700"
            disabled={pending}
            onClick={chooseApprove}
          />
        )}
        {noteEdits && !isManual && !noteBlocked && (
          <li>
            <details>
              <summary className="cursor-pointer text-sm">
                {extra.trim()
                  ? 'Your message goes out with Approve'
                  : 'Add a message to the patient (optional)'}
              </summary>
              <Textarea
                aria-label="Message with the approval"
                value={extra}
                onChange={(event) => setExtra(event.target.value)}
                disabled={pending}
                rows={3}
                className="mt-2 bg-white"
              />
              <p className="text-muted-foreground mt-1 text-xs">
                Approve sends this in their email thread, right after the note email.
              </p>
            </details>
          </li>
        )}
        {!needsNoReason && (
          <ChoiceRow
            choice={deny}
            icon={<X className="h-4 w-4" />}
            className="bg-red-600 text-white hover:bg-red-700"
            disabled={pending}
            onClick={chooseDeny}
          />
        )}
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

      {refundDialog}

      {usesStandardDeny && (
        <SelectDenialDialog
          open={denialDialogOpen}
          onOpenChange={setDenialDialogOpen}
          onConfirm={handleDenialConfirm}
          isLoading={pending}
          error={error}
          title={isManual ? 'Deny Manual order' : 'Deny & Refund Submission'}
          description={`Select the denial reason. ${deny.explains}`}
          confirmLabel={isManual ? 'Deny' : 'Deny & Refund'}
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
        className={`shrink-0 gap-1 sm:min-w-28 ${className}`}
        disabled={disabled}
        onClick={onClick}
      >
        {icon}
        {choice.label}
      </Button>
      <span className="text-muted-foreground text-sm">
        {choice.warning && <span className="font-medium text-amber-800">{choice.warning} </span>}
        {choice.explains}
      </span>
    </li>
  )
}
