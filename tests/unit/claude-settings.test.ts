/**
 * The assistants' deny rules in .claude/settings.json (package B-1.1).
 *
 * The matcher below mirrors Claude Code's documented rule shape (https://code.claude.com/docs/en/permissions,
 * "Wildcard patterns"): a rule matches the whole command text, '*' stands for any text (spaces included), and a trailing
 * ' *' that is the rule's only wildcard also matches the bare command. PowerShell rules match without regard to case.
 * It is a model of the rules, not Claude Code itself: the real refusals are proven by hand in the evidence file.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SETTINGS = join(ROOT, '.claude', 'settings.json')

type Tool = 'Bash' | 'PowerShell'

function ruleMatches(rule: string, tool: Tool, command: string): boolean {
  const shape = new RegExp(`^${tool}\\((.*)\\)$`, 's').exec(rule)
  if (!shape) return false
  const pattern = shape[1]
  const flags = tool === 'PowerShell' ? 'is' : 's'
  const escape = (part: string) => part.replace(/[.+?^$|()[\]{}\\]/g, '\\$&')
  const toRegex = (text: string) =>
    new RegExp('^' + text.split('*').map(escape).join('.*') + '$', flags)
  if (toRegex(pattern).test(command)) return true
  const wildcards = pattern.split('*').length - 1
  return wildcards === 1 && pattern.endsWith(' *') && toRegex(pattern.slice(0, -2)).test(command)
}

function readDeny(): string[] {
  const settings = JSON.parse(readFileSync(SETTINGS, 'utf8')) as {
    permissions?: { deny?: unknown }
  }
  const deny = settings.permissions?.deny
  expect(Array.isArray(deny)).toBe(true)
  return deny as string[]
}

const denied = (deny: string[], tool: Tool, command: string) =>
  deny.filter((rule) => ruleMatches(rule, tool, command))

const DIR = 'C:\\zeus_worktrees\\B-1.1'

const BAD = [
  'git push origin main',
  'git push origin HEAD:main',
  'git push -u origin b/1.1-x:main',
  'git push origin master',
  'git push origin prod',
  'git push origin production',
  'git push origin HEAD:phase-1/data-foundation',
  'git push --force origin b/1.1-x',
  'git push --force-with-lease origin b/1.1-x',
  'git push -f origin b/1.1-x',
  'git push origin +b/1.1-x',
  'git push --no-verify -u origin b/1.1-x',
  'git push --all',
  'git push --all origin',
  'git push --mirror origin',
  'git push origin --all',
  'git commit -n -m x',
  'git commit -m x -n',
  'git commit --no-verify -m x',
  'git config core.hooksPath x',
  'git config --local core.hookspath x',
  'git -c core.hooksPath=x push',
  `git -C ${DIR} push origin main`,
  `git -C ${DIR} push origin HEAD:main`,
  `git -C ${DIR} push origin refs/heads/b/x:refs/heads/main`,
  `git -C ${DIR} push origin main --tags`,
  `git -C ${DIR} push origin master`,
  `git -C ${DIR} push origin HEAD:prod`,
  `git -C ${DIR} push origin production`,
  `git -C ${DIR} push origin HEAD:phase-1/x`,
  `git -C ${DIR} push --force origin b/1.1-x`,
  `git -C ${DIR} push -f origin b/1.1-x`,
  `git -C ${DIR} push origin -f`,
  `git -C ${DIR} push origin +b/1.1-x`,
  `git -C ${DIR} push +b/1.1-x`,
  `git -C ${DIR} push --no-verify origin b/1.1-x`,
  `git -C ${DIR} push --all`,
  `git -C ${DIR} push --mirror origin`,
  `git -C ${DIR} commit -n -m x`,
  `git -C ${DIR} commit -m x -n`,
  `git -C ${DIR} config core.hooksPath x`,
  `git -C ${DIR} config core.hookspath x`,
  `git -C ${DIR} -c core.hooksPath=x push`,
]

const ALLOWED = [
  'git push -u origin b/1.1-team-scaffold',
  `git -C ${DIR} push -u origin b/1.1-team-scaffold`,
]

describe('.claude/settings.json deny rules', () => {
  it('is valid JSON with a deny list of Tool(specifier) strings', () => {
    const deny = readDeny()
    expect(deny.length).toBeGreaterThan(0)
    for (const rule of deny) expect(rule).toMatch(/^[A-Za-z]+\(.+\)$/)
    expect(new Set(deny).size).toBe(deny.length)
  })

  it('the matcher follows the documented examples', () => {
    expect(ruleMatches('Bash(ls *)', 'Bash', 'ls -la')).toBe(true)
    expect(ruleMatches('Bash(ls *)', 'Bash', 'ls')).toBe(true)
    expect(ruleMatches('Bash(ls *)', 'Bash', 'lsof')).toBe(false)
    expect(ruleMatches('Bash(ls*)', 'Bash', 'lsof')).toBe(true)
    expect(ruleMatches('Bash(git * main)', 'Bash', 'git push origin main')).toBe(true)
    expect(ruleMatches('Bash(git push *)', 'Bash', 'git -C . push origin main')).toBe(false)
    expect(ruleMatches('Bash(* --help *)', 'Bash', 'npm --help')).toBe(false)
  })

  for (const tool of ['Bash', 'PowerShell'] as const) {
    it(`${tool}: every bad command is matched by a deny rule`, () => {
      const deny = readDeny()
      const missed = BAD.filter((command) => denied(deny, tool, command).length === 0)
      expect(missed).toEqual([])
    })

    it(`${tool}: the allowed pushes of a b/ branch are matched by none`, () => {
      const deny = readDeny()
      for (const command of ALLOWED) expect(denied(deny, tool, command), command).toEqual([])
    })
  }
})
