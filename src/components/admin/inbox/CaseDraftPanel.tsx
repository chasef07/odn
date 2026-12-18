'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { discardCaseDraft, sendCaseDraft } from '@/app/admin/cases/actions'

export function CaseDraftPanel({
  caseId,
  subject,
  body,
  draftedAt,
  about,
  warnings,
  feedback,
}: {
  caseId: string
  subject: string
  body: string
  draftedAt: string
  about: string | null
  warnings: string[]
  feedback?: ReactNode
}) {
  const router = useRouter()
  const [text, setText] = useState(body)
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function run(action: () => ReturnType<typeof discardCaseDraft>) {
    setError(null)
    startTransition(async () => {
      const result = await action()
      if (!result.ok) setError(result.error)
      router.refresh()
    })
  }

  return (
    <section
      aria-label="Draft reply awaiting Send"
      className="mb-6 rounded-lg border-2 border-amber-300 bg-amber-50 p-4"
    >
      <p className="text-sm font-semibold text-amber-900">
        Draft reply awaiting Send{about && `: ${about}`}
      </p>
      <p className="text-muted-foreground mb-2 text-xs">
        The agent wrote this and held it for you. Edit it if needed, then Send or Discard. Your
        edits are saved so the agent can learn from them.
      </p>
      {warnings.map((warning) => (
        <p
          key={warning}
          role="alert"
          className="mb-2 rounded-md border border-red-300 bg-white p-2 text-sm text-red-900"
        >
          Before you send: {warning}
        </p>
      ))}
      <p className="mb-2 text-sm font-medium">{subject}</p>
      <Textarea
        aria-label="Draft reply"
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="mb-3 bg-white"
        rows={6}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={pending}
          onClick={() => run(() => sendCaseDraft(caseId, draftedAt, text))}
        >
          {text === body ? 'Send' : 'Send edited reply'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => run(() => discardCaseDraft(caseId, draftedAt))}
        >
          Discard
        </Button>
      </div>
      {feedback && <div className="mt-3 flex flex-wrap gap-2">{feedback}</div>}
      {error && <p className="text-destructive mt-2 text-sm">{error}</p>}
    </section>
  )
}
