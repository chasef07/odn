'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { decideChange, type ChangeDecision } from '@/app/admin/changes/actions'

const BUTTONS: { decision: ChangeDecision; label: string; variant: 'default' | 'outline' }[] = [
  { decision: 'approve', label: 'Approve', variant: 'default' },
  { decision: 'decline', label: 'Decline', variant: 'outline' },
  { decision: 'needInfo', label: 'Needs info', variant: 'outline' },
]

export function ChangeRequestButtons({
  requestId,
  canAskForInfo,
}: {
  requestId: string
  canAskForInfo: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function decide(decision: ChangeDecision) {
    setError(null)
    startTransition(async () => {
      const result = await decideChange(requestId, decision)
      if (!result.ok) setError(result.error)
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {BUTTONS.filter((button) => canAskForInfo || button.decision !== 'needInfo').map(
          (button) => (
            <Button
              key={button.decision}
              size="sm"
              variant={button.variant}
              disabled={pending}
              onClick={() => decide(button.decision)}
            >
              {button.label}
            </Button>
          )
        )}
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}
