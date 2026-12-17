#!/usr/bin/env node
/**
 * Secret scanner (package B-1.11). Fails when a tracked file holds something that must never be committed.
 *
 *   node scripts/check-secrets.mjs              (later: pnpm check:secrets)  every file Git tracks, as it is now
 *   node scripts/check-secrets.mjs --history    every line any commit of the current branch's history added
 *
 * Findings: a database connection string (postgres:// or postgresql://) with a password, unless its host is one of
 * the made-up hosts the tests use or this computer (host, localhost, 127.0.0.1, [::1], db.example.com); a private-key block; a Shopify token
 * (shpat_ or shpss_); a value after the = in .env.example (it holds names only); a tracked .env file of any kind other
 * than .env.example (reported by its name only: it is never opened). Untracked files are never read, binary files
 * are skipped, and no finding ever prints the secret itself, only where it is.
 *
 * Exit 0: nothing found. 1: findings. 2: wrong usage or Git failed. The CI workflow, the pre-push hook and
 * scripts/fresh-clone-check.ps1 run it.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

// The made-up hosts of the tests, and this computer's own addresses (127.0.0.1 and its IPv6 form [::1]).
const MADE_UP_HOSTS = new Set(['host', 'localhost', '127.0.0.1', '[::1]', 'db.example.com'])

// History only: made-up values that old commits added and that Git history keeps for ever (it is never rewritten).
// Each entry is one exact commit, file and host; the same host in any other commit or file is still a finding.
// Owner's decision of 17 Dec 2026 (B-1.11): commit f255413 (13 Dec) added a fake render.com address to a test.
const KNOWN_MADE_UP_IN_HISTORY = [
  { commit: 'f255413ab471173d53ed18ca37383c3b7f524986', path: 'tests/unit/env.test.ts', host: 'dpg-abc.oregon-postgres.render.com' },
]

// Built from pieces so that this file's own text never matches them.
const CONNECTION = new RegExp(
  'postgres(?:ql)?:' + '\\/\\/' + "([^\\s'\"`@/:]*)" + ':' + "([^\\s'\"`@/]+)" + '@' + "(\\[[^\\]\\s]+\\]|[^\\s'\"`/:?#]+)",
  'gi',
)
const PRIVATE_KEY = new RegExp('-{5}BEGIN (?:[A-Z0-9]+ )*' + 'PRIVATE KEY-{5}')
const SHOPIFY_TOKEN = new RegExp('\\bshp(?:at|ss)' + '_[A-Za-z0-9]{16,}')
const ENV_LINE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/

const isEnvFile = (path) => /^\.env(\..+)?$/.test(basename(path)) && basename(path) !== '.env.example'

/** The secrets one line holds, as a kind and (for an address) its host; never the secret itself. */
function lineFindings(path, line) {
  const found = []
  for (const match of line.matchAll(CONNECTION)) {
    const host = match[3].toLowerCase()
    if (!MADE_UP_HOSTS.has(host)) found.push({ kind: 'a database connection string with a password', host })
  }
  if (PRIVATE_KEY.test(line)) found.push({ kind: 'a private key' })
  if (SHOPIFY_TOKEN.test(line)) found.push({ kind: 'a Shopify token' })
  if (basename(path) === '.env.example') {
    const env = ENV_LINE.exec(line)
    const value = env?.[2].trim() ?? ''
    if (env && value !== '' && !value.startsWith('#')) found.push({ kind: `a value for ${env[1]} in .env.example (names only)` })
  }
  return found
}

const kinds = (found) => [...new Set(found.map((f) => f.kind))]

const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 })

function scanTracked() {
  const findings = []
  const files = git(['ls-files', '-z']).split('\0').filter(Boolean)
  for (const path of files) {
    if (isEnvFile(path)) {
      findings.push(`${path}: a .env file is tracked by Git (not opened; remove it from Git and change every value in it)`)
      continue
    }
    let content
    try {
      content = readFileSync(path)
    } catch {
      continue // listed by Git but gone from the folder (a deleted, not yet committed file)
    }
    if (content.includes(0)) continue // binary
    content
      .toString('utf8')
      .split(/\r?\n/)
      .forEach((line, n) => {
        for (const kind of kinds(lineFindings(path, line))) findings.push(`${path}:${n + 1}: ${kind}`)
      })
  }
  return { findings, scanned: `${files.length} tracked files` }
}

function scanHistory() {
  const findings = []
  const log = git(['log', '-p', '--no-color', '--no-ext-diff', '-U0', '--format=@@zi-commit %H', 'HEAD'])
  let commit = '?'
  let path = ''
  let commits = 0
  for (const line of log.split(/\r?\n/)) {
    if (line.startsWith('@@zi-commit ')) {
      commit = line.slice('@@zi-commit '.length)
      commits += 1
    } else if (line.startsWith('+++ ')) {
      path = line.startsWith('+++ b/') ? line.slice(6) : ''
      if (path && isEnvFile(path)) findings.push(`history: commit ${commit} added ${path}, a .env file (not shown)`)
    } else if (line.startsWith('+') && path && !isEnvFile(path)) {
      const found = lineFindings(path, line.slice(1)).filter(
        (f) => !KNOWN_MADE_UP_IN_HISTORY.some((k) => k.commit === commit && k.path === path && k.host === f.host),
      )
      for (const kind of kinds(found)) findings.push(`history: commit ${commit.slice(0, 7)} added ${kind} to ${path}`)
    }
  }
  return { findings, scanned: `${commits} commits` }
}

const args = process.argv.slice(2)
if (args.length > 1 || (args.length === 1 && args[0] !== '--history')) {
  console.error('usage: node scripts/check-secrets.mjs [--history]')
  process.exit(2)
}
let result
try {
  result = args[0] === '--history' ? scanHistory() : scanTracked()
} catch (error) {
  console.error(`check:secrets: could not run Git (${error.message.split('\n')[0]})`)
  process.exit(2)
}
if (result.findings.length > 0) {
  for (const finding of result.findings) console.error(`  ${finding}`)
  console.error(`check:secrets: FAIL, ${result.findings.length} finding(s) in ${result.scanned}`)
  process.exit(1)
}
console.log(`check:secrets: PASS (${result.scanned})`)
