'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { answerGap } from '@/app/admin/cases/actions'

export function GapAnswerForm({ gapId, question }: { gapId: string; question: string }) {
  const router = useRouter()
  const [asked, setAsked] = useState(question)
  const [answer, setAnswer] = useState('')
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function save() {
    setError(null)
    startTransition(async () => {
      const result = await answerGap(gapId, asked, answer)
      if (!result.ok) setError(result.error)
      router.refresh()
    })
  }

  return (
    <div aria-label="Answer this gap" className="flex flex-col gap-2">
      <label className="text-xs font-medium" htmlFor={`gap-question-${gapId}`}>
        Question
      </label>
      <Textarea
        id={`gap-question-${gapId}`}
        value={asked}
        onChange={(event) => setAsked(event.target.value)}
        rows={2}
      />
      <label className="text-xs font-medium" htmlFor={`gap-answer-${gapId}`}>
        Answer the agent should give
      </label>
      <Textarea
        id={`gap-answer-${gapId}`}
        value={answer}
        onChange={(event) => setAnswer(event.target.value)}
        placeholder="Write the answer once; the agent uses it from then on"
        rows={3}
      />
      <div>
        <Button size="sm" disabled={pending} onClick={save}>
          Save to knowledge base
        </Button>
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}
