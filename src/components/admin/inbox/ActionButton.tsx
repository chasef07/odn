'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import type { CaseActionResult } from '@/app/admin/cases/actions'

export function ActionButton({
  label,
  action,
}: {
  label: string
  action: () => Promise<CaseActionResult>
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null)
            const result = await action()
            if (!result.ok) setError(result.error)
            router.refresh()
          })
        }
      >
        {label}
      </Button>
      {error && <span className="text-destructive text-xs">{error}</span>}
    </span>
  )
}
