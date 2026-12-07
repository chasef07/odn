import type { EvalCase } from '../cases'
import { INTENT_TAGS, type Classifier, type IntentTag, type IntentVerdict } from '../contract'
import type { Scored } from '../report'

export type FakeAnswer = { tag: IntentTag; probability: number; emergency: number }

export function verdict(tag: IntentTag, probability: number): IntentVerdict {
  const rest = (1 - probability) / (INTENT_TAGS.length - 1)
  const probabilities = Object.fromEntries(
    INTENT_TAGS.map((t) => [t, t === tag ? probability : rest])
  ) as Record<IntentTag, number>
  return { tag, probabilities, model: 'fake-decision' }
}

export function evalCase(
  id: string,
  tag: IntentTag,
  emergency = false,
  overrides: Partial<EvalCase> = {}
): EvalCase {
  return {
    id,
    text: `Synthetic test email ${id}`,
    lastSystemEmail: null,
    tag,
    emergency,
    ...overrides,
  }
}

export function scored(evalCaseValue: EvalCase, answer: FakeAnswer): Scored {
  return {
    case: evalCaseValue,
    intent: verdict(answer.tag, answer.probability),
    safety: { emergency: answer.emergency, model: 'fake-safety' },
  }
}

export function fakeClassifier(answers: Record<string, FakeAnswer>): Classifier {
  const answerFor = (text: string) => {
    const id = text.replace('Synthetic test email ', '')
    const answer = answers[id]
    if (!answer) throw new Error(`no fake answer for ${id}`)
    return answer
  }
  return {
    classifyIntent: async (input) => {
      const answer = answerFor(input.messages[0].text)
      return verdict(answer.tag, answer.probability)
    },
    checkSafety: async (input) => ({
      emergency: answerFor(input.messages[0].text).emergency,
      model: 'fake-safety',
    }),
  }
}
