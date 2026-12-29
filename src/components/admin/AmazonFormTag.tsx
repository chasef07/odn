import type { Submission } from '@/db/types'
import { wantsAmazonForm } from '@/lib/amazon-form'

interface AmazonFormTagProps {
  order: Pick<Submission, 'amazonFormRequested' | 'notePurpose'>
}

export function AmazonFormTag({ order }: AmazonFormTagProps) {
  if (!wantsAmazonForm(order)) return null
  return (
    <span className="inline-flex items-center rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-800">
      Amazon form
    </span>
  )
}
