import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { liveDeps, processEmail } from '@/lib/email-agent/pipeline'
import { renderWorkflowMarkdown, runWorkflowEval, type WorkflowReport } from './evaluate'
import { readScenarios } from './scenarios'

const SCENARIOS = join(__dirname, 'scenarios.jsonl')
const OUT = process.env.WORKFLOW_EVAL_OUT
const TELNYX_KEY = process.env.WORKFLOW_EVAL_TELNYX_KEY
const REAL_RUN_TIMEOUT_MS = 600_000

function save(report: WorkflowReport): void {
  if (!OUT) return
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, `${report.models}.json`), JSON.stringify(report, null, 2) + '\n')
  writeFileSync(join(OUT, `${report.models}.md`), renderWorkflowMarkdown(report))
}

describe('workflow eval against the real processEmail', () => {
  it('routes, acts and replies as every scenario expects, with fake models', async () => {
    const report = await runWorkflowEval(await readScenarios(SCENARIOS), processEmail, {
      kind: 'fake',
    })
    save(report)
    expect(report.failures).toEqual([])
  })

  it.skipIf(!TELNYX_KEY)(
    'scores every check with the real Telnyx models',
    async () => {
      vi.stubEnv('TELNYX_INFERENCE_API_KEY', TELNYX_KEY)
      const live = liveDeps({
        sendPatientEmail: async () => {
          throw new Error('The eval never emails a patient')
        },
      })
      const report = await runWorkflowEval(await readScenarios(SCENARIOS), processEmail, {
        kind: 'real',
        deps: {
          checkSafety: live.checkSafety,
          classifyIntent: live.classifyIntent,
          extract: live.extract,
          extractRequest: live.extractRequest,
          extractCorrection: live.extractCorrection,
        },
      })
      save(report)
      expect(report.total).toBeGreaterThan(0)
    },
    REAL_RUN_TIMEOUT_MS
  )
})
