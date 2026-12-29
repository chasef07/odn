import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import NotePurposePage from '@/app/note-purpose/page'
import { I18nProvider } from '@/components/i18n/I18nProvider'

const navigation = vi.hoisted(() => ({ pathname: '/note-purpose', push: vi.fn() }))

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
}))

const QUESTION = 'Is this for an insurance claim?'
const REFUSAL =
  'Thank you for your interest in our services. Unfortunately, we are not able to assist you with a note for an insurance claim. We apologize for any inconvenience.'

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
      <NotePurposePage />
    </I18nProvider>
  )
}

function savedDraft(): Record<string, unknown> {
  const calls = (localStorage.setItem as Mock).mock.calls
  return JSON.parse(calls[calls.length - 1][1])
}

describe('note purpose travel insurance question', () => {
  beforeEach(() => {
    navigation.pathname = '/note-purpose'
    navigation.push.mockReset()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
  })

  it('asks about an insurance claim only once Travel is chosen', async () => {
    const user = userEvent.setup()
    renderWithDraft({ recipient: 'myself' })

    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument()

    await user.click(screen.getByLabelText('Travel'))
    expect(screen.getByRole('group', { name: QUESTION })).toBeInTheDocument()

    await user.click(screen.getByLabelText('Work'))
    expect(screen.queryByText(QUESTION)).not.toBeInTheDocument()
  })

  it('blocks Continue until the question is answered', async () => {
    const user = userEvent.setup()
    renderWithDraft({ recipient: 'myself' })

    await user.click(screen.getByLabelText('Travel'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(
      await screen.findByText('Please tell us if this is for an insurance claim')
    ).toBeInTheDocument()
    expect(navigation.push).not.toHaveBeenCalled()
  })

  it('continues when the note is not for an insurance claim', async () => {
    const user = userEvent.setup()
    renderWithDraft({ recipient: 'myself' })

    await user.click(screen.getByLabelText('Travel'))
    await user.click(screen.getByLabelText('No'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/absence-dates'))
    expect(savedDraft()).toMatchObject({ notePurpose: 'travel', travelInsuranceClaim: 'no' })
  })

  it('tells the patient it cannot help with an insurance claim and does not continue', async () => {
    const user = userEvent.setup()
    renderWithDraft({ recipient: 'myself' })

    await user.click(screen.getByLabelText('Travel'))
    await user.click(screen.getByLabelText('Yes'))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(REFUSAL)

    await user.click(screen.getByRole('button', { name: 'Go back' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Yes')).not.toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(
      await screen.findByText('Please tell us if this is for an insurance claim')
    ).toBeInTheDocument()
    expect(navigation.push).not.toHaveBeenCalled()
  })

  it('drops the insurance answer when the purpose is not travel', async () => {
    const user = userEvent.setup()
    renderWithDraft({ recipient: 'myself', notePurpose: 'travel', travelInsuranceClaim: 'no' })

    await user.click(screen.getByLabelText('Work'))
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/absence-dates'))
    expect(savedDraft()).toMatchObject({ notePurpose: 'work', travelInsuranceClaim: null })
  })

  it('asks the question in Spanish on the Spanish flow', async () => {
    const user = userEvent.setup()
    navigation.pathname = '/es/note-purpose'
    renderWithDraft({ recipient: 'myself' })

    await user.click(screen.getByLabelText('Viaje'))

    expect(
      screen.getByRole('group', { name: '¿Es para un reclamo de seguro?' })
    ).toBeInTheDocument()
  })
})

const AMAZON_FORM =
  'I am an Amazon employee and would like to receive a completed Health Care Provider Form in addition to my note.'

describe('note purpose Amazon form checkbox', () => {
  beforeEach(() => {
    navigation.pathname = '/note-purpose'
    navigation.push.mockReset()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
  })

  it.each(['Work', 'Both Work & School'])('offers the form, unchecked, for %s', async (purpose) => {
    const user = userEvent.setup()
    renderWithDraft({ recipient: 'myself' })
    expect(screen.queryByLabelText(AMAZON_FORM)).not.toBeInTheDocument()

    await user.click(screen.getByLabelText(purpose))
    expect(screen.getByLabelText(AMAZON_FORM)).not.toBeChecked()

    await user.click(screen.getByLabelText(AMAZON_FORM))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/absence-dates'))
    expect(savedDraft()).toMatchObject({ amazonFormRequested: true })
  })

  it('clears the choice when the purpose changes away from work', async () => {
    const user = userEvent.setup()
    renderWithDraft({ recipient: 'myself', notePurpose: 'work', amazonFormRequested: true })
    expect(screen.getByLabelText(AMAZON_FORM)).toBeChecked()

    await user.click(screen.getByLabelText('School'))
    expect(screen.queryByLabelText(AMAZON_FORM)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/absence-dates'))
    expect(savedDraft()).toMatchObject({ notePurpose: 'school', amazonFormRequested: false })
  })
})
