import { DATE_TAGS, INTENT_TAGS, type GateConfig, type IntentTag } from './classify'

type TagFlag = { enabled: boolean; threshold: number; review: boolean }

const on = { enabled: true, threshold: 0.7, review: false } as const
const off = { enabled: false, threshold: 0.7, review: false } as const
const ownerReview = { enabled: true, threshold: 0.7, review: true } as const

export const PRODUCTION_TAGS: Record<IntentTag, TagFlag> = {
  note_status: on,
  issue_or_eval_date: on,
  date_over_7_days: on,
  change_dob: ownerReview,
  change_purpose: ownerReview,
  name_correction: on,
  accommodations: on,
  duplicate_submission: on,
  denied_followup: on,
  general_question: on,
  maybe_reply: on,
  dates_wrong: on,
  extension: on,
  diagnosis_change: on,
  refund: on,
  employer_declined: on,
  form: on,
  under_18: on,
  employer_verification: off,
  technical_issue: off,
  other: off,
}

export function gateFrom(tags: Record<IntentTag, TagFlag>): GateConfig {
  return {
    thresholds: Object.fromEntries(INTENT_TAGS.map((tag) => [tag, tags[tag].threshold])) as Record<
      IntentTag,
      number
    >,
    margin: 0.2,
    enabled: INTENT_TAGS.filter((tag) => tags[tag].enabled),
    families: [DATE_TAGS],
    review: INTENT_TAGS.filter((tag) => tags[tag].review),
  }
}

export const PRODUCTION_GATE: GateConfig = gateFrom(PRODUCTION_TAGS)
