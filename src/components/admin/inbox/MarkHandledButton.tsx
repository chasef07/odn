'use client'

import { markCaseHandled, type SeenCase } from '@/app/admin/changes/actions'
import { useDecision } from '@/components/admin/inbox/useDecision'
import { Button } from '@/components/ui/button'

export function MarkHandledButton({
  caseId,
  seen,
  nextHref,
}: {
  caseId: string
  seen: SeenCase
  nextHref: string
}) {
  const { router, pending, run } = useDecision()

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        run(
          () => markCaseHandled(caseId, seen),
          () => router.push(nextHref)
        )
      }
    >
      Mark as handled
    </Button>
  )
}
