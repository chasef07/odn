import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

function localBin(name) {
  const local = `node_modules/.bin/${name}`
  return existsSync(local) ? local : name
}

const CHECKS = [
  { name: 'format:check', cmd: localBin('prettier'), args: ['--check', '.'] },
  { name: 'lint', cmd: localBin('eslint'), args: ['--max-warnings=0'] },
  { name: 'typecheck', cmd: localBin('tsc'), args: ['--noEmit', '--incremental', 'false'] },
  { name: 'check-suppressions', cmd: process.execPath, args: ['scripts/check-suppressions.mjs'] },
  { name: 'check-comments', cmd: process.execPath, args: ['scripts/check-comments.mjs'] },
  { name: 'check-doc-refs', cmd: process.execPath, args: ['scripts/check-doc-refs.mjs'] },
  { name: 'check-db-tests', cmd: process.execPath, args: ['scripts/check-db-tests.mjs'] },
]

function runCheck({ name, cmd, args }) {
  const started = Date.now()
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    child.stderr.on('data', (chunk) => {
      output += chunk
    })
    child.on('error', (error) => {
      resolve({
        name,
        ok: false,
        ms: Date.now() - started,
        output: `${output}${error.message}\n`,
      })
    })
    child.on('close', (code) => {
      resolve({
        name,
        ok: code === 0,
        ms: Date.now() - started,
        output,
      })
    })
  })
}

const results = await Promise.all(CHECKS.map(runCheck))
let failed = false

for (const result of results) {
  const seconds = (result.ms / 1000).toFixed(2)
  if (result.ok) {
    console.log(`PASS ${result.name} (${seconds}s)`)
  } else {
    failed = true
    console.error(`FAIL ${result.name} (${seconds}s)`)
    if (result.output.trim()) console.error(result.output.trimEnd())
  }
}

if (failed) process.exit(1)
