'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { resolveIssue } from '@/app/admin/changes/actions'
import type { IssueAction, IssueKind } from '@/lib/email-agent/decisions'

type Writing = { action: 'askInfo' | 'answer'; prompt: string; send: string }

const ASK: Writing = {
  action: 'askInfo',
  prompt: 'What do you need to know? This is emailed to the patient.',
  send: 'Email question to patient',
}

const ANSWER: Writing = {
  action: 'answer',
  prompt: 'Your answer. This is emailed to the patient.',
  send: 'Send answer to patient',
}

export function SupportIssueButtons({
  requestId,
  kind,
  refundLabel,
  canAskForInfo,
}: {
  requestId: string
  kind: IssueKind
  refundLabel: string | null
  canAskForInfo: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [writing, setWriting] = useState<Writing | null>(kind === 'question' ? ANSWER : null)
  const [confirming, setConfirming] = useState(false)
  const [text, setText] = useState('')

  function run(action: IssueAction) {
    setError(null)
    startTransition(async () => {
      const result = await resolveIssue(requestId, action, text)
      if (!result.ok) setError(result.error)
      else {
        setText('')
        setConfirming(false)
        if (kind !== 'question') setWriting(null)
      }
      router.refresh()
    })
  }

  const failure = error && <p className="text-destructive text-sm">{error}</p>

  if (writing) {
    return (
      <div aria-label={writing.send} className="flex flex-col gap-2">
        <p className="text-sm">{writing.prompt}</p>
        <Textarea
          aria-label={writing.prompt}
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={3}
          className="bg-white"
        />
        <div className="flex gap-2">
          <Button size="sm" disabled={pending} onClick={() => run(writing.action)}>
            {writing.send}
          </Button>
          {kind !== 'question' && (
            <Button size="sm" variant="outline" onClick={() => setWriting(null)}>
              Cancel
            </Button>
          )}
        </div>
        {failure}
      </div>
    )
  }

  if (confirming && refundLabel) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          This refunds the payment through Stripe, voids the note, and emails the patient. It cannot
          be undone.
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="destructive" disabled={pending} onClick={() => run('refund')}>
            {refundLabel}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
        {failure}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {kind === 'handOff' && (
          <Button size="sm" disabled={pending} onClick={() => run('handled')}>
            Mark as handled
          </Button>
        )}
        {kind === 'refund' && refundLabel && (
          <Button size="sm" disabled={pending} onClick={() => setConfirming(true)}>
            {refundLabel}
          </Button>
        )}
        {kind === 'dates' && (
          <Button size="sm" disabled={pending} onClick={() => run('changeDates')}>
            Change dates and send new note
          </Button>
        )}
        {(kind === 'refund' || kind === 'dates') && (
          <>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run('deny')}>
              Deny and email patient
            </Button>
            {canAskForInfo && (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => setWriting(ASK)}
              >
                Ask patient for more info
              </Button>
            )}
          </>
        )}
      </div>
      {failure}
    </div>
  )
}
