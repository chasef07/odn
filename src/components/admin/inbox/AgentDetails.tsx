import type { ReactNode } from 'react'
import type { Outcome } from '@/lib/email-agent/types'

export function AgentDetails({ outcome }: { outcome: Outcome }) {
  const top = outcome.intent
    ? Object.entries(outcome.intent.probabilities)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 4)
    : []
  return (
    <details className="mt-3 text-xs">
      <summary className="text-muted-foreground cursor-pointer">Agent details</summary>
      <dl className="mt-2 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2">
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
        <Row label="Extracted">
          {outcome.extracted ? <Json value={outcome.extracted} /> : 'none'}
        </Row>
        <Row label="Actions">
          {outcome.actions.length === 0
            ? 'none'
            : outcome.actions.map((action, index) => (
                <div key={index}>
                  <strong>{action.name}</strong> {action.executed ? 'ran' : 'did not run'}
                  {action.error ? `: ${action.error}` : ''}
                  <Json value={{ input: action.input, result: action.result }} />
                </div>
              ))}
        </Row>
        <Row label="Reply">{outcome.reply ? `template ${outcome.reply.templateId}` : 'none'}</Row>
        <Row label="To Jason">{outcome.toJason ? outcome.toJason.reason : 'no'}</Row>
        <Row label="Knowledge gap">
          {outcome.knowledgeGap ? outcome.knowledgeGap.question : 'none'}
        </Row>
      </dl>
    </details>
  )
}

export function RawDetails({ value }: { value: unknown }) {
  return (
    <details className="mt-3 text-xs">
      <summary className="text-muted-foreground cursor-pointer">Agent details</summary>
      <Json value={value} />
    </details>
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

function Json({ value }: { value: unknown }) {
  return (
    <pre className="mt-1 overflow-x-auto rounded-md bg-gray-50 p-2 text-xs">
      {JSON.stringify(value, null, 2)}
    </pre>
  )
}
