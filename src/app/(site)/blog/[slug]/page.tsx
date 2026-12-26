import { cache } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import Header from '@/components/Header'
import Footer from '@/components/Footer'
import { blogPostPath, getBlogPost } from '@/lib/blog'
import { publicEnv } from '@/lib/public-env'

type BlogPostPageProps = { params: Promise<{ slug: string }> }

const loadPost = cache(async (slug: string) => {
  const post = await getBlogPost(slug)
  if (!post) notFound()
  return post
})

export async function generateMetadata({ params }: BlogPostPageProps): Promise<Metadata> {
  const post = await loadPost((await params).slug)
  const path = blogPostPath(post.slug)
  return {
    title: `${post.title} | OnlineDoctorNote`,
    description: post.excerpt,
    alternates: { canonical: path },
    openGraph: {
      type: 'article',
      title: post.title,
      description: post.excerpt,
      url: path,
      publishedTime: post.isoDate,
      ...(post.image ? { images: [post.image] } : {}),
    },
  }
}

export default async function BlogPostPage({ params }: BlogPostPageProps) {
  const post = await loadPost((await params).slug)
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.excerpt,
    datePublished: post.isoDate,
    url: `${publicEnv.NEXT_PUBLIC_SITE_URL}${blogPostPath(post.slug)}`,
    ...(post.image ? { image: post.image } : {}),
    publisher: { '@type': 'Organization', name: 'OnlineDoctorNote' },
  }

  return (
    <div className="min-h-screen bg-white">
      <Header />

      <main className="px-4 py-16 md:px-6 md:py-24">
        <article className="mx-auto max-w-3xl">
          <Link href="/blog" className="text-sm text-gray-500 hover:text-gray-900">
            Back to all articles
          </Link>
          <h1 className="mt-6 mb-4 text-4xl font-semibold tracking-tight text-gray-900 md:text-5xl">
            {post.title}
          </h1>
          <time dateTime={post.isoDate} className="text-sm text-gray-500">
            {post.date}
          </time>
          <div
            className="mt-10 text-lg leading-relaxed text-gray-700 [&_a]:text-gray-900 [&_a]:underline [&_h2]:mt-12 [&_h2]:mb-4 [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:text-gray-900 [&_h3]:mt-8 [&_h3]:mb-3 [&_h3]:text-xl [&_h3]:font-semibold [&_li]:mt-2 [&_ol]:mt-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:mt-5 [&_ul]:mt-4 [&_ul]:list-disc [&_ul]:pl-6"
            dangerouslySetInnerHTML={{ __html: post.content }}
          />
        </article>
      </main>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />

      <Footer />
    </div>
  )
}
