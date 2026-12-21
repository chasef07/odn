type LogArgs = unknown[]

const isDevelopment = () => process.env.NODE_ENV === 'development'

type LogSeverity = 'WARNING' | 'ERROR'

export const REDACTED = '[REDACTED]'

const MAX_DEPTH = 6

const EMAIL_PATTERN = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi

const PHONE_PATTERN = /\+\d{10,15}\b|(?<!\d)\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?!\d)/g

const NAME_KEY =
  /(first|last|full|middle|given|family|patient|guardian|recipient|parent|legal)name$/

const BIRTH_DATE_KEY = /(dob|dateofbirth|birthdate|birthday|birthdt)$/

const MOBILE_KEY = /(mobile|mobilenumber|cell|cellnumber)(e164)?$/

function normalizeLogKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizeLogKey(key)
  return (
    normalized.includes('email') ||
    normalized.includes('phone') ||
    normalized.includes('birth') ||
    MOBILE_KEY.test(normalized) ||
    BIRTH_DATE_KEY.test(normalized) ||
    NAME_KEY.test(normalized)
  )
}

export function redactText(text: string): string {
  return text.replace(EMAIL_PATTERN, REDACTED).replace(PHONE_PATTERN, REDACTED)
}

function redactError(error: Error): Error {
  const copy = new Error(redactText(error.message))
  copy.name = error.name
  copy.stack = error.stack === undefined ? undefined : redactText(error.stack)
  const { code } = error as { code?: unknown }
  if (typeof code === 'string' || typeof code === 'number') {
    Object.assign(copy, { code })
  }
  return copy
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function redactValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return redactText(value)
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Error) return redactError(value)
  if (seen.has(value)) return '[Circular]'
  if (depth >= MAX_DEPTH) return '[Truncated]'
  if (Array.isArray(value)) {
    seen.add(value)
    return value.map((item) => redactValue(item, depth + 1, seen))
  }
  if (!isPlainObject(value)) return value
  seen.add(value)
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      isSensitiveKey(key) && item !== null && item !== undefined
        ? REDACTED
        : redactValue(item, depth + 1, seen),
    ])
  )
}

export function redact(args: LogArgs): LogArgs {
  const seen = new WeakSet<object>()
  return args.map((arg) => redactValue(arg, 0, seen))
}

export const logger = {
  debug: (...args: LogArgs) => {
    if (isDevelopment()) console.debug(...redact(args))
  },
  info: (...args: LogArgs) => {
    if (isDevelopment()) console.info(...redact(args))
  },
  warn: (...args: LogArgs) => {
    console.warn(...redact(args))
  },
  error: (...args: LogArgs) => {
    console.error(...redact(args))
  },
  event: (severity: LogSeverity, fields: Record<string, unknown>) => {
    const [redacted] = redact([fields])
    const line = JSON.stringify({ severity, ...(redacted as Record<string, unknown>) })
    if (severity === 'ERROR') console.error(line)
    else console.warn(line)
  },
}
