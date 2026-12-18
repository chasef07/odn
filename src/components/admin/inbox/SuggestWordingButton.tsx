'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { suggestWording } from '@/app/admin/cases/actions'

export function SuggestWordingButton({
  caseId,
  messageId,
  body,
}: {
  caseId: string
  messageId: string | null
  body: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(body)
  const [note, setNote] = useState('')
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  if (done) return <span className="text-xs text-violet-800">Wording suggestion saved</span>
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Suggest wording
      </Button>
    )
  }

  function submit() {
    setError(null)
    startTransition(async () => {
      const result = await suggestWording(caseId, messageId, text, note)
      if (result.ok) setDone(true)
      else setError(result.error)
      router.refresh()
    })
  }

  return (
    <div aria-label="Suggest wording" className="flex w-full flex-col gap-2 rounded-md border p-3">
      <p className="text-muted-foreground text-xs">
        Rewrite the reply the way it should read. This does not change what was sent or the current
        draft; Acuity reviews your wording and updates the agent.
      </p>
      <Textarea
        aria-label="Suggested wording"
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={6}
        className="bg-white"
      />
      <Textarea
        aria-label="Why (optional)"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="Why (optional)"
        rows={2}
        className="bg-white"
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={submit}>
          Save suggestion
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}
