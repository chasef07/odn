import { describe, it, expect } from 'vitest'
import {
  type AttributionData,
  attributionStripeMetadata,
  classifyChannel,
  mergeAttribution,
  parseAttribution,
  parseAttributionCookie,
  serializeAttributionCookie,
  touchFromVisit,
} from '@/lib/attribution'

const now = new Date('2026-10-07T12:00:00.000Z')
const visit = (url: string, referrer = '') => touchFromVisit(new URL(url), referrer, now)

describe('touchFromVisit and classifyChannel', () => {
  it('classifies paid click IDs, UTMs, and untagged referrers while stripping query strings', () => {
    const touch = visit(
      'https://onlinedoctornote.com/?utm_source=Reddit&utm_medium=paid&utm_campaign=fall_promo&rdt_cid=abc123'
    )
    expect(touch).toEqual({
      channel: 'reddit',
      source: 'reddit',
      medium: 'paid',
      campaign: 'fall_promo',
      content: null,
      term: null,
      clickIds: { rdt_cid: 'abc123' },
      referrer: null,
      landingPath: '/',
      at: now.toISOString(),
    })

    expect(visit('https://onlinedoctornote.com/?gclid=g1').channel).toBe('google_ads')
    expect(visit('https://onlinedoctornote.com/?gbraid=g2').channel).toBe('google_ads')
    expect(visit('https://onlinedoctornote.com/?wbraid=g3').channel).toBe('google_ads')
    expect(visit('https://onlinedoctornote.com/?utm_source=google&utm_medium=cpc').channel).toBe(
      'google_ads'
    )
    expect(visit('https://onlinedoctornote.com/?utm_source=resend&utm_medium=email').channel).toBe(
      'email'
    )
    expect(visit('https://onlinedoctornote.com/?utm_source=telnyx&utm_medium=sms').channel).toBe(
      'sms'
    )
    expect(visit('https://onlinedoctornote.com/?utm_source=walletpass').channel).toBe(
      'other_campaign'
    )
    expect(visit('https://onlinedoctornote.com/?fbclid=f1').channel).toBe('social')
    expect(
      visit('https://onlinedoctornote.com/?fbclid=f1&utm_source=facebook&utm_medium=paid_social')
        .channel
    ).toBe('meta')

    const search = visit('https://onlinedoctornote.com/faq', 'https://www.google.com/search?q=note')
    expect(search).toMatchObject({
      channel: 'organic_search',
      source: 'www.google.com',
      referrer: 'https://www.google.com/search',
    })
    expect(visit('https://onlinedoctornote.com/', 'https://www.reddit.com/r/x/').channel).toBe(
      'social'
    )
    expect(visit('https://onlinedoctornote.com/', 'https://someblog.example/post').channel).toBe(
      'referral'
    )
    expect(
      visit('https://onlinedoctornote.com/start', 'https://www.onlinedoctornote.com/').channel
    ).toBe('direct')
    expect(
      visit('https://onlinedoctornote.com/start', 'https://checkout.stripe.com/').channel
    ).toBe('direct')
    expect(visit('https://onlinedoctornote.com/start').channel).toBe('direct')
    expect(classifyChannel({ source: null, medium: null, clickIds: {}, referrerHost: null })).toBe(
      'direct'
    )

    const scrubbed = visit('https://onlinedoctornote.com/start?utm_source=reddit&email=a@b.com')
    expect(scrubbed.landingPath).toBe('/start')
    expect(JSON.stringify(scrubbed)).not.toContain('a@b.com')
  })
})

describe('mergeAttribution', () => {
  const reddit = visit('https://onlinedoctornote.com/?rdt_cid=r1')
  const google = visit('https://onlinedoctornote.com/?gclid=g1')
  const direct = visit('https://onlinedoctornote.com/')

  it('sets first/last on initial visit, updates last on later campaigns, and preserves campaigns over direct returns', () => {
    expect(mergeAttribution(null, direct)).toEqual({ first: direct, last: direct })

    const existing = mergeAttribution(null, reddit)
    expect(mergeAttribution(existing, direct)).toBe(existing)

    const merged = mergeAttribution(existing, google)
    expect(merged.first.channel).toBe('reddit')
    expect(merged.last.channel).toBe('google_ads')
  })
})

describe('cookie round trip and validation', () => {
  const data = mergeAttribution(
    null,
    visit('https://onlinedoctornote.com/?rdt_cid=r1&utm_source=reddit')
  )

  const roundTrip = (value: AttributionData) =>
    parseAttributionCookie(decodeURIComponent(serializeAttributionCookie(value)!))

  it('round-trips cookies including literal percent signs, rejects invalid payloads, and truncates oversized fields', () => {
    expect(roundTrip(data)).toEqual(data)

    const percent = mergeAttribution(
      null,
      visit('https://onlinedoctornote.com/?utm_source=reddit&utm_campaign=20%25off')
    )
    expect(percent.last.campaign).toBe('20%off')
    expect(roundTrip(percent)?.last.campaign).toBe('20%off')

    expect(parseAttributionCookie(null)).toBeNull()
    expect(parseAttributionCookie('not-json')).toBeNull()
    expect(parseAttribution({ first: { channel: 'made_up', at: now.toISOString() } })).toBeNull()
    expect(parseAttribution({ first: data.first })).toBeNull()

    const parsed = parseAttribution({
      first: { ...data.first, campaign: 'x'.repeat(500) },
      last: { ...data.last, campaign: 'x'.repeat(500) },
    })
    expect(parsed?.last.campaign).toHaveLength(200)
  })

  it('drops optional detail until the cookie fits and returns null if still oversized', () => {
    const long = 'x'.repeat(200)
    const heavy = {
      ...data.last,
      campaign: long,
      content: long,
      term: long,
      referrer: long,
      landingPath: long,
      clickIds: { gclid: long, gbraid: long, wbraid: long, rdt_cid: long, fbclid: long },
    }
    const encoded = serializeAttributionCookie({ first: heavy, last: heavy })
    expect(encoded).not.toBeNull()
    expect(encoded!.length).toBeLessThanOrEqual(3500)
    const parsed = parseAttributionCookie(decodeURIComponent(encoded!))
    expect(parsed?.last.clickIds.gclid).toBe(long)
    expect(parsed?.last.content).toBeNull()
    expect(parsed?.first.clickIds).toEqual({})

    const pct = '%'.repeat(200)
    const huge = {
      ...data.last,
      campaign: pct,
      source: pct,
      landingPath: pct,
      clickIds: {
        gclid: pct,
        gbraid: pct,
        wbraid: pct,
        rdt_cid: pct,
        fbclid: pct,
        msclkid: pct,
        ttclid: pct,
      },
    }
    expect(serializeAttributionCookie({ first: huge, last: huge })).toBeNull()
  })
})

describe('attributionStripeMetadata', () => {
  it('returns compact last/first touch keys and omits empty values', () => {
    const data = mergeAttribution(
      mergeAttribution(null, visit('https://onlinedoctornote.com/?rdt_cid=r1&utm_source=reddit')),
      visit('https://onlinedoctornote.com/?gclid=g1&utm_source=google&utm_campaign=brand')
    )

    expect(attributionStripeMetadata(data)).toEqual({
      attr_channel: 'google_ads',
      attr_source: 'google',
      attr_campaign: 'brand',
      attr_first_channel: 'reddit',
      attr_first_source: 'reddit',
    })
    expect(attributionStripeMetadata(null)).toEqual({})
  })
})
