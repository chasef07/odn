import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  env,
  gmailAgentMailbox,
  gmailPollMailbox,
  googleAdsAccount,
  serverEnvProblems,
  telnyxSmsSender,
} from '@/lib/env'
import { publicEnv } from '@/lib/public-env'

describe('server env', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads live values, handles optional defaults/booleans, and names missing or malformed vars', () => {
    vi.stubEnv('STRIPE_PRICE_ID', 'price_first')
    expect(env.STRIPE_PRICE_ID).toBe('price_first')
    vi.stubEnv('STRIPE_PRICE_ID', 'price_second')
    expect(env.STRIPE_PRICE_ID).toBe('price_second')
    vi.stubEnv('STRIPE_PRICE_ID', 'prod_123')
    expect(() => env.STRIPE_PRICE_ID).toThrow(
      'Environment variable STRIPE_PRICE_ID is invalid: must start with "price_"'
    )

    vi.stubEnv('RESEND_FROM_EMAIL', '')
    expect(() => env.RESEND_FROM_EMAIL).toThrow('Environment variable RESEND_FROM_EMAIL is not set')

    vi.stubEnv('STRIPE_FRIENDS_FAMILY_PRICE_ID', '')
    vi.stubEnv('TELNYX_WEBHOOK_ENABLED', '')
    expect(env.STRIPE_FRIENDS_FAMILY_PRICE_ID).toBeUndefined()
    expect(env.TELNYX_WEBHOOK_ENABLED).toBe(true)
    vi.stubEnv('TELNYX_WEBHOOK_ENABLED', 'false')
    expect(env.TELNYX_WEBHOOK_ENABLED).toBe(false)

    vi.stubEnv('INTAKE_VALIDATION_ENFORCED', '')
    expect(env.INTAKE_VALIDATION_ENFORCED).toBe(false)
    vi.stubEnv('INTAKE_VALIDATION_ENFORCED', 'true')
    expect(env.INTAKE_VALIDATION_ENFORCED).toBe(true)
    vi.stubEnv('INTAKE_VALIDATION_ENFORCED', 'shadow')
    expect(() => env.INTAKE_VALIDATION_ENFORCED).toThrow(
      'Environment variable INTAKE_VALIDATION_ENFORCED is invalid'
    )
  })

  it('parses ADMIN_EMAILS and rejects empty or malformed lists', () => {
    vi.stubEnv('ADMIN_EMAILS', ' Doctor@Example.test, second@example.test ,')
    expect(env.ADMIN_EMAILS).toEqual(['doctor@example.test', 'second@example.test'])

    vi.stubEnv('ADMIN_EMAILS', ' , ')
    expect(() => env.ADMIN_EMAILS).toThrow(
      'Environment variable ADMIN_EMAILS is invalid: must name at least one email'
    )

    vi.stubEnv('ADMIN_EMAILS', 'doctor@example.test,not-an-email')
    expect(() => env.ADMIN_EMAILS).toThrow('Environment variable ADMIN_EMAILS is invalid')
  })

  it('validates Telnyx SMS switches and required credentials at startup', () => {
    vi.stubEnv('TELNYX_SMS_ENABLED', 'false')
    expect(telnyxSmsSender()).toBeNull()

    vi.stubEnv('TELNYX_SMS_ENABLED', '')
    expect(() => telnyxSmsSender()).toThrow('Environment variable TELNYX_SMS_ENABLED is not set')
    expect(serverEnvProblems()).toEqual(['Environment variable TELNYX_SMS_ENABLED is not set'])

    vi.stubEnv('TELNYX_SMS_ENABLED', 'true')
    vi.stubEnv('TELNYX_API_KEY', 'KEY123')
    vi.stubEnv('TELNYX_FROM_NUMBER', '')
    expect(() => telnyxSmsSender()).toThrow(
      'TELNYX_SMS_ENABLED is true, so TELNYX_API_KEY and TELNYX_FROM_NUMBER must be set'
    )
    expect(serverEnvProblems()).toEqual([
      'TELNYX_SMS_ENABLED is true, so TELNYX_API_KEY and TELNYX_FROM_NUMBER must be set',
    ])

    vi.stubEnv('TELNYX_FROM_NUMBER', '+15555550100')
    expect(telnyxSmsSender()).toEqual({ apiKey: 'KEY123', from: '+15555550100' })
  })

  it('validates paired Google Ads and Gmail poller env vars', () => {
    expect(googleAdsAccount()).toBeNull()
    vi.stubEnv('GOOGLE_ADS_CUSTOMER_ID', '7678754198')
    expect(() => googleAdsAccount()).toThrow(
      'GOOGLE_ADS_CUSTOMER_ID and GOOGLE_ADS_QUOTA_PROJECT must be set together'
    )
    expect(serverEnvProblems()).toEqual([
      'GOOGLE_ADS_CUSTOMER_ID and GOOGLE_ADS_QUOTA_PROJECT must be set together',
    ])
    vi.stubEnv('GOOGLE_ADS_QUOTA_PROJECT', 'acuity-ads-api')
    expect(googleAdsAccount()).toEqual({
      customerId: '7678754198',
      quotaProject: 'acuity-ads-api',
    })
    vi.stubEnv('GOOGLE_ADS_CUSTOMER_ID', '767-875-4198')
    expect(() => env.GOOGLE_ADS_CUSTOMER_ID).toThrow(
      'Environment variable GOOGLE_ADS_CUSTOMER_ID is invalid'
    )
    vi.unstubAllEnvs()

    expect(gmailPollMailbox()).toBeNull()
    vi.stubEnv('GMAIL_POLL_MAILBOX', 'demo@example.test')
    expect(() => gmailPollMailbox()).toThrow(
      'GMAIL_POLL_MAILBOX and GMAIL_SERVICE_ACCOUNT_EMAIL must be set together'
    )
    expect(serverEnvProblems()).toEqual([
      'GMAIL_POLL_MAILBOX and GMAIL_SERVICE_ACCOUNT_EMAIL must be set together',
    ])
    vi.stubEnv('GMAIL_SERVICE_ACCOUNT_EMAIL', 'odn-gmail@example.test')
    expect(gmailPollMailbox()).toEqual({
      mailbox: 'demo@example.test',
      serviceAccountEmail: 'odn-gmail@example.test',
    })
    vi.stubEnv('GMAIL_SERVICE_ACCOUNT_EMAIL', 'odn-gmail')
    expect(() => env.GMAIL_SERVICE_ACCOUNT_EMAIL).toThrow(
      'Environment variable GMAIL_SERVICE_ACCOUNT_EMAIL is invalid'
    )
  })

  it('keeps the Gmail agent off until GMAIL_AGENT_ENABLED, then needs the mailbox and model key', () => {
    vi.stubEnv('GMAIL_POLL_MAILBOX', 'demo@example.test')
    vi.stubEnv('GMAIL_SERVICE_ACCOUNT_EMAIL', 'odn-gmail@example.test')
    expect(gmailAgentMailbox()).toBeNull()

    vi.stubEnv('GMAIL_AGENT_ENABLED', 'true')
    expect(() => gmailAgentMailbox()).toThrow(
      'GMAIL_AGENT_ENABLED needs TELNYX_INFERENCE_API_KEY for the agent models'
    )
    expect(serverEnvProblems()).toEqual([
      'GMAIL_AGENT_ENABLED needs TELNYX_INFERENCE_API_KEY for the agent models',
    ])

    vi.stubEnv('TELNYX_INFERENCE_API_KEY', 'telnyx_placeholder')
    expect(gmailAgentMailbox()).toEqual({
      mailbox: 'demo@example.test',
      serviceAccountEmail: 'odn-gmail@example.test',
    })

    vi.stubEnv('GMAIL_POLL_MAILBOX', '')
    vi.stubEnv('GMAIL_SERVICE_ACCOUNT_EMAIL', '')
    expect(() => gmailAgentMailbox()).toThrow(
      'GMAIL_AGENT_ENABLED needs GMAIL_POLL_MAILBOX and GMAIL_SERVICE_ACCOUNT_EMAIL'
    )
  })

  it('reports every missing var at startup and passes when all required vars are set', () => {
    expect(serverEnvProblems()).toEqual([])

    vi.stubEnv('CRON_SECRET', '')
    vi.stubEnv('DOCTOR_NAME', '')
    expect(serverEnvProblems()).toEqual([
      'Environment variable CRON_SECRET is not set',
      'Environment variable DOCTOR_NAME is not set',
    ])
  })
})

describe('public env', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('strips trailing slash from site URL and names missing public vars', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://onlinedoctornote.com/')
    expect(publicEnv.NEXT_PUBLIC_SITE_URL).toBe('https://onlinedoctornote.com')

    vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', '')
    expect(() => publicEnv.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY).toThrow(
      'Environment variable NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is not set'
    )
  })
})
