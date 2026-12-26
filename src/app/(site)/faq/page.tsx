import type { Metadata } from 'next'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import Header from '@/components/Header'
import Footer from '@/components/Footer'
import { FAQ_ENTRIES } from '@/lib/faq'
import { englishAlternates, translate, translateReactTree, type Locale } from '@/lib/i18n'

export const metadata: Metadata = {
  title: 'FAQ - Frequently Asked Questions',
  description:
    "Get answers to common questions about online doctor's notes. Learn about our service, pricing, delivery time, and money-back guarantee.",
  alternates: englishAlternates('/faq'),
}

export function FAQPageContent(locale: Locale = 'en') {
  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: FAQ_ENTRIES.map((faq) => ({
      '@type': 'Question',
      name: translate(locale, faq.question),
      acceptedAnswer: {
        '@type': 'Answer',
        text: translate(locale, faq.answer),
      },
    })),
  }

  return (
    <div className="min-h-screen bg-white">
      <Header />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      <main className="px-4 py-16 md:px-6 md:py-24">
        <div className="mx-auto max-w-3xl">
          <div className="mb-12 text-center">
            <h1 className="mb-4 text-4xl font-semibold tracking-tight text-gray-900 md:text-5xl">
              Frequently Asked Questions
            </h1>
            <p className="text-lg text-gray-600">Everything you need to know about our service</p>
          </div>

          <Accordion type="single" collapsible className="space-y-4">
            {FAQ_ENTRIES.map((item) => (
              <AccordionItem
                key={item.id}
                value={item.id}
                className="rounded-lg border border-gray-200 bg-white px-4 sm:px-6"
              >
                <AccordionTrigger className="py-4 text-left text-base font-medium text-gray-900 hover:no-underline">
                  {item.question}
                </AccordionTrigger>
                <AccordionContent className="pb-4 text-gray-600">{item.answer}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </main>

      <Footer />
    </div>
  )
}

export default function FAQPage({ locale = 'en' }: { locale?: Locale }) {
  return translateReactTree(FAQPageContent(locale), locale)
}
