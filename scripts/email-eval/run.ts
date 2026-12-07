import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { Classifier } from './contract'
import { runEval } from './evaluate'

const USAGE =
  'Usage: npx tsx scripts/email-eval/run.ts <cases.jsonl> --classifier <module.ts> --out <dir> [--concurrency 4]'

async function loadClassifier(modulePath: string): Promise<Classifier> {
  const mod: Record<string, unknown> = await import(pathToFileURL(resolve(modulePath)).href)
  const { classifyIntent, checkSafety } = mod
  if (typeof classifyIntent !== 'function' || typeof checkSafety !== 'function') {
    throw new Error(`${modulePath} must export classifyIntent and checkSafety functions`)
  }
  return {
    classifyIntent: (input) => classifyIntent(input),
    checkSafety: (input) => checkSafety(input),
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      classifier: { type: 'string' },
      out: { type: 'string' },
      concurrency: { type: 'string', default: '4' },
    },
  })
  const [casesPath] = positionals
  const concurrency = Number(values.concurrency)
  if (
    positionals.length !== 1 ||
    !values.classifier ||
    !values.out ||
    !Number.isInteger(concurrency) ||
    concurrency < 1
  ) {
    throw new Error(USAGE)
  }
  const classifier = await loadClassifier(values.classifier)
  const { report, markdown } = await runEval(casesPath, classifier, concurrency)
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
