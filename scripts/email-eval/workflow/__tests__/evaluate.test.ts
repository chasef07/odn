import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ProcessEmail } from '../contract'
import {
  buildWorkflowReport,
  renderWorkflowMarkdown,
  runScenario,
  runWorkflowEval,
} from '../evaluate'
import { parseScenarios, readScenarios, type Scenario } from '../scenarios'
import { processEmail as standIn } from '../stand-in-pipeline'
import { buildWorld, fakeModels } from '../world'

const SCENARIOS = join(__dirname, '..', 'scenarios.jsonl')

async function scenario(id: string): Promise<Scenario> {
  const found = (await readScenarios(SCENARIOS)).find((s) => s.id === id)
  if (!found) throw new Error(`no scenario ${id}`)
  return found
}

const calls = () => ({ checkSafety: 0, classifyIntent: 0, extract: 0 })

describe('committed scenarios', () => {
  it('has at least 30, covering every case the issue lists', async () => {
    const scenarios = await readScenarios(SCENARIOS)
    expect(scenarios.length).toBeGreaterThanOrEqual(30)
    const has = (pick: (s: Scenario) => boolean) => expect(scenarios.some(pick)).toBe(true)
    const status = (s: Scenario, value: string) =>
      s.world.submissions.some((x) => x.status === value)
    has((s) => status(s, 'APPROVED') && s.expected.replyTemplateId === 'note_resent')
    has((s) => s.expected.toJason === 'unverified sender')
    has((s) => s.world.resendFails && s.expected.toJason === 'resend failed')
    has((s) => s.expected.replyTemplateId === 'awaiting_review')
    has((s) => s.expected.replyTemplateId === 'awaiting_review_offline')
    has((s) => s.expected.replyTemplateId === 'maybe_question')
    has((s) => s.expected.toJason === 'denied')
    has((s) => s.expected.replyTemplateId === 'ask_reference')
    has((s) => s.expected.replyTemplateId === 'ask_which_submission')
    has((s) => s.expected.toJason === 'emergency')
    has((s) => s.expected.toJason === 'gate')
    has((s) => s.expected.toJason === 'no workflow')
  })

  it('all pass against the stand-in pipeline with fake models', async () => {
    const report = await runWorkflowEval(await readScenarios(SCENARIOS), standIn, {
      kind: 'fake',
    })
    expect(report.failures).toEqual([])
    expect(report.allChecksPassed).toBe(report.total)
  })
})

describe('parseScenarios', () => {
  const line = async (edit: (s: Scenario) => void) => {
    const s = structuredClone(await scenario('approved-on-file'))
    edit(s)
    return JSON.stringify(s)
  }

  it('refuses non-synthetic data', async () => {
    await expect(
      line((s) => (s.email.from = 'someone@gmail.com')).then(parseScenarios)
    ).rejects.toThrow('example.com')
    await expect(
      line((s) => (s.world.submissions[0].email = 'someone@gmail.com')).then(parseScenarios)
    ).rejects.toThrow('example.com')
    await expect(
      line((s) => (s.email.bodyText = 'my number is 123-45-6789')).then(parseScenarios)
    ).rejects.toThrow('SSN')
    await expect(
      line((s) => (s.email.bodyText = 'call 212-867-5309')).then(parseScenarios)
    ).rejects.toThrow('555-01xx')
    expect(
      parseScenarios(await line((s) => (s.email.bodyText = 'call 212-555-0150')))
    ).toHaveLength(1)
  })

  it('refuses an expected outcome with neither reply nor Jason, duplicates and bad JSON', async () => {
    await expect(
      line((s) => (s.expected.replyTemplateId = null)).then(parseScenarios)
    ).rejects.toThrow('either reply or go to Jason')
    const ok = await line(() => undefined)
    expect(() => parseScenarios(`${ok}\n${ok}`)).toThrow('duplicate id')
    expect(() => parseScenarios('{')).toThrow('line 1: not valid JSON')
    expect(() => parseScenarios('\n')).toThrow('no scenarios')
  })
})

