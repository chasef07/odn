import type { EvalCase } from './cases'
import { INTENT_TAGS, type IntentTag, type IntentVerdict, type SafetyVerdict } from './contract'

export const INTENT_THRESHOLDS = [
  0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 0.97, 0.98, 0.99,
] as const
export const EMERGENCY_THRESHOLDS = [
  0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9,
] as const
export const TARGET_PRECISION = 0.98
export const TARGET_EMERGENCY_RECALL = 1
export const TOP_CONFUSIONS = 10
const CONFUSION_EXAMPLES = 3
const MISSED_SHOWN = 5
const MARKDOWN_THRESHOLDS = [0.5, 0.7, 0.9, 0.95]

export type Scored = { case: EvalCase; intent: IntentVerdict; safety: SafetyVerdict }

export type IntentPoint = {
  threshold: number
  predicted: number
  correct: number
  precision: number | null
  recall: number | null
}

export type IntentTagReport = {
  tag: IntentTag
  support: number
  topCount: number
  sweep: IntentPoint[]
  chosen: { threshold: number; precision: number; recall: number | null; toJason: number } | null
}

export type Confusion = {
  actual: IntentTag
  predicted: IntentTag
  count: number
  examples: string[]
}

export type EmergencyPoint = {
  threshold: number
  flagged: number
  precision: number | null
  recall: number | null
  falseAlarmRate: number | null
  missed: string[]
}

export type Report = {
  total: number
  models: { intent: string[]; safety: string[] }
  targetPrecision: number
  tags: IntentTagReport[]
  overall: {
    automated: number
    automatedCorrect: number
    toJason: number
    precision: number | null
  }
  confusions: Confusion[]
  emergency: {
    support: number
    targetRecall: number
    sweep: EmergencyPoint[]
    chosen: EmergencyPoint | null
  }
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator
}

function topProbability(verdict: IntentVerdict): number {
  return verdict.probabilities[verdict.tag]
}

function tagReport(tag: IntentTag, scored: Scored[]): IntentTagReport {
  const support = scored.filter((s) => s.case.tag === tag).length
  const top = scored.filter((s) => s.intent.tag === tag)
  const sweep = INTENT_THRESHOLDS.map((threshold) => {
    const predicted = top.filter((s) => topProbability(s.intent) >= threshold)
    const correct = predicted.filter((s) => s.case.tag === tag).length
    return {
      threshold,
      predicted: predicted.length,
      correct,
      precision: ratio(correct, predicted.length),
      recall: ratio(correct, support),
    }
  })
  const point = sweep.find((p) => p.precision !== null && p.precision >= TARGET_PRECISION)
  const chosen =
    point && point.precision !== null
      ? {
          threshold: point.threshold,
          precision: point.precision,
          recall: point.recall,
          toJason: (top.length - point.predicted) / top.length,
        }
      : null
  return { tag, support, topCount: top.length, sweep, chosen }
}

function confusions(scored: Scored[]): Confusion[] {
  const pairs = new Map<string, Confusion>()
  for (const s of scored) {
    if (s.intent.tag === s.case.tag) continue
    const key = `${s.case.tag}>${s.intent.tag}`
    const pair = pairs.get(key) ?? {
      actual: s.case.tag,
      predicted: s.intent.tag,
      count: 0,
      examples: [],
    }
    pair.count += 1
    if (pair.examples.length < CONFUSION_EXAMPLES) pair.examples.push(s.case.id)
    pairs.set(key, pair)
  }
  return [...pairs.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        a.actual.localeCompare(b.actual) ||
        a.predicted.localeCompare(b.predicted)
    )
    .slice(0, TOP_CONFUSIONS)
}

function emergencyReport(scored: Scored[]): Report['emergency'] {
  const support = scored.filter((s) => s.case.emergency).length
  const negatives = scored.length - support
  const sweep = EMERGENCY_THRESHOLDS.map((threshold) => {
    const flagged = scored.filter((s) => s.safety.emergency >= threshold)
    const caught = flagged.filter((s) => s.case.emergency).length
    return {
      threshold,
      flagged: flagged.length,
      precision: ratio(caught, flagged.length),
      recall: ratio(caught, support),
      falseAlarmRate: ratio(flagged.length - caught, negatives),
      missed: scored
        .filter((s) => s.case.emergency && s.safety.emergency < threshold)
        .map((s) => s.case.id),
    }
  })
  const chosen =
    sweep.findLast((p) => p.recall !== null && p.recall >= TARGET_EMERGENCY_RECALL) ?? null
  return { support, targetRecall: TARGET_EMERGENCY_RECALL, sweep, chosen }
}

