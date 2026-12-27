import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import BlogPostPage, { generateMetadata } from './page'

vi.mock('@/components/Header', () => ({ default: () => null }))
vi.mock('@/components/Footer', () => ({ default: () => null }))
vi.mock('@/lib/blog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/blog')>()),
  getBlogPost: vi.fn(async (slug: string) =>
    slug === 'are-online-doctors-notes-legit'
      ? {
          id: 'id-legit',
          slug,
          title: 'Are Online Doctors Notes Legit?',
          excerpt: 'Learn what makes a note valid.',
          date: 'June 30, 2026',
          isoDate: '2026-06-30T07:00:53.173+00:00',
          image: null,
          content: '<h2>Short answer</h2><p>Yes, they can be.</p>',
        }
      : null
  ),
}))

const params = (slug: string) => ({ params: Promise.resolve({ slug }) })

describe('blog post page', () => {
  it('gives each post its own title, description and canonical', async () => {
    const metadata = await generateMetadata(params('are-online-doctors-notes-legit'))

    expect(metadata.title).toBe('Are Online Doctors Notes Legit? | OnlineDoctorNote')
    expect(metadata.description).toBe('Learn what makes a note valid.')
    expect(metadata.alternates?.canonical).toBe('/blog/are-online-doctors-notes-legit')
  })

  it('renders the article and its structured data in the server HTML', async () => {
    const html = renderToStaticMarkup(await BlogPostPage(params('are-online-doctors-notes-legit')))

    expect(html).toContain('<h1')
    expect(html).toContain('Are Online Doctors Notes Legit?')
    expect(html).toContain('<p>Yes, they can be.</p>')
    expect(html).toContain('"@type":"BlogPosting"')
    expect(html).toContain('"datePublished":"2026-06-30T07:00:53.173+00:00"')
  })

  it('answers 404 for a slug Soro does not publish', async () => {
    await expect(generateMetadata(params('missing'))).rejects.toThrow(
      'NEXT_HTTP_ERROR_FALLBACK;404'
    )
  })
})
