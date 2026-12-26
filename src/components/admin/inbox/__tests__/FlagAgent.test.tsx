import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FlagView } from '../agent-flags'
import { FlagAgent } from '../FlagAgent'

const actions = vi.hoisted(() => ({ flagAgent: vi.fn(), editFlag: vi.fn(), removeFlag: vi.fn() }))
vi.mock('@/app/admin/_actions/agent-flags', () => actions)

beforeEach(() => {
  vi.resetAllMocks()
})

const flag = (change: Partial<FlagView>): FlagView => ({
  id: 'f1',
  messageId: 'm1',
  reason: 'WORDING',
  text: 'We fixed your dates.',
  byline: 'Flagged by ava@example.test, Dec 1',
  mine: false,
  ...change,
})

describe('FlagAgent', () => {
  it('needs the wording before it saves, and keeps what was typed when the server does not answer', async () => {
    const user = userEvent.setup()
    actions.flagAgent.mockRejectedValueOnce(new Error('connection lost'))
    render(<FlagAgent caseId="case_1" messageId="m1" flags={[]} />)

    await user.click(screen.getByRole('button', { name: 'Flag this reply' }))
    await user.click(screen.getByLabelText("I'd word this differently"))
    expect(screen.getByRole('button', { name: 'Save flag' })).toHaveProperty('disabled', true)
    await user.type(screen.getByLabelText('What you would say'), 'We fixed it.')
    await user.click(screen.getByRole('button', { name: 'Save flag' }))

    expect(actions.flagAgent).toHaveBeenCalledWith('case_1', 'm1', {
      reason: 'WORDING',
      text: 'We fixed it.',
    })
    expect((await screen.findByRole('alert')).textContent).toContain('The server did not answer')
    expect(screen.getByLabelText('What you would say')).toHaveProperty('value', 'We fixed it.')

    actions.flagAgent.mockResolvedValueOnce({
      ok: true,
      flag: flag({ text: 'We fixed it.', mine: true }),
    })
    await user.click(screen.getByRole('button', { name: 'Save flag' }))
    expect(await screen.findByRole('button', { name: 'Edit' })).not.toBeNull()
    expect(screen.getByText('We fixed it.')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Flag this reply' })).toBeNull()
  })

  it('shows every flag, and offers Edit and Remove only on your own', async () => {
    const user = userEvent.setup()
    const mine = flag({ id: 'f2', reason: 'SHOULD_HANDLE', text: 'Simple resend', mine: true })
    actions.editFlag.mockResolvedValue({ ok: true, flag: mine })
    actions.removeFlag.mockResolvedValue({ ok: true, flag: null })
    render(
      <FlagAgent
        caseId="case_1"
        messageId="m1"
        flags={[flag({}), flag({ id: 'f2', reason: 'SHOULD_HANDLE', text: '', mine: true })]}
      />
    )

    expect(screen.getAllByText(/Flagged by ava@example.test/)).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    await user.type(screen.getByLabelText('Note (optional)'), 'Simple resend')
    await user.click(screen.getByRole('button', { name: 'Save flag' }))

    expect(actions.editFlag).toHaveBeenCalledWith('f2', {
      reason: 'SHOULD_HANDLE',
      text: 'Simple resend',
    })

    await user.dblClick(await screen.findByRole('button', { name: 'Remove' }))
    expect(screen.getByText('Simple resend')).not.toBeNull()
    expect(actions.removeFlag).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Yes, remove it' }))
    expect(actions.removeFlag).toHaveBeenCalledWith('f2')
    await waitFor(() => expect(screen.queryByText('Simple resend')).toBeNull())
  })
})
