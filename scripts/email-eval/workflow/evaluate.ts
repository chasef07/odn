import { INTENT_TAGS, type GateConfig, type IntentTag } from '@/lib/email-agent/classify'
import type { Outcome, processEmail } from '@/lib/email-agent/pipeline'
import type { Scenario } from './scenarios'
import { CHECKS, scoreOutcome, type Check, type ScenarioScore } from './score'
import { buildWorld, countCalls, fakeModels, type ModelCalls, type ModelDeps } from './world'

export type ProcessEmail = typeof processEmail

export const EVAL_GATE: GateConfig = {
  thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, 0.7])) as Record<IntentTag, number>,
  margin: 0.2,
  enabled: INTENT_TAGS,
}

export type Models = { kind: 'fake' } | { kind: 'real'; deps: ModelDeps }

export type ScenarioResult = {
  id: string
  covers: string
  score: ScenarioScore
  error: string | null
  ms: number
}

export type WorkflowReport = {
  total: number
  models: 'fake' | 'real'
  allChecksPassed: number
  checks: Record<Check, { passed: number; scored: number; rate: number | null }>
  failures: ScenarioResult[]
  modelCalls: ModelCalls
  durationMs: number
}

function crashed(error: string): ScenarioScore {
  const failed = { pass: false, expected: 'an Outcome', actual: `threw: ${error}` }
  return Object.fromEntries(CHECKS.map((check) => [check, failed])) as ScenarioScore
}

export async function runScenario(
  scenario: Scenario,
  processEmail: ProcessEmail,
  models: Models,
  calls: ModelCalls,
  clock: () => number = performance.now.bind(performance)
): Promise<ScenarioResult> {
  const world = buildWorld(scenario)
  const modelDeps = countCalls(models.kind === 'fake' ? fakeModels(scenario) : models.deps, calls)
  const started = clock()
  let outcome: Outcome
  try {
    outcome = await processEmail(
      scenario.email,
      { ...world.deps, ...modelDeps },
      { mode: scenario.mode, gate: EVAL_GATE }
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      id: scenario.id,
      covers: scenario.covers,
      score: crashed(message),
      error: message,
      ms: clock() - started,
    }
  }
  return {
    id: scenario.id,
    covers: scenario.covers,
    score: scoreOutcome(
      scenario.expected,
      outcome,
      scenario.mode,
      world.resendCalls,
      models.kind === 'real'
    ),
    error: null,
    ms: clock() - started,
  }
}

export function buildWorkflowReport(
  results: ScenarioResult[],
  models: Models['kind'],
  modelCalls: ModelCalls,
  durationMs: number
): WorkflowReport {
  const total = results.length
  const checks = Object.fromEntries(
    CHECKS.map((check) => {
      const scored = results.filter((r) => r.score[check].pass !== null).length
      const passed = results.filter((r) => r.score[check].pass === true).length
      return [check, { passed, scored, rate: scored === 0 ? null : passed / scored }]
    })
  ) as WorkflowReport['checks']
  const failures = results.filter((r) => CHECKS.some((check) => r.score[check].pass === false))
  return {
    total,
    models,
    allChecksPassed: total - failures.length,
    checks,
    failures,
    modelCalls,
    durationMs,
  }
}

export async function runWorkflowEval(
  scenarios: Scenario[],
  processEmail: ProcessEmail,
  models: Models,
  concurrency = 4
): Promise<WorkflowReport> {
  const calls: ModelCalls = { checkSafety: 0, classifyIntent: 0, extract: 0, extractRequest: 0 }
  const results: ScenarioResult[] = new Array(scenarios.length)
  const started = performance.now()
  let next = 0
  const worker = async () => {
    while (next < scenarios.length) {
      const index = next++
      results[index] = await runScenario(scenarios[index], processEmail, models, calls)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, scenarios.length) }, worker))
  return buildWorkflowReport(results, models.kind, calls, performance.now() - started)
}

function percent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`
}

function show(value: unknown): string {
  return JSON.stringify(value)
}

export function renderWorkflowMarkdown(report: WorkflowReport): string {
  const lines = [
    `## Workflow eval (${report.models} models)`,
    '',
    `${report.total} scenarios, ${report.allChecksPassed} pass every scored check. ` +
      `Time ${(report.durationMs / 1000).toFixed(1)}s. ` +
      `Model calls: checkSafety ${report.modelCalls.checkSafety}, ` +
      `classifyIntent ${report.modelCalls.classifyIntent}, extract ${report.modelCalls.extract}, ` +
      `extractRequest ${report.modelCalls.extractRequest}. ` +
      'Cost: the deps report no usage, so cost is the calls above times their price.',
    '',
    ...(report.models === 'fake'
      ? [
          "Fake models answer from each scenario's expected values, so this run tests routing only: tag and extracted are not scored.",
          '',
        ]
      : []),
    '| Check | Passed | Rate |',
    '| --- | ---: | ---: |',
    ...CHECKS.map((check) =>
      report.checks[check].rate === null
        ? `| ${check} | not scored | |`
        : `| ${check} | ${report.checks[check].passed}/${report.checks[check].scored} | ${percent(report.checks[check].rate)} |`
    ),
    '',
  ]
  if (report.failures.length === 0) {
    lines.push('No failing scenarios.', '')
    return lines.join('\n')
  }
  lines.push('### Failing scenarios', '')
  for (const failure of report.failures) {
    lines.push(`**${failure.id}** (${failure.covers})`, '')
    for (const check of CHECKS) {
      const result = failure.score[check]
      if (result.pass !== false) continue
      lines.push(
        `- ${check}: expected \`${show(result.expected)}\`, got \`${show(result.actual)}\``
      )
    }
    lines.push('')
  }
  return lines.join('\n')
}
