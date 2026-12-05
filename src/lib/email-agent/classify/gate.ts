import type { IntentTag, IntentVerdict } from './questions'

export type GateConfig = {
  thresholds: Record<IntentTag, number>
  margin: number
  enabled: readonly IntentTag[]
}

export type GateResult = { pass: true; tag: IntentTag } | { pass: false; reason: string }

export function gate(verdict: IntentVerdict, config: GateConfig): GateResult {
  const { tag, probabilities } = verdict
  const top = probabilities[tag]
  const threshold = config.thresholds[tag]
  if (top < threshold) {
    return {
      pass: false,
      reason: `${tag} at ${top.toFixed(2)} is below its threshold ${threshold}`,
    }
  }
  const [runnerUp, second] = Object.entries(probabilities)
    .filter(([other]) => other !== tag)
    .sort(([, a], [, b]) => b - a)[0]
  if (top - second < config.margin) {
    return {
      pass: false,
      reason: `${tag} at ${top.toFixed(2)} leads ${runnerUp} at ${second.toFixed(2)} by less than ${config.margin}`,
    }
  }
  if (!config.enabled.includes(tag)) {
    return { pass: false, reason: `${tag} is switched off` }
  }
  return { pass: true, tag }
}
