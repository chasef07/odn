import { afterEach, describe, expect, it, vi } from 'vitest'
import { blogPostPath, getBlogPost, listBlogPosts, SORO_EMBED_URL } from '@/lib/blog'

const API = 'https://app.trysoro.com/api/embed/940b7ab7-7241-4620-a495-71086c109581'

function summary(slug: string) {
  return {
    id: `id-${slug}`,
    slug,
    title: `Title ${slug}`,
    excerpt: `Excerpt ${slug}`,
    date: 'June 30, 2026',
    isoDate: '2026-06-30T07:00:53.173+00:00',
    image: null,
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function stubSoro(routes: Record<string, Response>) {
  const fetchMock = vi.fn(async (url: string) => {
    const response = routes[url]
    if (!response) throw new Error(`unexpected fetch ${url}`)
    return response.clone()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('blog', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads the Soro embed from its token URL', () => {
    expect(SORO_EMBED_URL).toBe(API)
  })

  it('lists every post across all Soro pages', async () => {
    const fetchMock = stubSoro({
      [`${API}/articles?page=1`]: json({ page: 1, totalPages: 2, articles: [summary('a')] }),
      [`${API}/articles?page=2`]: json({ page: 2, totalPages: 2, articles: [summary('b')] }),
    })

    const posts = await listBlogPosts()

    expect(posts.map((post) => post.slug)).toEqual(['a', 'b'])
    expect(posts[0]).toMatchObject({
      title: 'Title a',
      excerpt: 'Excerpt a',
      isoDate: '2026-06-30T07:00:53.173+00:00',
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('throws when Soro answers with an error', async () => {
    stubSoro({ [`${API}/articles?page=1`]: json({ error: 'down' }, 503) })

    await expect(listBlogPosts()).rejects.toThrow('Soro request failed: 503')
  })

  it('throws when Soro changes the article shape', async () => {
    stubSoro({
      [`${API}/articles?page=1`]: json({ page: 1, totalPages: 1, articles: [{ slug: 'a' }] }),
    })

    await expect(listBlogPosts()).rejects.toThrow()
  })

  it('returns a post with its article HTML', async () => {
    stubSoro({
      [`${API}/articles?page=1`]: json({ page: 1, totalPages: 1, articles: [summary('legit')] }),
      [`${API}/article/id-legit`]: json({ content: '<p>Yes, they can be.</p>' }),
    })

    const post = await getBlogPost('legit')

    expect(post).toMatchObject({ slug: 'legit', content: '<p>Yes, they can be.</p>' })
  })

  it('returns null for a slug Soro does not publish', async () => {
    stubSoro({
      [`${API}/articles?page=1`]: json({ page: 1, totalPages: 1, articles: [summary('legit')] }),
    })

    await expect(getBlogPost('missing')).resolves.toBeNull()
  })

  it('builds the post path from the slug', () => {
    expect(blogPostPath('are-online-doctors-notes-legit')).toBe(
      '/blog/are-online-doctors-notes-legit'
    )
  })
})
