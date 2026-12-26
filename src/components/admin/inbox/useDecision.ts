'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { IssueResult } from '@/app/admin/changes/actions'
import { useNotice } from './DecisionNotices'

const NO_ANSWER =
  'The server did not answer, so it is not known whether this went through. Reload the page and check before trying again.'

export function useDecision() {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const notify = useNotice()
  const [error, setError] = useState<string | null>(null)

  function run(work: () => Promise<IssueResult>, done: (warning: string | null) => void) {
    setError(null)
    notify(null)
    startTransition(async () => {
      const result = await work().catch((): IssueResult => ({ ok: false, error: NO_ANSWER }))
      startTransition(() => {
        if (result.ok) {
          done(result.warning)
          return
        }
        setError(result.error)
        notify({ text: result.error, nextHref: null })
        router.refresh()
      })
    })
  }

  return { router, pending, error, setError, run }
}
