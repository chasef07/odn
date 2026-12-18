import { autoSendOverride } from '@/db/email-agent-auto-send'
import type { IntentTag } from './classify'

export const AUTO_SEND_BY_DEFAULT: readonly IntentTag[] = ['note_status', 'dates_wrong']

export function autoSendDefault(tag: IntentTag): boolean {
  return AUTO_SEND_BY_DEFAULT.includes(tag)
}

export async function autoSends(tag: IntentTag): Promise<boolean> {
  return (await autoSendOverride(tag)) ?? autoSendDefault(tag)
}
