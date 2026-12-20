import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SupportIssueButtons } from '../SupportIssueButtons'
import { ASK_FOR_INFO } from '@/lib/email-agent/decisions'

const resolveIssue = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/app/admin/changes/actions', () => ({ resolveIssue }))

beforeEach(() => {
  resolveIssue.mockReset()
  resolveIssue.mockResolvedValue({ ok: true })
})

describe('SupportIssueButtons', () => {
  it('shows the prewritten question in an editable box and sends only the edited text', async () => {
    const user = userEvent.setup()
    render(<SupportIssueButtons requestId="req_1" kind="dates" refundLabel={null} canAskForInfo />)

    await user.click(screen.getByRole('button', { name: 'Ask patient for more info' }))
    const box = screen.getByRole('textbox', { name: 'Message to the patient' })
    expect(box).toHaveValue(ASK_FOR_INFO.dates)
    expect(resolveIssue).not.toHaveBeenCalled()

    await user.clear(box)
    await user.type(box, 'Which day did you return to work?')
    await user.click(screen.getByRole('button', { name: 'Email this to patient' }))

    expect(resolveIssue).toHaveBeenCalledExactlyOnceWith(
      'req_1',
      'askInfo',
      'Which day did you return to work?'
    )
  })

  it('sends nothing when the question is cancelled', async () => {
    const user = userEvent.setup()
    render(<SupportIssueButtons requestId="req_1" kind="refund" refundLabel={null} canAskForInfo />)

    await user.click(screen.getByRole('button', { name: 'Ask patient for more info' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('textbox')).toBeNull()
    expect(resolveIssue).not.toHaveBeenCalled()
  })
})
