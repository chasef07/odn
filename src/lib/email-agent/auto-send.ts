import { autoSendOverride } from '@/db/email-agent-auto-send'
import type { IntentTag } from './classify'

export const DRAFT_BY_DEFAULT: readonly IntentTag[] = [
  'change_dob',
  'change_purpose',
  'name_correction',
  'under_18',
  'dates_wrong',
  'extension',
  'diagnosis_change',
  'refund',
  'form',
]

export function autoSendDefault(tag: IntentTag): boolean {
  return !DRAFT_BY_DEFAULT.includes(tag)
}

export async function autoSends(tag: IntentTag): Promise<boolean> {
  return (await autoSendOverride(tag)) ?? autoSendDefault(tag)
}
