import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'

const markCaseHandled = vi.hoisted(() => vi.fn())
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }))
vi.mock('@/app/admin/changes/actions', () => ({ markCaseHandled }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))

const { MarkHandledButton } = await import('../MarkHandledButton')
const { DecisionNotices } = await import('../DecisionNotices')

const SEEN = {
  requests: [{ id: 'r1', status: 'PENDING' as const, submissionId: null }],
  orders: [],
  lastInboundId: 'm1',
}

beforeEach(() => {
  vi.clearAllMocks()
  render(
    <DecisionNotices>
      <MarkHandledButton caseId="case_1" seen={SEEN} nextHref="/next" />
    </DecisionNotices>
  )
})

it('closes the case in one click and opens the next one', async () => {
  let answer = (_: unknown) => {}
  markCaseHandled.mockReturnValue(new Promise((resolve) => (answer = resolve)))

  await userEvent.dblClick(screen.getByRole('button', { name: 'Mark as handled' }))
  answer({ ok: true, warning: null })

  await waitFor(() => expect(router.push).toHaveBeenCalledExactlyOnceWith('/next'))
  expect(markCaseHandled).toHaveBeenCalledExactlyOnceWith('case_1', SEEN)
})

it('stays on the case and says why when nothing was done', async () => {
  markCaseHandled.mockResolvedValue({ ok: false, error: 'the patient wrote again' })

  await userEvent.click(screen.getByRole('button', { name: 'Mark as handled' }))

  expect((await screen.findByRole('alert')).textContent).toContain('the patient wrote again')
  expect(router.push).not.toHaveBeenCalled()
  expect(router.refresh).toHaveBeenCalled()
})
