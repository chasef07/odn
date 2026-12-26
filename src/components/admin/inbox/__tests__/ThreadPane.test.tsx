import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ThreadPane } from '../ThreadPane'

it('scrolls to the patient once, and never again while the doctor reads', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(300)
  const { rerender } = render(
    <ThreadPane>
      <p data-opens-here>First</p>
    </ThreadPane>
  )
  const pane = screen.getByRole('region', { name: 'Email thread' })
  expect(pane.scrollTop).toBe(300)

  pane.scrollTop = 40
  rerender(
    <ThreadPane>
      <p>First</p>
      <p data-opens-here>Newer</p>
    </ThreadPane>
  )

  expect(pane.scrollTop).toBe(40)
})