describe('world', () => {
  it('matches submissions on every given field, case-insensitively', async () => {
    const { deps } = buildWorld(await scenario('approved-on-file'))
    expect(await deps.findSubmissions({ email: 'JORDAN.VALE@example.com' })).toHaveLength(1)
    expect(await deps.findSubmissions({ reference: 'a1b2c3d4' })).toHaveLength(1)
    expect(
      await deps.findSubmissions({
        firstName: 'jordan',
        lastName: 'vale',
        dateOfBirth: '1991-03-14',
      })
    ).toHaveLength(1)
    expect(
      await deps.findSubmissions({ email: 'jordan.vale@example.com', dateOfBirth: '1991-03-15' })
    ).toHaveLength(0)
  })

  it('records resend calls and fails them when the world says so', async () => {
    const ok = buildWorld(await scenario('approved-resend-live-ok'))
    await ok.deps.resendNote('x')
    expect(ok.resendCalls).toEqual(['x'])
    const failing = buildWorld(await scenario('approved-resend-fails'))
    await expect(failing.deps.resendNote('y')).rejects.toThrow('synthetic resend failure')
  })

  it('fakes models from the expected outcome and the overrides', async () => {
    const low = fakeModels(await scenario('low-confidence-vague'))
    const verdict = await low.classifyIntent({ messages: [], lastSystemEmail: null })
    expect(verdict.probabilities.note_status).toBe(0.45)
    const emergency = fakeModels(await scenario('emergency-chest-pain'))
    expect((await emergency.checkSafety({ messages: [], lastSystemEmail: null })).emergency).toBe(
      0.9
    )
  })
})

describe('runScenario', () => {
  it('fails the actions check when a pipeline calls resendNote in dry-run', async () => {
    const leaky: ProcessEmail = async (email, deps, opts) => {
      await deps.resendNote('leak')
      return standIn(email, deps, opts)
    }
    const result = await runScenario(
      await scenario('approved-on-file'),
      leaky,
      { kind: 'fake' },
      calls()
    )
    expect(result.score.actions.pass).toBe(false)
    expect(result.score.reply.pass).toBe(true)
  })

  it('fails every check with the error when the pipeline throws', async () => {
    const broken: ProcessEmail = async () => {
      throw new Error('boom')
    }
    const result = await runScenario(
      await scenario('approved-on-file'),
      broken,
      { kind: 'fake' },
      calls()
    )
    expect(result.error).toBe('boom')
    expect(Object.values(result.score).every((r) => !r.pass)).toBe(true)
  })

  it('uses real model deps when given, counting calls', async () => {
    const counted = calls()
    const fake = fakeModels(await scenario('approved-on-file'))
    await runScenario(
      await scenario('approved-on-file'),
      standIn,
      { kind: 'real', deps: fake },
      counted
    )
    expect(counted).toEqual({ checkSafety: 1, classifyIntent: 1, extract: 1 })
  })
})

describe('report', () => {
  it('gives per-check rates and a diff for each failing scenario', async () => {
    const wrongReply: ProcessEmail = async (email, deps, opts) => {
      const outcome = await standIn(email, deps, opts)
      return { ...outcome, reply: outcome.reply && { ...outcome.reply, templateId: 'wrong' } }
    }
    const results = [
      await runScenario(await scenario('approved-on-file'), standIn, { kind: 'fake' }, calls()),
      await runScenario(await scenario('pending-in-hours'), wrongReply, { kind: 'fake' }, calls()),
    ]
    const report = buildWorkflowReport(results, 'fake', calls(), 1500)
    expect(report.checks.reply).toEqual({ passed: 1, rate: 0.5 })
    expect(report.checks.tag).toEqual({ passed: 2, rate: 1 })
    expect(report.failures.map((f) => f.id)).toEqual(['pending-in-hours'])
    const markdown = renderWorkflowMarkdown(report)
    expect(markdown).toContain('| reply | 1/2 | 50.0% |')
    expect(markdown).toContain('**pending-in-hours**')
    expect(markdown).toContain('- reply: expected `"awaiting_review"`, got `"wrong"`')
    expect(markdown).not.toContain('- tag:')
    expect(markdown).toContain('Time 1.5s')
  })

  it('says so when nothing fails', () => {
    const report = buildWorkflowReport([], 'fake', calls(), 0)
    expect(renderWorkflowMarkdown(report)).toContain('No failing scenarios.')
  })
})
