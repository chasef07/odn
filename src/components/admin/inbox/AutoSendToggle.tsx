'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Switch } from '@/components/ui/switch'
import { setTagAutoSend } from '@/app/admin/cases/actions'

export function AutoSendToggle({ tag, autoSend }: { tag: string; autoSend: boolean }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  return (
    <span className="inline-flex items-center gap-2">
      <Switch
        aria-label={`Draft mode for ${tag}`}
        checked={!autoSend}
        disabled={pending}
        onCheckedChange={(drafts) =>
          startTransition(async () => {
            setError(null)
            const result = await setTagAutoSend(tag, !drafts)
            if (!result.ok) setError(result.error)
            router.refresh()
          })
        }
      />
      <span className="text-sm">{autoSend ? 'Sends on its own' : 'Draft for review'}</span>
      {error && <span className="text-destructive text-xs">{error}</span>}
    </span>
  )
}
