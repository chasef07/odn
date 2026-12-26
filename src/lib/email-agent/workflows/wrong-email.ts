import type { EmailAgentSubmission } from '@/db/email-agent'
import type { EmailChange } from '../extract-email-change'
import type { NoteStatusExtraction } from '../extract'
import { renderTemplate } from '../templates'
import type { InboundEmail, WorkflowDeps, WorkflowResult } from '../types'
import { guessOrder } from './match-order'
import { senderAddress, toJason } from './note-status'

type Found = { order: EmailAgentSubmission; sure: boolean }

export async function runWrongEmail(
  email: InboundEmail,
  identity: NoteStatusExtraction,
  change: EmailChange,
  deps: WorkflowDeps
): Promise<WorkflowResult> {
  const { correctEmail } = change
  if (correctEmail === null) return toJason('says the email address is wrong, but gives no other')
  const found = await orderToCorrect(email, identity, { ...change, correctEmail }, deps)
  const current = found?.order.email ?? change.wrongEmail
  const { firstName, lastName, dateOfBirth, reference } = identity
  const named = found ? {} : { firstName, lastName, dateOfBirth, reference }
  return {
    actions: [],
    reply: renderTemplate('queued_review'),
    toJason: null,
    queue: {
      kind: 'REVIEW',
      submissionId: found?.order.id ?? null,
      proposed: {
        correctEmail,
        ...(current && { emailOnOrder: current }),
        ...(found && !found.sure && { orderGuess: true }),
        ...Object.fromEntries(Object.entries(named).filter(([, value]) => value !== null)),
      },
      summary: `Change the email address on the order${current ? ` from ${current}` : ''} to ${correctEmail}`,
      reason: found
        ? 'patient gave a corrected email address: check the order is theirs before changing it'
        : 'patient gave a corrected email address, but no order with another address was found',
    },
    ...(found?.sure && { submissionId: found.order.id }),
  }
}

async function orderToCorrect(
  email: InboundEmail,
  identity: NoteStatusExtraction,
  { correctEmail, wrongEmail }: EmailChange,
  deps: WorkflowDeps
): Promise<Found | null> {
  const needsChange = (rows: EmailAgentSubmission[]) =>
    rows.filter((row) => row.email.trim().toLowerCase() !== correctEmail)
  const own = needsChange(
    await deps.findSubmissions({ by: 'email', email: senderAddress(email.from) })
  )
  if (own.length > 0) return guessOrder(own, email, 'wrong_email')
  const elsewhere = async (rows: Promise<EmailAgentSubmission[]>): Promise<Found | null> => {
    const guess = guessOrder(needsChange(await rows), email, 'wrong_email')
    return guess && { ...guess, sure: false }
  }
  if (wrongEmail !== null) {
    const found = await elsewhere(deps.findSubmissions({ by: 'email', email: wrongEmail }))
    if (found) return found
  }
  const { firstName, lastName, dateOfBirth } = identity
  if (firstName === null || lastName === null || dateOfBirth === null) return null
  return elsewhere(deps.findSubmissions({ by: 'identity', firstName, lastName, dateOfBirth }))
}
