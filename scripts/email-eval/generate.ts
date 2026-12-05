import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { generateText, Output, type LanguageModel } from 'ai'
import { generatorModel } from './model'
import { toJsonl, type EvalCase } from './cases'
import {
  buildPrompt,
  generatedSchema,
  SYSTEM_PROMPT,
  TARGETS,
  toCases,
  type Target,
} from './prompts'

const ATTEMPTS = 3
const MAX_OUTPUT_TOKENS = 32000
const DEFAULT_OUT = 'scripts/email-eval/fixtures/synthetic.jsonl'
const USAGE = `Usage: npx tsx scripts/email-eval/generate.ts [--per-tag 20] [--out ${DEFAULT_OUT}]`

async function generateTarget(
  model: LanguageModel,
  target: Target,
  count: number
): Promise<EvalCase[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { output } = await generateText({
        model,
        system: SYSTEM_PROMPT,
        prompt: buildPrompt(target, count),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        output: Output.object({ schema: generatedSchema }),
      })
      return toCases(target, output, count)
    } catch (error) {
      if (attempt >= ATTEMPTS) throw error
      console.warn(
        `${target}: attempt ${attempt} failed, retrying: ${error instanceof Error ? error.message : error}`
      )
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'per-tag': { type: 'string', default: '20' },
      out: { type: 'string', default: DEFAULT_OUT },
    },
  })
  const perTag = Number(values['per-tag'])
  if (!Number.isInteger(perTag) || perTag < 1) throw new Error(USAGE)
  const model = generatorModel()
  const cases: EvalCase[] = []
  for (const target of TARGETS) {
    cases.push(...(await generateTarget(model, target, perTag)))
    console.log(`${target}: ${perTag} emails`)
  }
  await mkdir(dirname(values.out), { recursive: true })
  await writeFile(values.out, toJsonl(cases))
  console.log(`Wrote ${cases.length} emails to ${values.out}`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
