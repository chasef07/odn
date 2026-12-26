import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ORDER } from '@/components/admin/inbox/__tests__/fixtures'

vi.mock('@/lib/admin-session', () => ({
  requireAdminSession: vi.fn(async () => ({ doctorId: 'd', email: 'doctor@example.test' })),
}))
vi.mock('@/app/admin/_actions/search', () => ({
  getSubmissionById: vi.fn(async () => ({ success: true, submission: ORDER })),
}))
vi.mock('@/components/admin/inbox/EmailHistory', () => ({ EmailHistory: () => null }))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('@/components/admin/PatientFlagPanel', () => ({ PatientFlagPanel: () => null }))
vi.mock('@/components/admin/SearchSubmissionDetail', () => ({ SearchSubmissionDetail: () => null }))

const { default: AdminSearchDetailPage } = await import('./page')

async function backLink(search: { issue?: string }) {
  const container = document.createElement('div')
  container.innerHTML = renderToString(
    await AdminSearchDetailPage({
      params: Promise.resolve({ id: ORDER.id }),
      searchParams: Promise.resolve(search),
    })
  )
  const link = container.querySelector('main a')
  return [link?.getAttribute('href'), link?.textContent]
}

describe('the full patient chart', () => {
  it('leads back to the case it was opened from, and only ever to the review screen', async () => {
    expect(await backLink({ issue: 'req_1' })).toEqual([
      '/admin/changes/review?id=req_1',
      'Back to this case',
    ])
    expect(await backLink({ issue: 'https://evil.example/?a=1' })).toEqual([
      '/admin/changes/review?id=https%3A%2F%2Fevil.example%2F%3Fa%3D1',
      'Back to this case',
    ])
  })

  it('leads back to search otherwise', async () => {
    expect(await backLink({})).toEqual(['/admin/search', 'Back to Search'])
  })
})
