import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { EmailHistory } from '../EmailHistory'
import { AT, message, ORDER, outcomeWith, request } from './fixtures'

const cases = vi.hoisted(() => vi.fn())

vi.mock('@/db/email-history', () => ({ HISTORY_CASES: 20, listOrderEmailCases: cases }))
vi.mock('@/db/support-cases', () => ({
  listCaseMessages: async (id: string) => [
    message(`${id}-1`, { body: `Question on ${id}` }),
    message(`${id}-2`, {
      direction: 'OUTBOUND',
      from: 'agent',
      outcome: { ...outcomeWith({}), toJason: { reason: 'refund' } },
    }),
  ],
  listCaseChangeRequests: async (id: string) => [
    request(`${id}-r`, { kind: 'REFUND', status: 'DECLINED', decidedBy: 'doctor@example.test' }),
  ],
}))

it('shows each case with its emails, decisions and what the agent did, and marks another order', async () => {
  const found = { patientEmail: 'pat@example.com', status: 'CLOSED', createdAt: AT }
  cases.mockResolvedValue([
    { ...found, id: 'mine', aboutOrder: true },
    { ...found, id: 'other', aboutOrder: false },
  ])

  render(await EmailHistory({ order: ORDER }))

  const [mine, other] = screen
    .getAllByRole('link', { name: 'Open this case', hidden: true })
    .map((link) => link.closest('details') as HTMLElement)
  expect(within(mine).getByText('Question on mine')).not.toBeNull()
  expect(mine.textContent).toContain('declined by doctor@example.test')
  expect(within(mine).getByText('What the agent did')).not.toBeNull()
  expect(mine.textContent).not.toContain('not linked to this order')
  expect(other.textContent).toContain('not linked to this order')
})

it('says when there are no emails', async () => {
  cases.mockResolvedValue([])
  render(await EmailHistory({ order: ORDER }))
  expect(screen.getByText('No support emails from this patient.')).not.toBeNull()
})
