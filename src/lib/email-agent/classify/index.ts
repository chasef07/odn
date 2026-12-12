import type { KnowledgeEntry } from '../knowledge-base'
import { decideChoice, decideNoul, type DecisionModel } from './decision-client'
import {
  EMERGENCY_QUESTION,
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
  const answer = await decideNoul(
    opts?.model ?? DEFAULT_DECISION_MODEL,
    decisionState(input),
    EMERGENCY_QUESTION
  )
  return { emergency: answer.noul, model: answer.model }
}

export async function judgeKnowledge(
  input: ClassifyInput,
  knowledgeBase: readonly KnowledgeEntry[],
  opts?: { model?: DecisionModel }
): Promise<number> {
  const answer = await decideNoul(
    opts?.model ?? DEFAULT_DECISION_MODEL,
    {
      ...decisionState(input),
      knowledgeBase: knowledgeBase.map(({ question, answer }) => ({ question, answer })),
    },
    KNOWLEDGE_QUESTION
  )
  return answer.noul
}
