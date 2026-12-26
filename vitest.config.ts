import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { resetTestEnv } from './vitest.test-env'

const DB_TESTS = 'src/**/*.db.test.ts'
const DOM_TS_TESTS = ['src/lib/__tests__/conversion-tracking.test.ts']
const NODE_TSX_TESTS = ['src/emails/__tests__/**/*.test.tsx', 'src/lib/pdf/__tests__/**/*.test.tsx']
const SHARED_EXCLUDES = ['node_modules', '.next', 'out', '.claude/**', 'docs-legacy/**']
const ISOLATION_PATTERN =
  /\b(?:vi\.(?:mock|doMock|resetModules|stubGlobal)|useProcessTimeZone)\b|process\.env\.TZ/

function listIsolatedUnitTests(): string[] {
  const excluded = new Set(DOM_TS_TESTS)
  const isolated: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.posix.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (
        (!full.endsWith('.test.ts') && !full.endsWith('.spec.ts')) ||
        full.endsWith('.db.test.ts') ||
        excluded.has(full)
      ) {
        continue
      }
      if (ISOLATION_PATTERN.test(readFileSync(full, 'utf8'))) {
        isolated.push(full)
      }
    }
  }
  for (const root of ['src', 'scripts', 'eslint-rules']) {
    walk(root)
  }
  return isolated
}

const ISOLATED_UNIT_TESTS = listIsolatedUnitTests()

resetTestEnv()

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          isolate: false,
          clearMocks: true,
          setupFiles: ['./vitest.env-setup.ts'],
          include: ['**/*.{test,spec}.ts', ...NODE_TSX_TESTS],
          exclude: [...SHARED_EXCLUDES, DB_TESTS, ...DOM_TS_TESTS, ...ISOLATED_UNIT_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: 'unit-isolated',
          environment: 'node',
          isolate: true,
          clearMocks: true,
          setupFiles: ['./vitest.env-setup.ts'],
          include: ISOLATED_UNIT_TESTS,
          exclude: [...SHARED_EXCLUDES, DB_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: 'unit-dom',
          environment: 'jsdom',
          setupFiles: ['./vitest.env-setup.ts', './vitest.setup.ts'],
          include: ['**/*.{test,spec}.tsx', ...DOM_TS_TESTS],
          exclude: [...SHARED_EXCLUDES, DB_TESTS, ...NODE_TSX_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: 'db',
          environment: 'node',
          include: [DB_TESTS],
          globalSetup: './vitest.db-setup.ts',
          setupFiles: ['./vitest.env-setup.ts', './src/db/__tests__/db-setup.ts'],
          fileParallelism: false,
          env: { TZ: 'America/Los_Angeles' },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        '.next/',
        'out/',
        '**/*.config.{ts,js}',
        '**/*.d.ts',
        '**/types.ts',
        'vitest.setup.ts',
        'scripts/**',
        'src/app/(site)/layout.tsx',
        'src/app/admin/layout.tsx',
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
