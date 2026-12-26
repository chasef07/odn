import { isAgentReply, type FlagView } from '@/components/admin/inbox/agent-flags'
import { AgentDetails } from '@/components/admin/inbox/AgentDetails'
import { orderEmails, type EmailedOrder } from '@/components/admin/inbox/order-emails'
import { FlagAgent } from '@/components/admin/inbox/FlagAgent'
import { ThreadPane } from '@/components/admin/inbox/ThreadPane'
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

export function MessageItem({
  message,
  opensHere = false,
  flags,
}: {
  message: SupportCaseMessage
  opensHere?: boolean
  flags?: FlagView[]
}) {
  const outcome = storedOutcome(message.outcome)
  return (
    <li
      data-opens-here={opensHere || undefined}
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
      {flags && isAgentReply(message) && (
        <FlagAgent
          caseId={message.caseId}
          messageId={message.id}
          flags={flags.filter((flag) => flag.messageId === message.id)}
        />
      )}
    </li>
  )
}

export function CaseConversation({
  messages,
  orders,
  flags,
}: {
  messages: SupportCaseMessage[]
  orders: EmailedOrder[]
  flags: FlagView[]
}) {
  if (messages.length === 0) return null
  const opensAt = messages.findLast(({ direction }) => direction === 'INBOUND') ?? messages.at(-1)
  const entries = [
    ...messages.map((message) => ({ at: message.sentAt, message, email: null })),
    ...orderEmails(orders).map((email) => ({ at: email.sentAt, message: null, email })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime())
  return (
    <section aria-label="Conversation" className="min-w-0">
      <h2 className="mb-2 text-lg font-semibold">Conversation</h2>
      <ThreadPane key={messages[0].caseId}>
        <ol className="flex flex-col gap-3">
          {entries.map(({ message, email }) =>
            message ? (
              <MessageItem
                key={message.id}
                message={message}
                opensHere={message.id === opensAt?.id}
                flags={flags}
              />
            ) : (
              <li
                key={`${email.orderId} ${email.text}`}
                data-order-email
                className="text-muted-foreground px-2 text-center text-xs"
              >
                {formatInstantET(instantOf(email.sentAt))} · {email.text}
                {orders.length > 1 && ` · #${email.orderId.slice(0, 8).toUpperCase()}`}
              </li>
            )
          )}
        </ol>
      </ThreadPane>
    </section>
  )
}
