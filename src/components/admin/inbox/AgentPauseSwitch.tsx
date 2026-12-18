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

  return (
    <section
      aria-label="Agent pause"
      className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 ${
        paused ? 'border-red-300 bg-red-50' : 'bg-white'
      }`}
    >
      <div className="text-sm">
        {paused ? (
          <>
            <p className="font-semibold text-red-900">The agent is paused.</p>
            <p className="text-red-900">
              It sends nothing and changes nothing. Every reply waits as a draft, emergency replies
              included: check Flagged for emergencies.
              {byline && ` ${byline}`}
            </p>
          </>
        ) : (
          <>
            <p className="font-semibold">The agent is running.</p>
            <p className="text-muted-foreground">
              Pause it to stop every automatic email and action at once. Pausing also stops the
              emergency auto-reply: while paused, an emergency email waits as a draft.
              {byline && ` ${byline}`}
            </p>
          </>
        )}
      </div>
      <Button
        size="sm"
        variant={paused ? 'default' : 'destructive'}
        disabled={pending}
        onClick={toggle}
      >
        {paused ? 'Resume the agent' : 'Pause the agent'}
      </Button>
      {error && <p className="text-destructive w-full text-sm">{error}</p>}
    </section>
  )
}
