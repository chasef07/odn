'use client'

import { useState, useTransition } from 'react'
import { Flag } from 'lucide-react'
import { editFlag, flagAgent, removeFlag, type FlagResult } from '@/app/admin/_actions/agent-flags'
import type { FlagView } from '@/components/admin/inbox/agent-flags'
import { FLAG_LABELS } from '@/components/admin/inbox/flag-labels'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { AdminFlagReason } from '@/db/types'

const CHOICES = Object.entries(FLAG_LABELS) as [AdminFlagReason, string][]

const LINK = 'text-muted-foreground text-xs underline'

const NO_ANSWER = 'The server did not answer. Reload the page to see whether this was saved.'

export function FlagAgent({
  caseId,
  messageId,
  flags,
}: {
  caseId: string
  messageId: string | null
  flags: FlagView[]
}) {
  const [loaded, setLoaded] = useState(flags)
  const [shown, setShown] = useState(flags)
  const [editing, setEditing] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const about = messageId ? 'this reply' : 'this case'

  if (flags !== loaded) {
    setLoaded(flags)
    setShown(flags)
  }

  function open(id: string | null) {
    setError(null)
    setRemoving(null)
    setEditing(id)
  }

  function run(
    action: () => Promise<FlagResult>,
    next: (current: FlagView[], saved: FlagView | null) => FlagView[]
  ) {
    setError(null)
    startTransition(async () => {
      const result = await action().catch((): FlagResult => ({ ok: false, error: NO_ANSWER }))
      startTransition(() => {
        if (!result.ok) {
          setError(result.error)
          return
        }
        setShown((current) => next(current, result.flag))
        open(null)
      })
    })
  }

  return (
    <div
      data-flags
      className={`flex flex-col items-start gap-2 ${messageId ? 'mt-2' : 'has-[[data-flag],fieldset]:w-full'}`}
    >
      {shown.map((flag) =>
        editing === flag.id ? (
          <FlagForm
            key={flag.id}
            label={`Edit your flag on ${about}`}
            initial={flag}
            pending={pending}
            onSave={(input) =>
              run(
                () => editFlag(flag.id, input),
                (current, saved) => current.map((old) => (saved?.id === old.id ? saved : old))
              )
            }
            onCancel={() => open(null)}
          />
        ) : (
          <div
            key={flag.id}
            data-flag
            className="w-full rounded-md border border-rose-200 bg-rose-50 p-2 text-sm"
          >
            <p className="font-medium">{FLAG_LABELS[flag.reason]}</p>
            {flag.text && <p className="whitespace-pre-wrap">{flag.text}</p>}
            <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-xs">
              <span className="min-w-0 wrap-break-word">{flag.byline}</span>
              {flag.mine && removing !== flag.id && (
                <>
                  <button
                    type="button"
                    className="underline"
                    disabled={pending}
                    onClick={() => open(flag.id)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="underline"
                    disabled={pending}
                    onClick={() => setRemoving(flag.id)}
                  >
                    Remove
                  </button>
                </>
              )}
              {removing === flag.id && (
                <>
                  <span>Remove this flag?</span>
                  <button
                    key="remove"
                    type="button"
                    className="underline"
                    disabled={pending}
                    onClick={() =>
                      run(
                        () => removeFlag(flag.id),
                        (current) => current.filter((old) => old.id !== flag.id)
                      )
                    }
                  >
                    Yes, remove it
                  </button>
                  <button
                    key="keep"
                    type="button"
                    className="underline"
                    disabled={pending}
                    onClick={() => open(null)}
                  >
                    Keep it
                  </button>
                </>
              )}
            </p>
          </div>
        )
      )}
      {editing === 'new' ? (
        <FlagForm
          label={`Flag ${about}`}
          pending={pending}
          onSave={(input) =>
            run(
              () => flagAgent(caseId, messageId, input),
              (current, saved) =>
                saved ? [...current.filter((old) => old.id !== saved.id), saved] : current
            )
          }
          onCancel={() => open(null)}
        />
      ) : (
        !shown.some((flag) => flag.mine) &&
        (messageId ? (
          <button type="button" className={LINK} onClick={() => open('new')}>
            Flag this reply
          </button>
        ) : (
          <Button
            variant="outline"
            className="border-rose-600 bg-white text-rose-700 hover:bg-rose-50"
            onClick={() => open('new')}
          >
            <Flag className="h-4 w-4" />
            Flag this case
          </Button>
        ))
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  )
}

function FlagForm({
  label,
  initial,
  pending,
  onSave,
  onCancel,
}: {
  label: string
  initial?: FlagView
  pending: boolean
  onSave: (input: { reason: AdminFlagReason; text: string }) => void
  onCancel: () => void
}) {
  const [reason, setReason] = useState<AdminFlagReason | null>(initial?.reason ?? null)
  const [text, setText] = useState(initial?.text ?? '')
  const wording = reason === 'WORDING'
  return (
    <fieldset className="flex w-full flex-col gap-2 rounded-md border bg-white p-3 text-sm">
      <legend className="sr-only">{label}</legend>
      {CHOICES.map(([value, choice]) => (
        <label key={value} className="flex items-center gap-2">
          <input type="radio" checked={reason === value} onChange={() => setReason(value)} />
          {choice}
        </label>
      ))}
      {reason && (
        <Textarea
          aria-label={wording ? 'What you would say' : 'Note (optional)'}
          placeholder={wording ? 'What you would say' : 'Note (optional)'}
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={3}
        />
      )}
      <p className="text-muted-foreground text-xs">
        Only the team sees this. Nothing is sent and the case does not change.
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={pending || !reason || (wording && text.trim() === '')}
          onClick={() => reason && onSave({ reason, text })}
        >
          Save flag
        </Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </fieldset>
  )
}
