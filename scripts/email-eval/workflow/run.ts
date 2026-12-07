import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { ModelDeps, ProcessEmail } from './contract'
import { renderWorkflowMarkdown, runWorkflowEval, type Models } from './evaluate'
import { readScenarios } from './scenarios'

const USAGE =
  'Usage: npx tsx scripts/email-eval/workflow/run.ts <scenarios.jsonl> --pipeline <module.ts> --out <dir> [--fake-models] [--concurrency 4]'

async function loadPipeline(
  modulePath: string,
  fake: boolean
): Promise<{ processEmail: ProcessEmail; models: Models }> {
  const mod: Record<string, unknown> = await import(pathToFileURL(resolve(modulePath)).href)
  const { processEmail, liveDeps } = mod
  if (typeof processEmail !== 'function') {
    throw new Error(`${modulePath} must export a processEmail function`)
  }
  if (fake) return { processEmail: processEmail as ProcessEmail, models: { kind: 'fake' } }
  if (typeof liveDeps !== 'function') {
    throw new Error(
      `${modulePath} must export liveDeps for a real-model run, or pass --fake-models`
    )
  }
  const live = (liveDeps as () => ModelDeps)()
  return {
    processEmail: processEmail as ProcessEmail,
    models: {
      kind: 'real',
      deps: {
        checkSafety: live.checkSafety,
        classifyIntent: live.classifyIntent,
        extract: live.extract,
      },
    },
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      pipeline: { type: 'string' },
      out: { type: 'string' },
      'fake-models': { type: 'boolean', default: false },
      concurrency: { type: 'string', default: '4' },
    },
  })
  const concurrency = Number(values.concurrency)
  if (
    positionals.length !== 1 ||
    !values.pipeline ||
    !values.out ||
    !Number.isInteger(concurrency) ||
    concurrency < 1
  ) {
    throw new Error(USAGE)
  }
  const scenarios = await readScenarios(positionals[0])
  const { processEmail, models } = await loadPipeline(values.pipeline, values['fake-models'])
  const report = await runWorkflowEval(scenarios, processEmail, models, concurrency)
  const markdown = renderWorkflowMarkdown(report)
  await mkdir(values.out, { recursive: true })
  await writeFile(join(values.out, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  await writeFile(join(values.out, 'report.md'), markdown)
  console.log(markdown)
  console.log(`Wrote report.json and report.md to ${values.out}`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
