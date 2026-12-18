'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { closeSupportCase } from '@/app/admin/cases/actions'

export type OtherTicket = { id: string; kind: 'email' | 'text'; label: string }

export function CloseCaseButton({ caseId, others }: { caseId: string; others: OtherTicket[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function close() {
    setError(null)
    startTransition(async () => {
      const chosen = others.filter((ticket) => picked.has(ticket.id))
      const result = await closeSupportCase(caseId, {
        cases: chosen.filter((ticket) => ticket.kind === 'email').map((ticket) => ticket.id),
        smsTickets: chosen.filter((ticket) => ticket.kind === 'text').map((ticket) => ticket.id),
      })
      if (!result.ok) setError(result.error)
      else setOpen(false)
      router.refresh()
    })
  }

  if (others.length === 0 || !open) {
    return (
      <span className="inline-flex flex-col gap-1">
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => (others.length === 0 ? close() : setOpen(true))}
        >
          Close case
        </Button>
        {error && <span className="text-destructive text-xs">{error}</span>}
      </span>
    )
  }

  return (
    <div
      aria-label="Close case"
      className="flex w-full max-w-sm flex-col gap-2 rounded-md border bg-white p-3"
    >
      <p className="text-sm font-medium">This patient has other open tickets.</p>
      <p className="text-muted-foreground text-xs">Tick any you also want to close.</p>
      {others.map((ticket) => (
        <label key={ticket.id} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={picked.has(ticket.id)}
            onChange={(event) => {
              const next = new Set(picked)
              if (event.target.checked) next.add(ticket.id)
              else next.delete(ticket.id)
              setPicked(next)
            }}
          />
          {ticket.label}
        </label>
      ))}
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={close}>
          {picked.size === 0 ? 'Close this case only' : `Close this case and ${picked.size} more`}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  )
}
