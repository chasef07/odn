import type { ReactNode } from 'react'
import type { PlaygroundMessage, PlaygroundTurn } from '@/lib/email-agent/playground/turn'
import type { Mode, Outcome } from '@/lib/email-agent/types'
import { PatientSnapshotCard } from './PatientSnapshotCard'

export type OkTurn = Extract<PlaygroundTurn, { ok: true }>

export function PatientBubble({ message }: { message: PlaygroundMessage }) {
  return (
    <div className="ml-auto max-w-[85%] rounded-xl bg-blue-50 p-3 text-sm">
      <p className="text-xs text-blue-900">
        Patient · {message.from} · {message.subject || '(no subject)'}
      </p>
      <p className="mt-1 whitespace-pre-wrap">{message.bodyText}</p>
      {message.attachments?.map((attachment) => (
        <p key={attachment.id} className="mt-1 text-xs text-blue-900">
          Attachment: {attachment.filename}
        </p>
      ))}
    </div>
  )
}

export function AgentTurn({ turn }: { turn: PlaygroundTurn }) {
  if (!turn.ok) {
    return (
      <p role="alert" className="max-w-[85%] rounded-md bg-red-50 p-3 text-sm text-red-800">
        {turn.error}
      </p>
    )
  }
  return (
    <div className="max-w-[85%] space-y-2">
      {turn.outcome.snapshot && <PatientSnapshotCard snapshot={turn.outcome.snapshot} />}
      {turn.emails.map((email, index) => (
        <div key={index} className="rounded-xl border border-dashed bg-amber-50 p-3 text-sm">
          <p className="text-xs text-amber-900">
            Recorded, not sent · to {email.to} · {email.subject}
          </p>
          <p className="mt-1 text-xs">Attachment: {email.attachmentName}</p>
          <details className="mt-1">
            <summary className="cursor-pointer text-xs">Email body</summary>
            <pre className="mt-1 text-xs whitespace-pre-wrap">{email.body}</pre>
          </details>
        </div>
      ))}
      {turn.outcome.reply ? (
        <div className="rounded-xl bg-gray-100 p-3 text-sm">
          <p className="text-muted-foreground text-xs">
            Agent reply · template {turn.outcome.reply.templateId}
            {turn.mode === 'dry-run'
              ? ' · dry-run'
              : turn.recorded?.drafted
                ? ' · saved as a draft for Jason to send'
                : ' · stored on the case, not sent'}
          </p>
          <p className="mt-1 whitespace-pre-wrap">{turn.outcome.reply.text}</p>
        </div>
      ) : (
        <p className="text-muted-foreground rounded-xl bg-gray-100 p-3 text-sm">
          No reply to the patient.
        </p>
      )}
      <details className="rounded-xl border bg-white p-3 text-sm" open>
        <summary className="cursor-pointer font-medium">
          Agent&apos;s work · {turn.outcome.intent?.tag ?? 'not classified'} · case{' '}
          {turn.caseStatus}
        </summary>
        <TurnWork turn={turn} />
      </details>
    </div>
  )
}

export function TurnWork({ turn }: { turn: OkTurn }) {
  const { outcome, recorded } = turn
  return (
    <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2">
      <OutcomeRows outcome={outcome} mode={turn.mode} />
      <Row label="Queue item">
        {recorded?.request ? (
          <>
            {recorded.request.kind} · {recorded.request.status} · {recorded.request.reason}
            <span className="text-muted-foreground"> (Changes for Review)</span>
          </>
        ) : outcome.queue ? (
          `${outcome.queue.kind} · ${outcome.queue.reason}${turn.mode === 'dry-run' ? ' (would be created)' : ' (not created: held on an open item)'}`
        ) : (
          'none'
        )}
      </Row>
      <Row label="Case">
        {turn.caseStatus}
        {recorded
          ? ` · ${describeMove(recorded.move)} · ${recorded.supportCase.id}`
          : ' · predicted (dry-run)'}
      </Row>
      <Row label="Model calls">{turn.calls.map((c) => `${c.name} ${c.ms} ms`).join(', ')}</Row>
    </dl>
  )
}

export function OutcomeRows({ outcome, mode }: { outcome: Outcome; mode: Mode }) {
  const top = outcome.intent
    ? Object.entries(outcome.intent.probabilities)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 4)
    : []
  return (
    <>
      <Row label="Safety">emergency {outcome.safety.emergency.toFixed(3)}</Row>
      <Row label="Tag">
        {outcome.intent ? (
          <>
            <strong>{outcome.intent.tag}</strong>{' '}
            <span className="text-muted-foreground">
              ({top.map(([tag, p]) => `${tag} ${p.toFixed(2)}`).join(', ')})
            </span>
          </>
        ) : (
          'not classified'
        )}
      </Row>
      <Row label="Gate">
        {outcome.gate
          ? outcome.gate.pass
            ? `passed: ${outcome.gate.tag}`
            : `held: ${outcome.gate.reason}`
          : 'not reached'}
      </Row>
      <Row label="Workflow">
        {outcome.workflow ? `${outcome.workflow.tag} (by ${outcome.workflow.by})` : 'none'}
      </Row>
      <Row label="Extracted">{outcome.extracted ? <Json value={outcome.extracted} /> : 'none'}</Row>
      <Row label={`Actions (${mode})`}>
        {outcome.actions.length === 0
          ? 'none'
          : outcome.actions.map((action, index) => (
              <div key={index}>
                <strong>{action.name}</strong> {action.executed ? 'ran' : 'did not run'}
                {action.error ? `: ${action.error}` : ''}
                <NoteLink result={action.result} />
                <Json value={{ input: action.input, result: action.result }} />
              </div>
            ))}
      </Row>
      <Row label="Reply">{outcome.reply ? `template ${outcome.reply.templateId}` : 'none'}</Row>
      <Row label="To Jason">{outcome.toJason ? outcome.toJason.reason : 'no'}</Row>
      <Row label="Knowledge gap">
        {outcome.knowledgeGap ? outcome.knowledgeGap.question : 'none'}
      </Row>
    </>
  )
}

function describeMove(move: NonNullable<OkTurn['recorded']>['move']): string {
  switch (move.kind) {
    case 'moved':
      return 'moved'
    case 'held':
      return `held at ${move.status}`
    case 'refused':
      return `refused: ${move.refusal.reason}`
  }
}

function NoteLink({ result }: { result: unknown }) {
  if (typeof result !== 'object' || result === null || !('submissionId' in result)) return null
  return (
    <a
      className="ml-2 text-blue-700 underline"
      href={`/admin/email-agent/note/${String(result.submissionId)}`}
      target="_blank"
      rel="noreferrer"
    >
      Open the note PDF
    </a>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  )
}

export function Json({ value }: { value: unknown }) {
  return (
    <pre className="mt-1 overflow-x-auto rounded-md bg-gray-50 p-2 text-xs">
      {JSON.stringify(value, null, 2)}
    </pre>
  )
}
