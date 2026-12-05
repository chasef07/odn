import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { INTENT_TAGS, LAST_SYSTEM_EMAILS } from './contract'

export const evalCaseSchema = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1),
  lastSystemEmail: z.enum(LAST_SYSTEM_EMAILS).nullable(),
  tag: z.enum(INTENT_TAGS),
  emergency: z.boolean(),
})

export type EvalCase = z.infer<typeof evalCaseSchema>

export function parseCases(jsonl: string): EvalCase[] {
  const cases: EvalCase[] = []
  const ids = new Set<string>()
  jsonl.split('\n').forEach((line, index) => {
    if (line.trim() === '') return
    const where = `line ${index + 1}`
    let json: unknown
    try {
      json = JSON.parse(line)
    } catch {
      throw new Error(`${where}: not valid JSON`)
    }
    const parsed = evalCaseSchema.safeParse(json)
    if (!parsed.success) throw new Error(`${where}: ${z.prettifyError(parsed.error)}`)
    if (ids.has(parsed.data.id)) throw new Error(`${where}: duplicate id ${parsed.data.id}`)
    ids.add(parsed.data.id)
    cases.push(parsed.data)
  })
  if (cases.length === 0) throw new Error('no cases in the file')
  return cases
}

export async function readCases(path: string): Promise<EvalCase[]> {
  const text = await readFile(path, 'utf8')
  try {
    return parseCases(text)
  } catch (error) {
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function toJsonl(cases: EvalCase[]): string {
  return cases.map((c) => JSON.stringify(evalCaseSchema.parse(c))).join('\n') + '\n'
}
