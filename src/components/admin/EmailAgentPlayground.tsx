'use client'

import { useState, useTransition, type FormEvent, type ReactNode } from 'react'
import {
  runEmailAgentPlayground,
  type PlaygroundInput,
  type PlaygroundRun,
} from '@/app/admin/email-agent/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

const LAST_SYSTEM_EMAILS = ['none', 'maybe', 'approval', 'denial', 'payment', 'update'] as const
type LastSystemEmailChoice = (typeof LAST_SYSTEM_EMAILS)[number]

const selectClass =
  'border-input h-9 w-full rounded-md border bg-transparent px-3 text-sm shadow-xs outline-none'

export function EmailAgentPlayground({ liveAllowed }: { liveAllowed: boolean }) {
  const [from, setFrom] = useState('')
  const [subject, setSubject] = useState('')
  const [bodyText, setBodyText] = useState('')
  const [lastSystemEmail, setLastSystemEmail] = useState<LastSystemEmailChoice>('none')
  const [mode, setMode] = useState<PlaygroundInput['mode']>('dry-run')
  const [run, setRun] = useState<PlaygroundRun | null>(null)
  const [pending, startTransition] = useTransition()

  function submit(event: FormEvent) {
    event.preventDefault()
    setRun(null)
    startTransition(async () => {
      setRun(
        await runEmailAgentPlayground({
          from,
          subject,
          bodyText,
          lastSystemEmail: lastSystemEmail === 'none' ? null : lastSystemEmail,
          mode,
        })
      )
    })
  }

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="space-y-4 rounded-xl border bg-white p-6 shadow-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="From" htmlFor="from">
            <Input
              id="from"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              placeholder="Pat Example <pat.example@example.com>"
              required
            />
          </Field>
          <Field label="Subject" htmlFor="subject">
            <Input
              id="subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
          </Field>
        </div>
        <Field label="Body" htmlFor="body">
          <Textarea
            id="body"
            rows={8}
            value={bodyText}
            onChange={(event) => setBodyText(event.target.value)}
            required
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Last system email" htmlFor="last-system-email">
            <select
              id="last-system-email"
              className={selectClass}
              value={lastSystemEmail}
              onChange={(event) => setLastSystemEmail(event.target.value as LastSystemEmailChoice)}
            >
              {LAST_SYSTEM_EMAILS.map((choice) => (
                <option key={choice} value={choice}>
                  {choice}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Mode" htmlFor="mode">
            <select
              id="mode"
              className={selectClass}
              value={mode}
              onChange={(event) => setMode(event.target.value as PlaygroundInput['mode'])}
            >
              <option value="dry-run">dry-run (no side effects)</option>
              {liveAllowed && <option value="live">live (really resends the note)</option>}
            </select>
          </Field>
        </div>
        {mode === 'live' && (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            Live mode emails the note to the submission&apos;s address on file. Use only staging
            test submissions whose email belongs to the team.
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? 'Running…' : 'Run'}
        </Button>
      </form>

      {run && <RunResult run={run} />}
    </div>
  )
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor: string
  children: ReactNode
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  )
}

function RunResult({ run }: { run: PlaygroundRun }) {
  if (!run.ok) {
    return (
      <p role="alert" className="rounded-md bg-red-50 p-4 text-sm text-red-800">
        {run.error}
      </p>
    )
  }
  const { outcome, calls, mode, gate } = run
  return (
    <div className="space-y-4">
      <Section title="Safety">
        <p>
          Emergency probability <strong>{outcome.safety.emergency.toFixed(3)}</strong> (
          {outcome.safety.model})
        </p>
      </Section>

      <Section title="Tag">
        {outcome.intent ? (
          <>
            <p className="mb-2">
              <strong>{outcome.intent.tag}</strong> ({outcome.intent.model})
            </p>
            <table className="text-sm">
              <tbody>
                {Object.entries(outcome.intent.probabilities)
                  .sort(([, a], [, b]) => b - a)
                  .map(([tag, probability]) => (
                    <tr key={tag}>
                      <td className="pr-4">{tag}</td>
                      <td className="text-right tabular-nums">{probability.toFixed(3)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </>
        ) : (
          <p className="text-muted-foreground">Not classified</p>
        )}
      </Section>

      <Section title="Gate">
        {outcome.gate ? (
          <p>
            {outcome.gate.pass ? `Passed: ${outcome.gate.tag}` : `Held: ${outcome.gate.reason}`}
          </p>
        ) : (
          <p className="text-muted-foreground">Not reached</p>
        )}
        <p className="text-muted-foreground mt-1 text-xs">
          Threshold {gate.thresholds.note_status} per tag, margin {gate.margin}, enabled:{' '}
          {gate.enabled.join(', ')}
        </p>
      </Section>

      <Section title="Extracted fields">
        {outcome.extracted ? (
          <Json value={outcome.extracted} />
        ) : (
          <p className="text-muted-foreground">Not extracted</p>
        )}
      </Section>

      <Section title={`Actions (${mode})`}>
        {outcome.actions.length === 0 ? (
          <p className="text-muted-foreground">None</p>
        ) : (
          <ul className="space-y-2">
            {outcome.actions.map((action, index) => (
              <li key={index}>
                <p>
                  <strong>{action.name}</strong> {action.executed ? 'ran' : 'did not run'}
                  {action.error ? `: ${action.error}` : ''}
                </p>
                <Json value={{ input: action.input, result: action.result }} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Reply">
        {outcome.reply ? (
          <>
            <p className="text-muted-foreground mb-2 text-xs">
              Template {outcome.reply.templateId}
            </p>
            <pre className="rounded-md bg-gray-50 p-3 text-sm whitespace-pre-wrap">
              {outcome.reply.text}
            </pre>
          </>
        ) : (
          <p className="text-muted-foreground">No reply</p>
        )}
      </Section>

      <Section title="Hand-off to Jason">
        <p>{outcome.toJason ? outcome.toJason.reason : 'None'}</p>
      </Section>

      <Section title="Model calls">
        <ul className="text-sm">
          {calls.map((call, index) => (
            <li key={index}>
              {call.name}: {call.ms} ms
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground mt-1 text-xs">
          Cost is not shown: the model responses report token counts, not cost.
        </p>
      </Section>

      <details className="rounded-xl border bg-white p-4 shadow-sm">
        <summary className="cursor-pointer text-sm font-medium">Raw Outcome JSON</summary>
        <Json value={outcome} />
      </details>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-white p-4 text-sm shadow-sm">
      <h2 className="mb-2 font-semibold">{title}</h2>
      {children}
    </section>
  )
}

function Json({ value }: { value: unknown }) {
  return (
    <pre className="mt-1 overflow-x-auto rounded-md bg-gray-50 p-3 text-xs">
      {JSON.stringify(value, null, 2)}
    </pre>
  )
}
