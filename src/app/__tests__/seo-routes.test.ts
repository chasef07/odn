import { existsSync } from 'node:fs'
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/blog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/blog')>()),
  listBlogPosts: vi.fn(async () => [
    {
      id: 'id-legit',
      slug: 'are-online-doctors-notes-legit',
      title: 'Are Online Doctors Notes Legit?',
      excerpt: 'Are online doctors notes legit?',
      date: 'June 30, 2026',
      isoDate: '2026-06-30T07:00:53.173+00:00',
      image: null,
    },
  ]),
}))

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(async () => undefined),
}))

describe('robots', () => {
  it('lets crawlers fetch URLs with query strings, such as Next.js assets', async () => {
    const { default: robots } = await import('@/app/robots')
    const rules = robots().rules

    for (const rule of Array.isArray(rules) ? rules : [rules]) {
      expect(rule.disallow).not.toContain('/*?')
    }
  })
})

describe('sitemap', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('includes reciprocal English and Spanish entries for every page', async () => {
    const { default: sitemap } = await import('@/app/sitemap')

    const entries = await sitemap()
    const englishFaq = entries.find((entry) => entry.url.endsWith('/faq'))
    const spanishFaq = entries.find((entry) => entry.url.endsWith('/es/faq'))

    expect(entries.filter((entry) => !entry.url.includes('/blog/'))).toHaveLength(12)
    expect(englishFaq?.alternates?.languages?.['es-US']).toContain('/es/faq')
    expect(spanishFaq?.alternates?.languages?.['en-US']).toContain('/faq')
  })

  it('lists every blog post at its own path with its publish date', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://onlinedoctornote.com')
    const { default: sitemap } = await import('@/app/sitemap')

    const entries = await sitemap()
    const post = entries.find((entry) => entry.url.includes('/blog/'))

    expect(post).toMatchObject({
      url: 'https://onlinedoctornote.com/blog/are-online-doctors-notes-legit',
      lastModified: '2026-06-30T07:00:53.173+00:00',
    })
    expect(entries.some((entry) => entry.url === 'https://onlinedoctornote.com/blog')).toBe(true)
  })
})

describe('apple touch icon rewrite', () => {
  it('serves the app icon for every apple-touch-icon path that browsers probe', async () => {
    const { default: nextConfig } = await import('../../../next.config')
    const rewrites = (await nextConfig.rewrites?.()) as { source: string; destination: string }[]
    const [rewrite] = rewrites
    const matches = getPathMatch(rewrite.source)

    for (const path of [
      '/apple-touch-icon.png',
      '/apple-touch-icon-precomposed.png',
      '/apple-touch-icon-120x120.png',
      '/apple-touch-icon-152x152-precomposed.png',
    ]) {
      expect(matches(path), path).not.toBe(false)
    }
    for (const path of ['/apple-touch-icon-foo.png', '/apple-touch-icon-120x120-extra.png']) {
      expect(matches(path), path).toBe(false)
    }
    expect(rewrite.destination).toBe('/apple-icon.png')
    expect(existsSync('src/app/apple-icon.png')).toBe(true)
  })
})
