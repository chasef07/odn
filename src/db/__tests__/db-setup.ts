import { afterAll, beforeAll, beforeEach, inject } from 'vitest'
import { closePool, getPool } from '../pool'

const testDatabaseUrl = inject('testDatabaseUrl')
process.env.DATABASE_URL = testDatabaseUrl

beforeAll(() => {
  process.env.DATABASE_URL = testDatabaseUrl
})

let truncateStatement: string | null = null

async function getTruncateStatement() {
  if (truncateStatement !== null) return truncateStatement
  const { rows } = await getPool().query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'"
  )
  truncateStatement =
    rows.length === 0
      ? ''
      : `TRUNCATE ${rows.map((row) => `"${row.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`
  return truncateStatement
}

beforeEach(async () => {
  if (process.env.DATABASE_URL !== testDatabaseUrl) {
    throw new Error('DATABASE_URL is not the test database; refusing to truncate it')
  }
  const statement = await getTruncateStatement()
  if (statement) await getPool().query(statement)
})

afterAll(async () => {
  await closePool()
})
