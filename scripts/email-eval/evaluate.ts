import { readCases, type EvalCase } from './cases'
import type { ClassifyInput, Classifier } from './contract'
import { buildReport, renderMarkdown, type Report, type Scored } from './report'

export const SENT_AT = '2026-12-01T15:00:00.000Z'

export function toClassifyInput(evalCase: EvalCase): ClassifyInput {
  return {
    messages: [{ from: 'patient', text: evalCase.text, sentAt: SENT_AT }],
    lastSystemEmail: evalCase.lastSystemEmail,
  }
}

async function scoreOne(evalCase: EvalCase, classifier: Classifier): Promise<Scored> {
  const input = toClassifyInput(evalCase)
  try {
    const [intent, safety] = await Promise.all([
      classifier.classifyIntent(input),
      classifier.checkSafety(input),
    ])
    return { case: evalCase, intent, safety }
  } catch (error) {
    throw new Error(
      `case ${evalCase.id}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error }
    )
  }
}

export async function scoreCases(
  cases: EvalCase[],
  classifier: Classifier,
  concurrency = 4
): Promise<Scored[]> {
  const scored: Scored[] = new Array(cases.length)
  let next = 0
  const worker = async () => {
    while (next < cases.length) {
      const index = next++
      scored[index] = await scoreOne(cases[index], classifier)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, cases.length) }, worker))
  return scored
}

export async function runEval(
  path: string,
  classifier: Classifier,
  concurrency?: number
): Promise<{ report: Report; markdown: string }> {
  const cases = await readCases(path)
  const report = buildReport(await scoreCases(cases, classifier, concurrency))
  return { report, markdown: renderMarkdown(report) }
}
