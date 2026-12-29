import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { Submission } from '@/db/types'
import { approvalSendsAmazonForm } from '@/lib/amazon-form'

interface AmazonFormAnswerProps {
  order: Pick<Submission, 'status' | 'amazonFormRequested' | 'notePurpose'>
  value: string
  onChange: (answer: string) => void
  disabled?: boolean
}

export function AmazonFormAnswer({ order, value, onChange, disabled }: AmazonFormAnswerProps) {
  if (!approvalSendsAmazonForm(order)) return null
  return (
    <div className="space-y-2">
      <Label htmlFor="amazon-form-answer">Amazon form A2: health condition (required)</Label>
      <Textarea
        id="amazon-form-answer"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        rows={2}
        required
      />
      <p className="text-muted-foreground text-xs">
        This patient asked for the Amazon form. Your answer prints next to &quot;Other –
        explain&quot;, and the form goes out in a second email.
      </p>
    </div>
  )
}
