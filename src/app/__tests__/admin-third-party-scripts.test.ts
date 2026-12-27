import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const THIRD_PARTY_SCRIPT = /googletagmanager|GTM-[A-Z0-9]+|trysoro|next\/script|<script|<Script/
const ROUTE_FILES = /^(?:page|layout|template|loading|error|not-found|default)\.tsx?$/

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.posix.join(dir, entry.name)
    if (entry.isDirectory()) return routeFiles(entryPath)
    return ROUTE_FILES.test(entry.name) ? [entryPath] : []
  })
}

function resolveSource(specifier: string, importer: string): string[] {
  const base = specifier.startsWith('@/')
    ? path.posix.join('src', specifier.slice(2))
    : specifier.startsWith('.')
      ? path.posix.join(path.posix.dirname(importer), specifier)
      : null
  if (!base) return []
  const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
    (file) => existsSync(file) && statSync(file).isFile()
  )
  if (!found) throw new Error(`${importer} imports ${specifier}, which was not found`)
  return [found]
}

function sourcesReachableFrom(entries: string[]): string[] {
  const seen = new Set<string>()
  const queue = [...entries]
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.tsx?$/.test(file)) continue
    const importer = file
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'))
    queue.push(...importedFiles.flatMap(({ fileName }) => resolveSource(fileName, importer)))
  }
  return [...seen]
}

describe('third-party scripts on admin pages', () => {
  it('gives admin its own root layout, so entering it from a public page is a full page load', () => {
    expect(routeFiles('src/app').filter((file) => path.posix.dirname(file) === 'src/app')).toEqual(
      []
    )
    expect(readFileSync('src/app/admin/layout.tsx', 'utf8')).toContain('<html')
    expect(readFileSync('src/app/(site)/layout.tsx', 'utf8')).toContain('<html')
  })

  it('answers unknown admin URLs inside the admin root layout', () => {
    expect(existsSync('src/app/admin/[...missing]/page.tsx')).toBe(true)
  })

  it('loads no third-party script from any file an admin route uses', () => {
    const sources = sourcesReachableFrom(routeFiles('src/app/admin'))

    expect(sources).toContain('src/components/admin/AdminSessionRefresh.tsx')
    expect(sources.filter((file) => THIRD_PARTY_SCRIPT.test(readFileSync(file, 'utf8')))).toEqual(
      []
    )
  })

  it('keeps Google Tag Manager on the public site', () => {
    const siteLayout = readFileSync('src/app/(site)/layout.tsx', 'utf8')

    expect(siteLayout).toContain('https://www.googletagmanager.com/gtm.js?id=')
    expect(siteLayout).toContain('https://www.googletagmanager.com/ns.html?id=GTM-PJPQQ5V4')
  })
})
