import { env } from '@/lib/env'

export const DECISION_MODELS = ['telnyx/decision-flash', 'telnyx/decision-pro'] as const
export type DecisionModel = (typeof DECISION_MODELS)[number]

export const DECISION_URL = 'https://api.telnyx.com/v2/ai/typesafe/v1/systemone'
const MAX_RESPONSE_BYTES = 1024 * 1024
const SUM_TOLERANCE = 0.001
const TIMEOUT_MS = 100_000

export type ChoiceQuestion<L extends string> = {
  type: 'choice'
  instructions: string
  criteria: Record<L, string>
}

export type NoulQuestion = { type: 'noul'; instructions: string }

export type ChoiceAnswer<L extends string> = {
  choice: L
  probabilities: Record<L, number>
  model: DecisionModel
}

export type NoulAnswer = { noul: number; model: DecisionModel }

export class DecisionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DecisionError'
  }
}

export async function decideChoice<L extends string>(
  model: DecisionModel,
  state: unknown,
  question: ChoiceQuestion<L>
): Promise<ChoiceAnswer<L>> {
  const answer = await ask(model, state, question)
  const labels = Object.keys(question.criteria) as L[]
  return { ...parseChoice(answer, labels), model }
}

export async function decideNoul(
  model: DecisionModel,
  state: unknown,
  question: NoulQuestion
): Promise<NoulAnswer> {
  const answer = await ask(model, state, question)
  return { noul: parseNoul(answer), model }
}

async function ask(
  model: DecisionModel,
  state: unknown,
  question: ChoiceQuestion<string> | NoulQuestion
): Promise<unknown> {
  const apiKey = env.TELNYX_INFERENCE_API_KEY
  if (!apiKey) throw new DecisionError('TELNYX_INFERENCE_API_KEY is not set')
  const response = await fetch(DECISION_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, state, questions: { answer: question } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new DecisionError(`Decision model returned ${response.status}: ${errorMessage(text)}`)
  }
  return readAnswer(text, model)
}

function readAnswer(text: string, model: DecisionModel): unknown {
  if (text.length > MAX_RESPONSE_BYTES) throw new DecisionError('Response too large')
  const body = parseJson(text, () => {
    throw new DecisionError('Response is not JSON')
  })
  if (!isRecord(body) || !isRecord(body.answers)) throw new DecisionError('Missing answers')
  if (body.model !== model) {
    throw new DecisionError(`Asked ${model} but ${String(body.model)} answered`)
  }
  const ids = Object.keys(body.answers)
  if (ids.length !== 1 || ids[0] !== 'answer') throw new DecisionError('Unexpected answer ids')
  return body.answers.answer
}

function parseNoul(answer: unknown): number {
  if (!isRecord(answer) || answer.type !== 'noul') throw new DecisionError('Invalid answer type')
  if (!isProbability(answer.noul)) throw new DecisionError('Invalid probability')
  return answer.noul
}

function parseChoice<L extends string>(
  answer: unknown,
  labels: readonly L[]
): { choice: L; probabilities: Record<L, number> } {
  if (!isRecord(answer) || answer.type !== 'choice') throw new DecisionError('Invalid answer type')
  const probabilities = answer.probabilities
  if (!isRecord(probabilities)) throw new DecisionError('Invalid probabilities')
  const keys = Object.keys(probabilities)
  const values = Object.values(probabilities)
  if (
    keys.length !== labels.length ||
    !labels.every((label) => Object.hasOwn(probabilities, label)) ||
    !values.every(isProbability) ||
    Math.abs(values.reduce((sum, value) => sum + value, 0) - 1) > SUM_TOLERANCE
  ) {
    throw new DecisionError('Invalid probabilities')
  }
  const choice = labels.find((label) => label === answer.choice)
  if (choice === undefined || probabilities[choice] !== Math.max(...values)) {
    throw new DecisionError('Invalid choice')
  }
  return { choice, probabilities: probabilities as Record<L, number> }
}

function errorMessage(text: string): string {
  const body = parseJson(text, () => null)
  if (isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string') {
    return body.error.message
  }
  return 'no error message'
}

function parseJson(text: string, onError: () => unknown): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return onError()
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProbability(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}
