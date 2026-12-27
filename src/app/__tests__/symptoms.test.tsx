import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import SymptomsPage from '@/app/(site)/symptoms/page'
import { I18nProvider } from '@/components/i18n/I18nProvider'
import { SYMPTOMS_BY_REASON } from '@/lib/form-constants'
import { spanishTranslations } from '@/locales/es'

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock('next/navigation', () => ({
  usePathname: () => '/symptoms',
  useRouter: () => navigation,
}))

const DRAFT_KEY = 'doctor-note-form-draft'

function renderWithDraft(draft: Record<string, unknown>) {
  let stored = JSON.stringify(draft)
  ;(localStorage.getItem as Mock).mockImplementation((key: string) =>
    key === DRAFT_KEY ? stored : null
  )
  ;(localStorage.setItem as Mock).mockImplementation((key: string, value: string) => {
    if (key === DRAFT_KEY) stored = value
  })
  render(
    <I18nProvider>
      <SymptomsPage />
    </I18nProvider>
  )
  return () => JSON.parse(stored) as Record<string, unknown>
}

describe('symptoms step', () => {
  beforeEach(() => {
    navigation.push.mockReset()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
  })

  it('offers one symptom per option, each with a Spanish label', () => {
    const options = Object.values(SYMPTOMS_BY_REASON).flat()

    expect(options.filter((option) => /\/| or /.test(option))).toEqual([])
    expect(options.filter((option) => !(option in spanishTranslations))).toEqual([])
  })

  it('drops a saved symptom the form no longer offers and keeps the rest', async () => {
    const user = userEvent.setup()
    const savedDraft = renderWithDraft({
      recipient: 'myself',
      absenceReason: 'Feeling sick',
      symptoms: ['Fever or chills', 'Fatigue'],
    })

    expect(screen.getByLabelText('Fatigue')).toBeChecked()
    await user.click(screen.getByLabelText('Chills'))
    await user.click(screen.getByRole('button', { name: /continue|next/i }))

    await waitFor(() => expect(navigation.push).toHaveBeenCalled())
    expect(savedDraft().symptoms).toHaveLength(2)
    expect(savedDraft().symptoms).toEqual(expect.arrayContaining(['Fatigue', 'Chills']))
  })
})
