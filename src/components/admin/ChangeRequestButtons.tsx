'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { decideChange, type ChangeDecision } from '@/app/admin/changes/actions'

export function ChangeRequestButtons({
  requestId,
  canAskForInfo,
  handOff,
}: {
  requestId: string
  canAskForInfo: boolean
  handOff: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [question, setQuestion] = useState('')

  function decide(decision: ChangeDecision) {
    setError(null)
    startTransition(async () => {
      const result = await decideChange(requestId, decision, question)
      if (!result.ok) setError(result.error)
      else setAsking(false)
      router.refresh()
    })
  }

  if (asking) {
    return (
      <div aria-label="Ask the patient" className="flex flex-col gap-2">
        <p className="text-sm">
          What does the doctor need to know? The agent drafts this to the patient.
        </p>
        <Textarea
          aria-label="Question for the patient"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          rows={3}
          className="bg-white"
        />
        <div className="flex gap-2">
          <Button size="sm" disabled={pending} onClick={() => decide('needInfo')}>
            Draft the question
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAsking(false)}>
            Cancel
          </Button>
        </div>
        {error && <p className="text-destructive text-sm">{error}</p>}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {handOff ? (
          <Button size="sm" disabled={pending} onClick={() => decide('approve')}>
            Mark as handled
          </Button>
        ) : (
          <>
            <Button size="sm" disabled={pending} onClick={() => decide('approve')}>
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => decide('decline')}
            >
              Decline
            </Button>
            {canAskForInfo && (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => setAsking(true)}
              >
                Needs info
              </Button>
            )}
          </>
        )}
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}
