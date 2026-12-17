'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { flagAgentReply } from '@/app/admin/cases/actions'

const REASONS = [
  ['WRONG_INFO', 'Wrong info'],
  ['WRONG_TONE', 'Wrong tone'],
  ['SHOULD_HAND_OFF', 'Should have handed off'],
  ['OTHER', 'Other'],
] as const

export function FlagReplyButton({
  caseId,
  messageId,
}: {
  caseId: string
  messageId: string | null
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<string>('')
  const [note, setNote] = useState('')
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  if (done) return <span className="text-xs text-rose-800">Flagged for agent feedback</span>
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Flag this reply
      </Button>
    )
  }

  function submit() {
    setError(null)
    startTransition(async () => {
      const result = await flagAgentReply(caseId, messageId, reason, note)
      if (result.ok) setDone(true)
      else setError(result.error)
      router.refresh()
    })
  }

  return (
    <div aria-label="Flag this reply" className="flex flex-col gap-2 rounded-md border p-3">
      <select
        aria-label="Reason"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        className="rounded-md border bg-white px-2 py-1 text-sm"
      >
        <option value="">Why flag it?</option>
        {REASONS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <Textarea
        aria-label="Note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="What should the agent have done?"
        rows={2}
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={submit}>
          Flag
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}
