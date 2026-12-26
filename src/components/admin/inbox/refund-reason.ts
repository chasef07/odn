import type { ChangeRequest, DenialReasonChoice } from '@/db/types'

export function refundReasonFor(
  request: Pick<ChangeRequest, 'kind' | 'proposed'>
): DenialReasonChoice {
  const { kind, proposed } = request
  const said =
    kind === 'REFUND' &&
    typeof proposed === 'object' &&
    proposed !== null &&
    !Array.isArray(proposed)
      ? proposed.reason
      : null
  if (said === 'not_accepted') return 'Refund (Denial)'
  if (said === 'duplicate_charge') return 'Duplicate'
  return 'Refund (Customer)'
}

export function mentionsRefund(text: string): boolean {
  return /refund|money back|reimburs|reembols/i.test(text)
}

export const REFUND_STAYS_OPEN = 'The patient also asked for a refund. That request stays open.'
