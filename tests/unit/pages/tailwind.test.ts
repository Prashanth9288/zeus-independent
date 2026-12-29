// A-2.1: what Tailwind really builds from the one stylesheet. It compiles src/styles/site.css with the installed
// Tailwind and reads the CSS that comes out, so a wrong import or theme line is caught here and not on the live store.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { compile } from 'tailwindcss'
import { describe, expect, it } from 'vitest'

import { colourTokens, contrast, styleProblems } from './style-rules'

const require = createRequire(import.meta.url)
const SITE_CSS = 'src/styles/site.css'

async function compiled() {
  return compile(readFileSync(SITE_CSS, 'utf8'), {
    base: resolve('src/styles'),
    loadStylesheet: async (id: string) => {
      const path = require.resolve(id)
      return { path, base: dirname(path), content: readFileSync(path, 'utf8') }
    },
  })
}

const build = async (...candidates: string[]): Promise<string> => (await compiled()).build(candidates)

/** The declarations of the utility written as `name` in markup, or '' when Tailwind built no such rule. */
function rule(css: string, name: string): string {
  const selector = `.${name.replace(/:/g, '\\:')} {`
  const start = css.indexOf(selector)
  return start < 0 ? '' : css.slice(start + selector.length, css.indexOf('}', start))
}

describe('the utilities Tailwind builds from site.css', () => {
  it('exist only with the zi: prefix', async () => {
    const css = await build('zi:flex', 'flex', 'hidden')
    expect(rule(css, 'zi:flex')).toContain('display: flex')
    expect(rule(css, 'flex')).toBe('')
    expect(rule(css, 'hidden')).toBe('')
  })

  it('come with no base styles, which would restyle the store theme', async () => {
    const css = await build('zi:flex')
    expect(css).not.toMatch(/text-size-adjust|tab-size/)
    expect(css).not.toMatch(/^\s*(html|body|img|h1|a|button)\s*[,{]/m)
  })

  it.each([
    ['zi:text-ink', 'color: var(--zi-color-ink)'],
    ['zi:text-foreground', 'color: var(--zi-color-ink)'],
    ['zi:bg-background', 'background-color: var(--zi-color-paper)'],
    ['zi:bg-primary', 'background-color: var(--zi-color-ink)'],
    ['zi:text-primary-foreground', 'color: var(--zi-color-paper)'],
    ['zi:text-muted-foreground', 'color: var(--zi-color-muted)'],
    ['zi:border-border', 'border-color: var(--zi-color-line)'],
    ['zi:bg-card', 'background-color: var(--zi-color-card)'],
    ['zi:bg-muted', 'background-color: var(--zi-color-soft)'],
    ['zi:bg-accent', 'background-color: var(--zi-color-soft)'],
    ['zi:bg-secondary', 'background-color: var(--zi-color-soft)'],
    ['zi:text-brand', 'color: var(--zi-color-accent)'],
    ['zi:outline-ring', 'outline-color: var(--zi-color-focus)'],
    ['zi:text-xl', 'font-size: var(--zi-text-xl)'],
    ['zi:font-display', 'font-family: var(--zi-font-display)'],
    ['zi:rounded-md', 'border-radius: var(--zi-radius)'],
  ])('%s is %s, from the tokens', async (name, declaration) => {
    expect(rule(await build(name), name)).toContain(declaration)
  })

  it('offer no colour outside the tokens', async () => {
    const names = ['zi:text-red-500', 'zi:bg-white', 'zi:bg-black', 'zi:border-slate-200']
    const css = await build(...names)
    for (const name of names) expect(rule(css, name), name).toBe('')
  })

  it('never write a token a second time, so a token has one value', async () => {
    const tokens = [...new Set([...readFileSync(SITE_CSS, 'utf8').matchAll(/^\s*(--zi-[\w-]+)\s*:/gm)].map((found) => found[1]))]
    expect(tokens.length).toBeGreaterThan(20)
    const css = await build('zi:text-ink', 'zi:text-xl', 'zi:rounded-md', 'zi:font-display', 'zi:leading-tight')
    const written = (token: string): number => css.match(new RegExp(`${token}\\s*:`, 'g'))?.length ?? 0
    expect(tokens.filter((token) => written(token) !== 1)).toEqual([])
  })

  it("come after the design system's classes and in no layer, so they win over .zi-button and the store theme", async () => {
    const css = await build('zi:p-0')
    expect(css.indexOf('.zi\\:p-0')).toBeGreaterThan(css.indexOf('.zi-button {'))
    expect(css).not.toMatch(/@layer utilities/)
  })

  it('are made only for class names found in our own public code', async () => {
    const compiler = await compiled()
    expect(compiler.root).toBe('none')
    expect(compiler.sources.map((source) => source.pattern).sort()).toEqual(['../app/(frontend)', '../components/ui', '../features'])
  })
})

describe('the shadcn colour names', () => {
  const tokens = (): Record<string, string> => colourTokens(readFileSync(SITE_CSS, 'utf8'))

  it('keep muted text readable on the muted background (WCAG AA)', () => {
    // The rule for zi:bg-muted above says which token that background is.
    expect(contrast(tokens().muted, tokens().soft)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(tokens().ink, tokens().soft)).toBeGreaterThanOrEqual(7)
  })
})

describe('a link that looks like a button', () => {
  // A browser sizes a <button> by its border box and an <a> by its content, and there are no base styles to even
  // that out: without this line the link came out 62px high next to 44px buttons.
  it('is measured like a button', () => {
    const [button] = readFileSync(SITE_CSS, 'utf8').match(/^\.zi-button \{[^}]*\}/m) ?? ['']
    expect(button).toMatch(/box-sizing:\s*border-box;/)
  })
})

describe('the build and the admin look', () => {
  it('runs Tailwind through PostCSS', () => {
    expect(existsSync('postcss.config.mjs')).toBe(true)
    expect(readFileSync('postcss.config.mjs', 'utf8')).toContain("'@tailwindcss/postcss'")
  })

  it('loads the admin stylesheet with the one line in custom.scss, and it follows the style rules', () => {
    expect(readFileSync('src/app/(payload)/custom.scss', 'utf8').trim()).toBe("@use '../../styles/admin/admin';")
    expect(styleProblems(readFileSync('src/styles/admin/admin.scss', 'utf8'))).toEqual([])
  })
})

describe('no colour is written into a class name', () => {
  const COLOUR_IN_CLASS = /zi:[\w:/-]*\[[^\]\s]*(#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\()/i

  it('would be noticed', () => {
    expect('className="zi:text-[#fff]"').toMatch(COLOUR_IN_CLASS)
    expect('className="zi:hover:bg-[rgb(0,0,0)]"').toMatch(COLOUR_IN_CLASS)
    expect('className="zi:w-[12rem]"').not.toMatch(COLOUR_IN_CLASS)
  })

  it('anywhere under src/', () => {
    const found: string[] = []
    const walk = (folder: string): void => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx?$/.test(name) && COLOUR_IN_CLASS.test(readFileSync(path, 'utf8'))) found.push(path)
      }
    }
    walk('src')
    expect(found).toEqual([])
  })
})
