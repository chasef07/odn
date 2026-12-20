'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { setAgentPaused } from '@/app/admin/cases/actions'

export function AgentPauseSwitch({ paused, byline }: { paused: boolean; byline: string | null }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function toggle() {
    setError(null)
    startTransition(async () => {
      const result = await setAgentPaused(!paused)
      if (!result.ok) setError(result.error)
      router.refresh()
    })
  }

  const label = paused ? 'Resume the agent' : 'Pause the agent'
  return (
    <div className="flex flex-col items-end">
      <Button
        aria-label={label}
        size="sm"
        variant={paused ? 'default' : 'destructive'}
        disabled={pending}
        onClick={toggle}
        title={[
          paused
            ? 'Paused: nothing is sent, emergency replies included. Each new email goes to Flagged.'
            : 'Stops every automatic email and action, emergency replies included.',
          byline,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {label}
      </Button>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}
