import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { APPROVAL_EMAILS, type ApprovalEmailChoice } from '@/lib/approval-emails'

interface ApprovalEmailSelectProps {
  value: ApprovalEmailChoice
  onChange: (choice: ApprovalEmailChoice) => void
  disabled?: boolean
}

export function ApprovalEmailSelect({ value, onChange, disabled }: ApprovalEmailSelectProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor="approval-email">Email to patient</Label>
      <Select
        value={value}
        onValueChange={(next) => onChange(next as ApprovalEmailChoice)}
        disabled={disabled}
      >
        <SelectTrigger id="approval-email" className="max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {APPROVAL_EMAILS.map((email) => (
            <SelectItem key={email.value} value={email.value}>
              {email.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
