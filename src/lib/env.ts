import { z } from 'zod'
import { parseEnvVar } from './public-env'

const nonEmpty = z.string().trim().min(1)
const priceId = nonEmpty.startsWith('price_', 'must start with "price_"')
const origin = z
  .url({ protocol: /^https?$/ })
  .refine((value) => {
    const url = new URL(value)
    return !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
  }, 'must be an HTTP(S) origin without a path')
  .transform((value) => new URL(value).origin)

const switchFlag = z.enum(['true', 'false']).transform((value) => value === 'true')

const emailList = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  )
  .pipe(z.array(z.email()).min(1, 'must name at least one email'))

const serviceAccountKey = z
  .string()
  .transform((value, context) => {
    try {
      return JSON.parse(value) as unknown
    } catch {
      context.addIssue({ code: 'custom', message: 'must be a service account key in JSON' })
      return z.NEVER
    }
  })
  .pipe(
    z
      .object({ client_email: z.email(), private_key: nonEmpty })
      .transform(({ client_email, private_key }) => ({
        clientEmail: client_email,
        privateKey: private_key,
      }))
  )

const schema = {
  DATABASE_URL: nonEmpty,
  ANALYTICS_DATABASE_URL: nonEmpty.optional(),
  STRIPE_SECRET_KEY: nonEmpty,
  STRIPE_WEBHOOK_SECRET: nonEmpty,
  STRIPE_PRICE_ID: priceId,
  STRIPE_FRIENDS_FAMILY_PRICE_ID: priceId.optional(),
  STRIPE_DOCTOR_10_PRICE_ID: priceId.optional(),
  CRON_SECRET: nonEmpty,
  VOICE_AGENT_SECRET: nonEmpty.optional(),
  BETTER_AUTH_SECRET: nonEmpty,
  BETTER_AUTH_URL: z.url(),
  GOOGLE_CLIENT_ID: nonEmpty,
  GOOGLE_CLIENT_SECRET: nonEmpty,
  ADMIN_EMAILS: emailList,
  RESEND_API_KEY: nonEmpty,
  RESEND_WEBHOOK_SECRET: nonEmpty,
  RESEND_FROM_EMAIL: nonEmpty,
  DOCTOR_NAME: nonEmpty,
  DOCTOR_CREDENTIALS: nonEmpty,
  DOCTOR_SIGNATURE_URL: nonEmpty,
  DOCTOR_NPI: nonEmpty.default('1558307702'),
  VERIFICATION_BASE_URL: origin,
  TELNYX_SMS_ENABLED: switchFlag,
  TELNYX_API_KEY: nonEmpty.optional(),
  TELNYX_FROM_NUMBER: nonEmpty.optional(),
  TELNYX_PUBLIC_KEY: nonEmpty.optional(),
  TELNYX_INFERENCE_API_KEY: nonEmpty.optional(),
  GOOGLE_ADS_CUSTOMER_ID: nonEmpty.regex(/^\d{10}$/, 'must be 10 digits without dashes').optional(),
  GOOGLE_ADS_QUOTA_PROJECT: nonEmpty.optional(),
  GMAIL_POLL_MAILBOX: z.email().optional(),
  GMAIL_SERVICE_ACCOUNT_KEY: serviceAccountKey.optional(),
  GMAIL_AGENT_ENABLED: switchFlag.default(false),
  TELNYX_WEBHOOK_ENABLED: switchFlag.default(true),
  INTAKE_VALIDATION_ENFORCED: switchFlag.default(false),
} satisfies Record<string, z.ZodType>

type Schema = typeof schema
type EnvName = keyof Schema
export type ServerEnv = { readonly [K in EnvName]: z.output<Schema[K]> }

const names = Object.keys(schema) as EnvName[]

function read<K extends EnvName>(name: K): ServerEnv[K] {
  const fieldSchema: z.ZodType = schema[name]
  return parseEnvVar(name, fieldSchema, process.env[name]) as ServerEnv[K]
}

export const env = Object.defineProperties(
  {},
  Object.fromEntries(names.map((name) => [name, { enumerable: true, get: () => read(name) }]))
) as ServerEnv

export function telnyxSmsSender(): { apiKey: string; from: string } | null {
  if (!env.TELNYX_SMS_ENABLED) return null
  const apiKey = env.TELNYX_API_KEY
  const from = env.TELNYX_FROM_NUMBER
  if (!apiKey || !from) {
    throw new Error(
      'TELNYX_SMS_ENABLED is true, so TELNYX_API_KEY and TELNYX_FROM_NUMBER must be set'
    )
  }
  return { apiKey, from }
}

export type GoogleAdsAccount = { customerId: string; quotaProject: string }

export function googleAdsAccount(): GoogleAdsAccount | null {
  const customerId = env.GOOGLE_ADS_CUSTOMER_ID
  const quotaProject = env.GOOGLE_ADS_QUOTA_PROJECT
  if (!customerId && !quotaProject) return null
  if (!customerId || !quotaProject) {
    throw new Error('GOOGLE_ADS_CUSTOMER_ID and GOOGLE_ADS_QUOTA_PROJECT must be set together')
  }
  return { customerId, quotaProject }
}

export type GmailMailbox = { mailbox: string; clientEmail: string; privateKey: string }

export function gmailPollMailbox(): GmailMailbox | null {
  const mailbox = env.GMAIL_POLL_MAILBOX
  const key = env.GMAIL_SERVICE_ACCOUNT_KEY
  if (!mailbox && !key) return null
  if (!mailbox || !key) {
    throw new Error('GMAIL_POLL_MAILBOX and GMAIL_SERVICE_ACCOUNT_KEY must be set together')
  }
  return { mailbox, ...key }
}

export function gmailAgentMailbox(): GmailMailbox | null {
  if (!env.GMAIL_AGENT_ENABLED) return null
  const account = gmailPollMailbox()
  if (!account) {
    throw new Error('GMAIL_AGENT_ENABLED needs GMAIL_POLL_MAILBOX and GMAIL_SERVICE_ACCOUNT_KEY')
  }
  if (!env.TELNYX_INFERENCE_API_KEY) {
    throw new Error('GMAIL_AGENT_ENABLED needs TELNYX_INFERENCE_API_KEY for the agent models')
  }
  return account
}

const checks: (() => unknown)[] = [
  ...names.filter((name) => name !== 'TELNYX_SMS_ENABLED').map((name) => () => read(name)),
  telnyxSmsSender,
  googleAdsAccount,
  gmailPollMailbox,
  gmailAgentMailbox,
]

export function serverEnvProblems(): string[] {
  return checks.flatMap((check) => {
    try {
      check()
      return []
    } catch (error) {
      return [error instanceof Error ? error.message : String(error)]
    }
  })
}

export function exitOnInvalidServerEnv(): void {
  const problems = serverEnvProblems()
  if (problems.length === 0) return
  console.error(`Invalid server configuration:\n${problems.join('\n')}`)
  process.exit(1)
}
