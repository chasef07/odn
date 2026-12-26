import type { AdminFlagReason } from '@/db/types'

export const FLAG_LABELS: Record<AdminFlagReason, string> = {
  WORDING: "I'd word this differently",
  SHOULD_HANDLE: 'The agent should have handled this',
}
