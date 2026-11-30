import { z } from 'zod'

const SORO_TOKEN = '940b7ab7-7241-4620-a495-71086c109581'
export const SORO_EMBED_URL = `https://app.trysoro.com/api/embed/${SORO_TOKEN}`
const REVALIDATE_SECONDS = 3600

const postSummarySchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  title: z.string().min(1),
  excerpt: z.string(),
  date: z.string(),
  isoDate: z.string().min(1),
  image: z.string().nullable().optional(),
})

const articlePageSchema = z.object({
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  articles: z.array(postSummarySchema),
})

const articleSchema = z.object({ content: z.string() })

export type BlogPostSummary = z.infer<typeof postSummarySchema>
export type BlogPost = BlogPostSummary & { content: string }

async function fetchSoro<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(`${SORO_EMBED_URL}${path}`, {
    next: { revalidate: REVALIDATE_SECONDS },
  })
  if (!response.ok) {
    throw new Error(`Soro request failed: ${response.status} for ${path}`)
  }
  return schema.parse(await response.json())
}

export async function listBlogPosts(): Promise<BlogPostSummary[]> {
  const posts: BlogPostSummary[] = []
  let page = 1
  let totalPages = 1
  do {
    const result = await fetchSoro(`/articles?page=${page}`, articlePageSchema)
    posts.push(...result.articles)
    totalPages = result.totalPages
    page += 1
  } while (page <= totalPages)
  return posts
}

export async function getBlogPost(slug: string): Promise<BlogPost | null> {
  const summary = (await listBlogPosts()).find((post) => post.slug === slug)
  if (!summary) return null
  const { content } = await fetchSoro(`/article/${summary.id}`, articleSchema)
  return { ...summary, content }
}

export function blogPostPath(slug: string): string {
  return `/blog/${encodeURIComponent(slug)}`
}
