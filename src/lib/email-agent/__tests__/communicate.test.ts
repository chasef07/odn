import { describe, expect, it } from 'vitest'
import { communicate } from '../communicate'
import { renderTemplate } from '../templates'
import type { HistoryMessage, InboundEmail } from '../types'

const RECEIVED = '2026-06-01T15:00:00.000Z'
const EARLIER = '2026-06-01T09:00:00.000Z'
const RECENT = '2026-06-01T14:00:00.000Z'

function email(history: HistoryMessage[]): InboundEmail {
  return {
    gmailMessageId: 'm1',
    threadId: 't1',
    from: 'patient@example.com',
    subject: 'Question',
    bodyText: 'Another question',
    receivedAt: RECEIVED,
    lastSystemEmail: null,
    history,
  }
}

function sending(reply: ReturnType<typeof renderTemplate>) {
  return { reply, toJason: null, actions: [] }
}

function ours(reply: ReturnType<typeof renderTemplate>): HistoryMessage {
  return { from: 'us', text: reply.text, sentAt: EARLIER, templateId: reply.templateId }
}

describe('communicate', () => {
  it('sends a second answer from the same template when its text differs', () => {
    const first = renderTemplate('kb_answer', {
      answer: 'The note is valid for the dates it lists.',
    })
    const second = renderTemplate('kb_answer', { answer: 'We cannot fax notes.' })
    const sent = communicate(email([ours(first)]), sending(second), 'nobody')
    expect(sent).toEqual({ reply: second, toJason: null, quiet: false })
  })

  it('acknowledges a second answer after the doctor asked again', () => {
    const received = renderTemplate('info_received')
    const asked = renderTemplate('decision_needs_info', { question: 'Which days?' })
    const history = [ours(asked), ours(received), ours(asked)]
    const sent = communicate(email(history), sending(received), 'doctor')
    expect(sent).toEqual({ reply: received, toJason: null, quiet: false })
  })

  it('keeps a status chaser quiet after an acknowledgement in the window', () => {
    const acknowledged = { ...ours(renderTemplate('queued_while_reviewing')), sentAt: RECENT }
    const sent = communicate(
      email([acknowledged]),
      sending(renderTemplate('request_pending')),
      'doctor'
    )
    expect(sent).toEqual({ reply: null, toJason: null, quiet: true })
  })
})
