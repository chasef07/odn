'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { saveKnowledgeEntry } from '@/app/admin/cases/actions'

export function KnowledgeEntryEditor({
  id,
  question,
  answer,
  enabled,
}: {
  id: string
  question: string
  answer: string
  enabled: boolean
}) {
  const router = useRouter()
  const [asked, setAsked] = useState(question)
  const [answered, setAnswered] = useState(answer)
  const [on, setOn] = useState(enabled)
  const [pending, startTransition] = useTransition()
  const [message, setMessage] = useState<string | null>(null)

  function save() {
    setMessage(null)
    startTransition(async () => {
      const result = await saveKnowledgeEntry(id, asked, answered, on)
      setMessage(result.ok ? 'Saved' : result.error)
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <Textarea
        aria-label="Question"
        value={asked}
        onChange={(event) => setAsked(event.target.value)}
        rows={2}
      />
      <Textarea
        aria-label="Answer"
        value={answered}
        onChange={(event) => setAnswered(event.target.value)}
        rows={3}
      />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={on} onChange={(event) => setOn(event.target.checked)} />
        The agent uses this entry
      </label>
      <div className="flex items-center gap-3">
        <Button size="sm" disabled={pending} onClick={save}>
          Save
        </Button>
        {message && <span className="text-muted-foreground text-sm">{message}</span>}
      </div>
    </div>
  )
}
