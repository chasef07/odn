import { MetadataRoute } from 'next'
import { connection } from 'next/server'
import { blogPostPath, listBlogPosts } from '@/lib/blog'
import { publicEnv } from '@/lib/public-env'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection()
  const baseUrl = publicEnv.NEXT_PUBLIC_SITE_URL
  const currentDate = new Date()

  const pages = [
    { path: '', changeFrequency: 'daily' as const, priority: 1.0 },
    { path: '/about', changeFrequency: 'monthly' as const, priority: 0.9 },
    { path: '/faq', changeFrequency: 'weekly' as const, priority: 0.8 },
    { path: '/blog', changeFrequency: 'weekly' as const, priority: 0.7 },
    { path: '/privacy-policy', changeFrequency: 'monthly' as const, priority: 0.5 },
    { path: '/terms-of-service', changeFrequency: 'monthly' as const, priority: 0.5 },
  ]

  const pageEntries = pages.flatMap(({ path, changeFrequency, priority }) => {
    const englishUrl = `${baseUrl}${path}`
    const spanishUrl = `${baseUrl}/es${path}`
    const languages = { 'en-US': englishUrl, 'es-US': spanishUrl, 'x-default': englishUrl }

    return [
      {
        url: englishUrl,
        lastModified: currentDate,
        changeFrequency,
        priority,
        alternates: { languages },
      },
      {
        url: spanishUrl,
        lastModified: currentDate,
        changeFrequency,
        priority,
        alternates: { languages },
      },
    ]
  }) satisfies MetadataRoute.Sitemap

  const postEntries = (await listBlogPosts()).map((post) => ({
    url: `${baseUrl}${blogPostPath(post.slug)}`,
    lastModified: post.isoDate,
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  })) satisfies MetadataRoute.Sitemap

  return [...pageEntries, ...postEntries]
}
