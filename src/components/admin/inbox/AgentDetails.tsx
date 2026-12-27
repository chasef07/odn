import { handOffLabel } from '@/lib/email-agent/inbox'
import { ACTION_LABELS, tagLabel, templateLabel } from '@/lib/email-agent/labels'
import type { Outcome } from '@/lib/email-agent/types'

export function agentSteps(outcome: Outcome): string[] {
  const steps: string[] = []
  if (outcome.toJason?.reason === 'emergency') steps.push('Read it as a possible emergency.')
  if (outcome.intent) {
    const topic = tagLabel(outcome.workflow?.tag ?? outcome.intent.tag)
    const sure = Math.round((outcome.intent.probabilities[outcome.intent.tag] ?? 0) * 100)
    if (topic) steps.push(`Read it as: ${topic} (${sure}% sure).`)
  }
  for (const action of outcome.actions) {
    const label = ACTION_LABELS[action.name]
    if (!label) continue
    steps.push(action.executed && !action.error ? `${label.done}.` : `Did not run: ${label.done}.`)
  }
  const reply = templateLabel(outcome.reply?.templateId ?? null)
  if (reply) steps.push(`Reply chosen: ${reply}.`)
  if (outcome.toJason && outcome.toJason.reason !== 'emergency') {
    const label = handOffLabel(outcome.toJason.reason)
    steps.push(label ? `Handed to the team: ${label}.` : 'Handed to the team.')
  }
  if (outcome.knowledgeGap) steps.push('The knowledge base had no answer.')
  return steps
}

export function AgentDetails({ outcome }: { outcome: Outcome }) {
  const steps = agentSteps(outcome)
  if (steps.length === 0) return null
  return (
    <details className="mt-3 text-xs">
      <summary className="text-muted-foreground cursor-pointer">What the agent did</summary>
      <ul className="mt-2 list-disc pl-5">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
    </details>
  )
}
