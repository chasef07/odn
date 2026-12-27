'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { sendTeamReply } from '@/app/admin/cases/actions'

export function CaseReplyBox({
  caseId,
  subject,
  initialBody = '',
  keepsOpen = false,
}: {
  caseId: string
  subject: string
  initialBody?: string
  keepsOpen?: boolean
}) {
  const router = useRouter()
  const [title, setTitle] = useState(subject)
  const [body, setBody] = useState(initialBody)
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function send() {
    setError(null)
    startTransition(async () => {
      const result = await sendTeamReply(caseId, title, body, keepsOpen)
      if (result.ok) setBody('')
      else setError(result.error)
      router.refresh()
    })
  }

  return (
    <section aria-label="Reply to the patient" className="rounded-lg border bg-white p-4">
      <h2 className="mb-2 text-lg font-semibold">{keepsOpen ? 'Reply' : 'Reply as Jason'}</h2>
      <Input
        aria-label="Subject"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        className="mb-2"
      />
      <Textarea
        aria-label="Reply"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder="Write to the patient"
        rows={5}
        className="mb-3"
      />
      <Button size="sm" disabled={pending} onClick={send}>
        Send reply
      </Button>
      {error && <p className="text-destructive mt-2 text-sm">{error}</p>}
    </section>
  )
}
