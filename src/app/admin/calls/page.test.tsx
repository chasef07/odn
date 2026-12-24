import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceCallDetail } from '@/db/voice-calls'

const db = vi.hoisted(() => ({ listVoiceCalls: vi.fn(), findVoiceCall: vi.fn() }))
const requireAdminSession = vi.hoisted(() => vi.fn())

vi.mock('@/db/voice-calls', () => db)
vi.mock('@/lib/admin-session', () => ({ requireAdminSession }))
vi.mock('@/components/admin/LogoutButton', () => ({ LogoutButton: () => null }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`)
  },
  notFound: () => {
    throw new Error('not found')
  },
}))

const { default: CallsPage } = await import('./page')
const { default: CallPage } = await import('./[id]/page')

const call: VoiceCallDetail = {
  id: 'call-1',
  sessionId: 'RM_a',
  callerPhone: '+15555550123',
  startedAt: new Date('2026-12-02T03:30:00.000Z'),
  endedAt: new Date('2026-12-02T03:34:07.000Z'),
  transcript: [
    { speaker: 'agent', text: 'Hello, this is Ava.', at: new Date('2026-12-02T03:30:02.000Z') },
    { speaker: 'caller', text: 'Is this note real?', at: new Date('2026-12-02T03:30:09.000Z') },
  ],
  createdAt: new Date('2026-12-02T03:34:08.000Z'),
}

async function render(page: Promise<React.ReactElement>): Promise<HTMLElement> {
  const container = document.createElement('div')
  container.innerHTML = renderToString(await page)
  return container
}

function renderList(page?: string) {
  return render(CallsPage({ searchParams: Promise.resolve({ page }) }))
}

function renderCall(id = 'call-1') {
  return render(CallPage({ params: Promise.resolve({ id }) }))
}

function hrefs(container: HTMLElement): (string | null)[] {
  return [...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))
}

beforeEach(() => {
  vi.resetAllMocks()
  requireAdminSession.mockResolvedValue({ doctorId: 'd', email: 'doctor@example.test' })
})

describe('calls list', () => {
  it('shows phone, New York date and time, and duration, linking to the call', async () => {
    db.listVoiceCalls.mockResolvedValue({ calls: [call], total: 1 })

    const container = await renderList()

    const row = container.querySelector('tbody tr')
    expect(row?.textContent).toContain('(555) 555-0123')
    expect(row?.textContent).toContain('Dec 1, 2026')
    expect(row?.textContent).toContain('10:30 PM EST')
    expect(row?.textContent).toContain('4:07')
    expect(hrefs(container)).toContain('/admin/calls/call-1')
    expect(container.querySelector('nav')).toBeNull()
  })

  it('labels a withheld number and says when there are no calls', async () => {
    db.listVoiceCalls.mockResolvedValue({ calls: [{ ...call, callerPhone: null }], total: 1 })
    expect((await renderList()).textContent).toContain('Number withheld')

    db.listVoiceCalls.mockResolvedValue({ calls: [], total: 0 })
    expect((await renderList()).textContent).toContain('No calls yet')
  })

  it('reads one page of 25 and links to the pages around it', async () => {
    db.listVoiceCalls.mockResolvedValue({ calls: [call], total: 60 })

    const container = await renderList('2')

    expect(db.listVoiceCalls).toHaveBeenCalledWith({ skip: 25, take: 25 })
    expect(container.textContent).toMatch(/Page.*2.*of.*3/)
    expect(hrefs(container)).toEqual(
      expect.arrayContaining(['/admin/calls?page=1', '/admin/calls?page=3'])
    )
  })

  it.each([undefined, '0', '-1', '1.5', 'abc', '99999999999999999999'])(
    'treats page %s as the first page',
    async (page) => {
      db.listVoiceCalls.mockResolvedValue({ calls: [call], total: 60 })

      const container = await renderList(page)

      expect(db.listVoiceCalls).toHaveBeenCalledWith({ skip: 0, take: 25 })
      expect(hrefs(container)).not.toContain('/admin/calls?page=0')
    }
  )

  it('sends a page past the end to the last page', async () => {
    db.listVoiceCalls.mockResolvedValue({ calls: [], total: 60 })

    await expect(renderList('9')).rejects.toThrow('redirect /admin/calls?page=3')
  })
})

describe('call page', () => {
  it('shows the details and each turn under its speaker', async () => {
    db.findVoiceCall.mockResolvedValue(call)

    const container = await renderCall()

    expect(db.findVoiceCall).toHaveBeenCalledWith('call-1')
    expect(container.querySelector('h1')?.textContent).toBe('(555) 555-0123')
    expect(container.querySelector('dl')?.textContent).toBe(
      'DateDec 1, 2026Time10:30 PM ESTDuration4:07'
    )
    expect([...container.querySelectorAll('li')].map((turn) => turn.textContent)).toEqual([
      'AvaHello, this is Ava.10:30:02 PM',
      'CallerIs this note real?10:30:09 PM',
    ])
  })

  it('handles a withheld number and an empty transcript', async () => {
    db.findVoiceCall.mockResolvedValue({ ...call, callerPhone: null, transcript: [] })

    const container = await renderCall()

    expect(container.querySelector('h1')?.textContent).toBe('Number withheld')
    expect(container.textContent).toContain('No transcript available')
  })

  it('is not found for an unknown call', async () => {
    db.findVoiceCall.mockResolvedValue(null)

    await expect(renderCall('unknown')).rejects.toThrow('not found')
  })
})

describe('without an admin session', () => {
  it('reads no calls', async () => {
    requireAdminSession.mockRejectedValue(new Error('redirect /admin/login'))

    await expect(renderList()).rejects.toThrow('redirect /admin/login')
    await expect(renderCall()).rejects.toThrow('redirect /admin/login')
    expect(db.listVoiceCalls).not.toHaveBeenCalled()
    expect(db.findVoiceCall).not.toHaveBeenCalled()
  })
})
