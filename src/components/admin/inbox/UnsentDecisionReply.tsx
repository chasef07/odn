import { ActionButton } from '@/components/admin/inbox/ActionButton'
import { retryDecisionReply } from '@/app/admin/changes/actions'
import { holdsDecisionReply } from '@/db/support-case-lifecycle'
import type { SupportCase } from '@/db/types'
import { templateLabel } from '@/lib/email-agent/labels'

export function UnsentDecisionReply({
  supportCase,
}: {
  supportCase: Pick<SupportCase, 'id' | 'draftedAt' | 'draftBody' | 'draftTemplateId'>
}) {
  if (!supportCase.draftedAt || !supportCase.draftBody || !holdsDecisionReply(supportCase)) {
    return null
  }
  const label = templateLabel(supportCase.draftTemplateId)
  return (
    <section
      aria-label="Email not sent"
      role="alert"
      className="mb-6 rounded-lg border-2 border-red-300 bg-red-50 p-4"
    >
      <p className="text-sm font-semibold text-red-900">
        Email not sent: Jason&apos;s reply{label && ` (${label})`}
      </p>
      <p className="text-muted-foreground mb-2 text-xs">
        The decision is saved. Only the email to the patient failed. Retry sends this exact text; it
        does not decide again.
      </p>
      <p className="mb-3 text-sm whitespace-pre-wrap">{supportCase.draftBody}</p>
      <ActionButton label="Retry sending" action={retryDecisionReply.bind(null, supportCase.id)} />
    </section>
  )
}
