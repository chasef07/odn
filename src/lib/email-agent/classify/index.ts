import type { KnowledgeEntry } from '../knowledge-base'
import { decideChoice, decideNoul, type DecisionModel } from './decision-client'
import {
  ACKNOWLEDGEMENT_QUESTION,
  ADDS_NOTHING_QUESTION,
  EMPTY_REPLY_QUESTIONS,
  DANGER_SIGNS,
  EMERGENCY_QUESTION,
  STATES_REFUND_REASON_QUESTION,
  INTENT_QUESTION,
  KNOWLEDGE_QUESTION,
  decisionState,
  type ClassifyInput,
  type IntentVerdict,
  type SafetyVerdict,
} from './questions'

export { DECISION_MODELS, DecisionError, type DecisionModel } from './decision-client'
export {
  DATE_TAGS,
  INTENT_TAGS,
  INTENT_CRITERIA,
  type ClassifyInput,
  type IntentTag,
  type IntentVerdict,
  type SafetyVerdict,
} from './questions'
export { gate, type GateConfig, type GateResult } from './gate'

export const DEFAULT_DECISION_MODEL: DecisionModel = 'telnyx/decision-flash'

export async function classifyIntent(
  input: ClassifyInput,
  opts?: { model?: DecisionModel }
): Promise<IntentVerdict> {
  const answer = await decideChoice(
    opts?.model ?? DEFAULT_DECISION_MODEL,
    decisionState(input),
    INTENT_QUESTION
  )
  return { tag: answer.choice, probabilities: answer.probabilities, model: answer.model }
}

export async function checkSafety(
  input: ClassifyInput,
  opts?: { model?: DecisionModel }
): Promise<SafetyVerdict> {
  const answer = await decideChoice(
    opts?.model ?? DEFAULT_DECISION_MODEL,
    decisionState(input),
    EMERGENCY_QUESTION
  )
  const emergency = DANGER_SIGNS.reduce((sum, sign) => sum + answer.probabilities[sign], 0)
  return { emergency, model: answer.model }
}

export async function judgeEmptyReply(
  input: ClassifyInput,
  opts?: { model?: DecisionModel }
): Promise<number> {
  const since = input.messages.findLastIndex((message) => message.from !== 'patient') + 1
  const replies = input.messages.slice(since)
  const reply = {
    from: 'patient' as const,
    text: replies.map((message) => message.text).join('\n\n'),
    sentAt: replies.at(-1)?.sentAt ?? '',
  }
  const messages = [...input.messages.slice(0, since), reply]
  const state = decisionState({ ...input, messages })
  const answers = await Promise.all(
    EMPTY_REPLY_QUESTIONS.map((question) =>
      decideNoul(opts?.model ?? DEFAULT_DECISION_MODEL, state, question)
    )
  )
  return Math.max(...answers.map((answer) => answer.noul))
}

export async function judgeRefundReason(
  input: ClassifyInput,
  opts?: { model?: DecisionModel }
): Promise<number> {
  const answer = await decideNoul(
    opts?.model ?? DEFAULT_DECISION_MODEL,
    decisionState(input),
    STATES_REFUND_REASON_QUESTION
  )
  return answer.noul
}

export async function judgeAddsNothing(
  input: ClassifyInput,
  opts?: { model?: DecisionModel }
): Promise<number> {
  const answer = await decideNoul(
    opts?.model ?? DEFAULT_DECISION_MODEL,
    decisionState(input),
    ADDS_NOTHING_QUESTION
  )
  return answer.noul
}

export async function judgeAcknowledgement(
  input: ClassifyInput,
  opts?: { model?: DecisionModel }
): Promise<number> {
  const answer = await decideNoul(
    opts?.model ?? DEFAULT_DECISION_MODEL,
    decisionState(input),
    ACKNOWLEDGEMENT_QUESTION
  )
  return answer.noul
}

export async function judgeKnowledge(
  input: ClassifyInput,
  sources: { entries: readonly KnowledgeEntry[]; chart: string | null },
  opts?: { model?: DecisionModel }
): Promise<number> {
  const answer = await decideNoul(
    opts?.model ?? DEFAULT_DECISION_MODEL,
    {
      ...decisionState(input),
      knowledgeBase: sources.entries.map(({ question, answer }) => ({ question, answer })),
      chart: sources.chart,
    },
    KNOWLEDGE_QUESTION
  )
  return answer.noul
}
