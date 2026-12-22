import { AgentDetails } from '@/components/admin/inbox/AgentDetails'
import { DECISION_REPLY_PREFIX } from '@/db/support-case-lifecycle'
import type { SupportCaseMessage } from '@/db/types'
import { formatInstantET, instantOf } from '@/lib/dates'
import { AGENT_SENDER, RECORDED_SENDER } from '@/lib/email-agent/cases'
import { storedOutcome } from '@/lib/email-agent/inbox'

function author(message: SupportCaseMessage): string {
  if (message.direction === 'INBOUND') return 'Patient'
  if (message.templateId?.startsWith(DECISION_REPLY_PREFIX))
    return message.writtenBy
      ? `Doctor's decision, edited by ${message.writtenBy}`
      : "Doctor's decision"
  if (message.from === AGENT_SENDER)
    return message.writtenBy ? `Agent, edited by ${message.writtenBy}` : 'Agent'
  if (message.from === RECORDED_SENDER) return 'Agent (recorded email)'
  return message.writtenBy ? `Team (${message.writtenBy})` : 'Team'
}

export function MessageItem({ message }: { message: SupportCaseMessage }) {
  const outcome = storedOutcome(message.outcome)
  return (
    <li
      className={`rounded-lg border p-4 shadow-sm ${
        message.direction === 'INBOUND' ? 'bg-white' : 'bg-blue-50'
      }`}
    >
      <div className="text-muted-foreground mb-1 flex flex-wrap gap-2 text-xs">
        <span className="font-medium text-gray-900">{author(message)}</span>
        <span>{formatInstantET(instantOf(message.sentAt))}</span>
      </div>
      <p className="mb-1 text-sm font-medium">{message.subject}</p>
      <p className="text-sm whitespace-pre-wrap">{message.body}</p>
      {outcome && <AgentDetails outcome={outcome} />}
    </li>
  )
}

export function CaseConversation({
  messages,
  title = 'Conversation',
}: {
  messages: SupportCaseMessage[]
  title?: string
}) {
  if (messages.length === 0) return null
  return (
    <section aria-label="Conversation" className="min-w-0">
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      <ol className="flex flex-col gap-3">
        {messages.map((message) => (
          <MessageItem key={message.id} message={message} />
        ))}
      </ol>
    </section>
  )
}