export function buildReport(scored: Scored[]): Report {
  if (scored.length === 0) throw new Error('nothing to report: no scored cases')
  const tags = INTENT_TAGS.map((tag) => tagReport(tag, scored))
  const thresholds = new Map(tags.map((t) => [t.tag, t.chosen?.threshold]))
  const automated = scored.filter((s) => {
    const threshold = thresholds.get(s.intent.tag)
    return threshold !== undefined && topProbability(s.intent) >= threshold
  })
  const automatedCorrect = automated.filter((s) => s.intent.tag === s.case.tag).length
  return {
    total: scored.length,
    models: {
      intent: [...new Set(scored.map((s) => s.intent.model))].sort(),
      safety: [...new Set(scored.map((s) => s.safety.model))].sort(),
    },
    targetPrecision: TARGET_PRECISION,
    tags,
    overall: {
      automated: automated.length,
      automatedCorrect,
      toJason: (scored.length - automated.length) / scored.length,
      precision: ratio(automatedCorrect, automated.length),
    },
    confusions: confusions(scored),
    emergency: emergencyReport(scored),
  }
}

function pct(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${(value * 100).toFixed(1)}%`
}

function missedCell(missed: string[]): string {
  const more = missed.length - MISSED_SHOWN
  return missed.slice(0, MISSED_SHOWN).join(', ') + (more > 0 ? `, +${more} more` : '')
}

function table(header: string[], rows: string[][]): string[] {
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ]
}

export function renderMarkdown(report: Report): string {
  const tagRows = report.tags.map((t) => {
    const at = (threshold: number) => t.sweep.find((p) => p.threshold === threshold)
    return [
      `\`${t.tag}\``,
      String(t.support),
      String(t.topCount),
      ...MARKDOWN_THRESHOLDS.map((threshold) => {
        const p = at(threshold)
        return `${pct(p?.precision)} / ${pct(p?.recall)}`
      }),
      t.chosen ? String(t.chosen.threshold) : 'not reached',
      pct(t.chosen?.recall),
      pct(t.chosen?.toJason),
    ]
  })
  const confusionRows = report.confusions.map((c) => [
    `\`${c.actual}\``,
    `\`${c.predicted}\``,
    String(c.count),
    c.examples.join(', '),
  ])
  const e = report.emergency
  const emergencyRows = e.sweep.map((p) => [
    String(p.threshold),
    String(p.flagged),
    pct(p.precision),
    pct(p.recall),
    pct(p.falseAlarmRate),
    missedCell(p.missed),
  ])
  return [
    '# Email classifier eval',
    '',
    `${report.total} emails. Intent model: ${report.models.intent.join(', ')}. Safety model: ${report.models.safety.join(', ')}.`,
    '',
    `## Intent, per tag`,
    '',
    `Precision / recall when the tag is the top pick and its probability is at least the threshold. "Threshold" is the lowest one that reaches ${pct(report.targetPrecision)} precision; "To Jason" is the share of emails whose top pick is the tag that fall below it.`,
    '',
    ...table(
      [
        'Tag',
        'Support',
        'Top pick',
        ...MARKDOWN_THRESHOLDS.map((t) => `P / R @ ${t}`),
        'Threshold',
        'Recall there',
        'To Jason',
      ],
      tagRows
    ),
    '',
    `With every tag at its threshold: ${report.overall.automated} of ${report.total} automated at ${pct(report.overall.precision)} precision; ${pct(report.overall.toJason)} go to Jason.`,
    '',
    '## Top confusions',
    '',
    ...(confusionRows.length === 0
      ? ['None.']
      : table(['Actual', 'Predicted', 'Count', 'Examples'], confusionRows)),
    '',
    '## Emergency',
    '',
    `${e.support} emergency emails. Chosen threshold, the highest with ${pct(e.targetRecall)} recall: ${e.chosen ? `${e.chosen.threshold} (precision ${pct(e.chosen.precision)}, false alarms ${pct(e.chosen.falseAlarmRate)})` : 'not reached'}.`,
    '',
    ...table(
      ['Threshold', 'Flagged', 'Precision', 'Recall', 'False alarms', 'Missed'],
      emergencyRows
    ),
    '',
  ].join('\n')
}
