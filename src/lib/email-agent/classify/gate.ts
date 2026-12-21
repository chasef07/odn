import type { IntentTag, IntentVerdict } from './questions'

export type GateConfig = {
  thresholds: Record<IntentTag, number>
  margin: number
  enabled: readonly IntentTag[]
  families?: readonly (readonly IntentTag[])[]
  review?: readonly IntentTag[]
}

export type GateResult =
  { pass: true; tag: IntentTag } | { pass: false; unsure: boolean; reason: string }

export function gate(verdict: IntentVerdict, config: GateConfig): GateResult {
  const { tag, probabilities } = verdict
  const family = config.families?.find((tags) => tags.includes(tag)) ?? [tag]
  const top = family.reduce((sum, member) => sum + probabilities[member], 0)
  const name = family.length > 1 ? `${tag} (with its related tags)` : tag
  const threshold = config.thresholds[tag]
  if (top < threshold) {
    return {
      pass: false,
      unsure: true,
      reason: `${name} at ${top.toFixed(2)} is below its threshold ${threshold}`,
    }
  }
  const [runnerUp, second] = Object.entries(probabilities)
    .filter(([other]) => !family.includes(other as IntentTag))
    .sort(([, a], [, b]) => b - a)[0]
  if (top - second < config.margin) {
    return {
      pass: false,
      unsure: true,
      reason: `${name} at ${top.toFixed(2)} leads ${runnerUp} at ${second.toFixed(2)} by less than ${config.margin}`,
    }
  }
  if (!config.enabled.includes(tag)) {
    return { pass: false, unsure: false, reason: `${tag} is switched off` }
  }
  return { pass: true, tag }
}
