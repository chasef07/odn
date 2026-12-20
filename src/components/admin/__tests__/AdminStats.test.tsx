import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AdminStats } from '@/components/admin/AdminStats'

function pendingLink(pendingCount: number): Element | null {
  const { container } = render(
    <AdminStats pendingCount={pendingCount} approvedToday={0} deniedToday={0} />
  )
  return container.querySelector('a[href="/admin/pending"]')
}

describe('AdminStats', () => {
  it('links to the pending list when reviews are waiting', () => {
    expect(pendingLink(3)).toHaveTextContent('View')
  })

  it('shows no pending link when nothing is waiting', () => {
    expect(pendingLink(0)).toBeNull()
  })

  it('shows the customer support issue count beside pending reviews, linked to the queue', () => {
    const { container } = render(
      <AdminStats pendingCount={1} approvedToday={0} deniedToday={0} supportIssueCount={2} />
    )
    const cards = [...container.querySelectorAll('[data-slot="card"]')].map((c) => c.textContent)

    expect(cards[1]).toBe('2Customer support issuesView')
    expect(container.querySelector('a[href="/admin/changes"]')).toHaveTextContent('View')
  })

  it('shows no queue link when no customer support issue waits', () => {
    const { container } = render(<AdminStats pendingCount={0} approvedToday={0} deniedToday={0} />)

    expect(container.textContent).toContain('0Customer support issues')
    expect(container.querySelector('a[href="/admin/changes"]')).toBeNull()
  })
})
