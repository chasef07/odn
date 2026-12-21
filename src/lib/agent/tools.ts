import { tool, type InferUITools, type UIMessage } from 'ai'
import { z } from 'zod'
import { runAnalyticsQuery, type AnalyticsResult, type AnalyticsRow } from '@/db/analytics-query'
import type { GoogleAdsAccount } from '@/lib/env'
import { searchGoogleAds, type GoogleAdsResult } from '@/lib/google-ads'
import { logger } from '@/lib/logger'
import { SERIES_FORMATS } from './chart-format'

const sqlInput = z
  .string()
  .min(1)
  .describe('One Postgres select statement over the analytics views, without a trailing semicolon')

export const chartSpecSchema = z.object({
  sql: sqlInput,
  kind: z
    .enum(['bar', 'line', 'area', 'pie'])
    .describe(
      'line or area for trends over time, bar for comparing groups, pie for shares of one total'
    ),
  title: z.string().min(1).describe('Short chart title'),
  x: z.string().min(1).describe('Result column for the x axis, or the slice labels of a pie'),
  series: z
    .array(
      z.object({
        column: z.string().min(1).describe('Numeric result column to plot'),
        label: z.string().min(1).describe('Readable name for the legend and tooltip'),
        format: z
          .enum(SERIES_FORMATS)
          .describe('dollars for money in dollars, percent for 0 to 100, number otherwise'),
      })
    )
    .min(1)
    .describe('One entry per plotted line, bar or area. A pie takes exactly one.'),
})

export type ChartSpec = z.infer<typeof chartSpecSchema>

export type ChartResult = Omit<ChartSpec, 'sql'> & { rows: AnalyticsRow[]; truncated: boolean }

async function loggedQuery(adminEmail: string, sql: string): Promise<AnalyticsResult> {
  try {
    const result = await runAnalyticsQuery(sql)
    logger.info('admin agent query', { adminEmail, sql, rowCount: result.rows.length })
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.info('admin agent query', { adminEmail, sql, error: message })
    throw error
  }
}

function missingColumns(spec: ChartSpec, columns: string[]): string[] {
  return [spec.x, ...spec.series.map((series) => series.column)].filter(
    (name) => !columns.includes(name)
  )
}

async function loggedGoogleAdsQuery(
  adminEmail: string,
  account: GoogleAdsAccount | null,
  query: string
): Promise<GoogleAdsResult> {
  try {
    if (!account) throw new Error('Google Ads is not configured for this environment.')
    const result = await searchGoogleAds(account, query)
    logger.info('admin agent google ads query', {
      adminEmail,
      query,
      rowCount: result.rows.length,
    })
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.info('admin agent google ads query', { adminEmail, query, error: message })
    throw error
  }
}

export const POSTGRES_TOOLS = ['query', 'chart'] as const

export function agentTools({
  adminEmail,
  googleAds,
}: {
  adminEmail: string
  googleAds: GoogleAdsAccount | null
}) {
  return {
    query: tool({
      description:
        'Run one read-only select over the analytics views and return its columns and up to 500 rows.',
      inputSchema: z.object({ sql: sqlInput }),
      execute: ({ sql }) => loggedQuery(adminEmail, sql),
    }),
    chart: tool({
      description:
        'Run one read-only select over the analytics views and show its rows as a chart. The chart plots exactly what the SQL returns.',
      inputSchema: chartSpecSchema,
      execute: async (spec): Promise<ChartResult> => {
        if (spec.kind === 'pie' && spec.series.length !== 1) {
          throw new Error(`A pie chart takes exactly one series, not ${spec.series.length}.`)
        }
        const result = await loggedQuery(adminEmail, spec.sql)
        const missing = missingColumns(spec, result.columns)
        if (missing.length > 0) {
          throw new Error(
            `The SQL does not return ${missing.join(', ')}. It returns: ${result.columns.join(', ')}.`
          )
        }
        const { kind, title, x, series } = spec
        return { kind, title, x, series, rows: result.rows, truncated: result.truncated }
      },
    }),
    googleAds: tool({
      description:
        "Run one read-only Google Ads Query Language query against the business's Google Ads account and return its columns and up to 500 rows.",
      inputSchema: z.object({
        query: z.string().min(1).describe('One Google Ads Query Language query'),
      }),
      execute: ({ query }) => loggedGoogleAdsQuery(adminEmail, googleAds, query),
    }),
  }
}

export type AgentTools = InferUITools<ReturnType<typeof agentTools>>

export type AgentUIMessage = UIMessage<never, never, AgentTools>
